/* ============================================================
   worker.js  —  BullMQ notification scheduler
   Runs as a persistent Node.js process (Railway worker dyno).

   Every 5 minutes it scans active tasks and sends Telegram
   push messages at 5 automatic thresholds:
     3 days | 1 day | 12 h | 4 h | 2 h  before deadline.

   Features:
   - Idempotent: boolean flags on task row prevent duplicates
   - Quiet hours: sends disable_notification=true between 00-07
     in the user's own timezone
   - Inline buttons: ✅ Done  /  💤 Snooze 1h
   ============================================================ */
'use strict';

const { Queue, Worker, QueueScheduler } = require('bullmq');
const db = require('./db');

const BOT_TOKEN = process.env.BOT_TOKEN;
const TG_API   = `https://api.telegram.org/bot${BOT_TOKEN}`;

// ── Redis connection (BullMQ) ─────────────────────────────
const redisConnection = {
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_PASSWORD || undefined,
  tls: process.env.REDIS_TLS === 'true' ? {} : undefined,
};

// ── Notification thresholds ────────────────────────────────
// Each entry: column flag in DB, ms before deadline, human label
const THRESHOLDS = [
  { flag: 'notified_3d',  ms: 3 * 24 * 60 * 60 * 1_000, label: '3 дня'   },
  { flag: 'notified_1d',  ms: 1 * 24 * 60 * 60 * 1_000, label: '1 день'  },
  { flag: 'notified_12h', ms:      12 * 60 * 60 * 1_000, label: '12 часов'},
  { flag: 'notified_4h',  ms:       4 * 60 * 60 * 1_000, label: '4 часа'  },
  { flag: 'notified_2h',  ms:       2 * 60 * 60 * 1_000, label: '2 часа'  },
];

// ── Quiet hours check ──────────────────────────────────────
/**
 * Returns true when the current wall-clock time in `timezone`
 * is between 00:00 and 07:00 (exclusive) — messages will be
 * delivered silently (disable_notification=true).
 */
function isQuietHours(timezone) {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      hour12: false,
    });
    const hour = parseInt(formatter.format(new Date()), 10);
    return hour >= 0 && hour < 7;
  } catch {
    return false; // unknown timezone → don't suppress
  }
}

// ── Deadline formatters ────────────────────────────────────
function formatDeadline(deadline, timezone) {
  try {
    return new Date(deadline).toLocaleString('ru-RU', {
      timeZone: timezone,
      day: '2-digit', month: 'long',
      hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return new Date(deadline).toISOString();
  }
}

// ── Telegram API helper ───────────────────────────────────
async function sendTelegramMessage({ chatId, text, inlineKeyboard, disableNotification = false }) {
  const body = {
    chat_id:              chatId,
    text,
    parse_mode:           'HTML',
    disable_notification: disableNotification,
    reply_markup: {
      inline_keyboard: inlineKeyboard,
    },
  };

  const res = await fetch(`${TG_API}/sendMessage`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(body),
  });

  const json = await res.json();
  if (!json.ok) {
    throw new Error(`Telegram error: ${json.description}`);
  }
  return json;
}

// ── Build notification message ─────────────────────────────
function buildMessage(task, user, timeLabel) {
  const deadlineStr = formatDeadline(task.deadline, user.timezone);
  const priorityIcon = task.priority === 'high' ? '🔴' : task.priority === 'medium' ? '🟡' : '⚪️';

  return (
    `⏰ <b>Напоминание о задаче</b>\n\n` +
    `${priorityIcon} <b>${task.text}</b>` +
    (task.notes ? `\n📝 ${task.notes}` : '') +
    `\n\n` +
    `📅 Дедлайн: <b>${deadlineStr}</b>\n` +
    `⌛ Осталось: <b>${timeLabel}</b>`
  );
}

// ── Core scanning & sending logic ─────────────────────────
async function scanAndNotify() {
  const now = Date.now();

  // Fetch all active tasks with user timezone in one JOIN
  const { rows: tasks } = await db.query(`
    SELECT
      t.id, t.text, t.notes, t.priority, t.deadline,
      t.notified_3d, t.notified_1d, t.notified_12h, t.notified_4h, t.notified_2h,
      u.telegram_id, u.first_name, u.timezone
    FROM tasks t
    JOIN users u ON u.id = t.user_id
    WHERE t.done = FALSE
      AND t.deadline > NOW()
      AND (
        t.notified_3d  = FALSE OR
        t.notified_1d  = FALSE OR
        t.notified_12h = FALSE OR
        t.notified_4h  = FALSE OR
        t.notified_2h  = FALSE
      )
    ORDER BY t.deadline ASC
  `);

  console.log(`[Worker] Scan complete — ${tasks.length} active task(s) to check`);

  for (const task of tasks) {
    const deadlineMs  = new Date(task.deadline).getTime();
    const timeLeftMs  = deadlineMs - now;

    for (const threshold of THRESHOLDS) {
      // Already notified at this threshold → skip
      if (task[threshold.flag]) continue;

      // Not yet within the window for this threshold → skip
      if (timeLeftMs > threshold.ms) continue;

      const quiet = isQuietHours(task.timezone);
      const msg   = buildMessage(task, {
        timezone:   task.timezone,
        first_name: task.first_name,
      }, threshold.label);

      const inlineKeyboard = [[
        { text: '✅ Выполнил',       callback_data: `task_done:${task.id}`   },
        { text: '💤 Отложить на 1ч', callback_data: `task_snooze:${task.id}` },
      ]];

      try {
        await sendTelegramMessage({
          chatId:              task.telegram_id,
          text:                msg,
          inlineKeyboard,
          disableNotification: quiet,
        });

        // Mark flag as sent (idempotency)
        await db.query(
          `UPDATE tasks SET ${threshold.flag} = TRUE WHERE id = $1`,
          [task.id],
        );

        console.log(
          `[Worker] ✓ Sent [${threshold.flag}] for task "${task.text.slice(0, 40)}" ` +
          `→ chat ${task.telegram_id}${quiet ? ' (quiet)' : ''}`,
        );

        // Small delay to stay within Telegram rate limits
        await new Promise(r => setTimeout(r, 50));

      } catch (err) {
        console.error(
          `[Worker] ✗ Failed [${threshold.flag}] task ${task.id}:`, err.message,
        );
        // Don't mark flag — will retry on next scan
      }
    }
  }
}

// ── BullMQ Queue + Repeatable Job ─────────────────────────
const QUEUE_NAME = 'notifications';

let queue;
let queueScheduler;

async function startWorker() {
  // QueueScheduler is required for delayed/repeatable jobs
  queueScheduler = new QueueScheduler(QUEUE_NAME, { connection: redisConnection });
  await queueScheduler.waitUntilReady();

  queue = new Queue(QUEUE_NAME, { connection: redisConnection });

  // Upsert the repeating cron job (every 5 minutes)
  await queue.add(
    'scan',
    {},
    {
      repeat: { every: 5 * 60 * 1_000 }, // 5 minutes in ms
      jobId:  'recurring-scan',          // prevents duplicates on restart
    },
  );

  const worker = new Worker(
    QUEUE_NAME,
    async (job) => {
      if (job.name === 'scan') {
        await scanAndNotify();
      }
    },
    { connection: redisConnection, concurrency: 1 },
  );

  worker.on('completed', (job) => {
    console.log(`[Worker] Job "${job.name}" completed (${job.id})`);
  });

  worker.on('failed', (job, err) => {
    console.error(`[Worker] Job "${job?.name}" failed:`, err.message);
  });

  console.log('[Worker] 🚀 Notification worker started — scanning every 5 minutes');

  // Run once immediately at startup (catches any missed notifications)
  try {
    await scanAndNotify();
  } catch (err) {
    console.error('[Worker] Initial scan error:', err.message);
  }
}

module.exports = { startWorker };
