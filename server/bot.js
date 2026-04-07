/* ============================================================
   bot.js  —  Telegraf bot setup (webhook mode)
   Handles:
     /start  → greeting + Mini App button
     /help   → command list
     Inline callbacks:
       task_done:{id}   → mark task complete in DB
       task_snooze:{id} → shift deadline +1h, reset near flags
   ============================================================ */
'use strict';

const { Telegraf, Markup } = require('telegraf');
const db = require('./db');

const BOT_TOKEN  = process.env.BOT_TOKEN;
const WEBAPP_URL = process.env.WEBAPP_URL;

if (!BOT_TOKEN)  throw new Error('BOT_TOKEN is not set');
if (!WEBAPP_URL) throw new Error('WEBAPP_URL is not set');

const bot = new Telegraf(BOT_TOKEN);

// ── Helpers ────────────────────────────────────────────────
function formatDeadline(deadline, timezone) {
  try {
    return new Date(deadline).toLocaleString('ru-RU', {
      timeZone: timezone || 'Europe/Moscow',
      day: '2-digit', month: 'long',
      hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return new Date(deadline).toISOString();
  }
}

/**
 * Ensure user exists in DB (upsert on every /start).
 * Returns the DB user row.
 */
async function upsertUser(from, timezone) {
  const { rows } = await db.query(
    `INSERT INTO users (telegram_id, first_name, username, timezone)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (telegram_id) DO UPDATE
       SET first_name = EXCLUDED.first_name,
           username   = EXCLUDED.username,
           timezone   = COALESCE(NULLIF(EXCLUDED.timezone, 'Europe/Moscow'), users.timezone),
           updated_at = NOW()
     RETURNING *`,
    [from.id, from.first_name || '', from.username || '', timezone || 'Europe/Moscow'],
  );
  return rows[0];
}

// ── /start ─────────────────────────────────────────────────
bot.start(async (ctx) => {
  const firstName = ctx.from?.first_name || 'друг';
  try {
    await upsertUser(ctx.from, null);
  } catch (err) {
    console.error('[Bot] upsertUser error on /start:', err.message);
  }

  await ctx.reply(
    `Привет, ${firstName}! 👋\n\n` +
    `Я бот-помощник для твоего планировщика <b>Balance</b>.\n\n` +
    `Добавляй задачи с дедлайном и я сам напомню тебе:\n` +
    `🔔 За <b>3 дня</b>, <b>1 день</b>, <b>12ч</b>, <b>4ч</b> и <b>2ч</b> — автоматически.\n\n` +
    `Нажми кнопку ниже 👇`,
    {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([
        [Markup.button.webApp('📋 Открыть планировщик', WEBAPP_URL)],
      ]),
    },
  );
});

// ── /help ──────────────────────────────────────────────────
bot.help((ctx) =>
  ctx.reply(
    `<b>Balance — To-Do бот</b>\n\n` +
    `🔹 /start — открыть планировщик\n` +
    `🔹 /help  — эта справка\n\n` +
    `Уведомления приходят автоматически за <b>3д / 1д / 12ч / 4ч / 2ч</b> до дедлайна.\n` +
    `Прямо в чате можно отметить задачу выполненной или отложить на 1 час.`,
    { parse_mode: 'HTML' },
  ),
);

// ── Inline: ✅ Выполнил ────────────────────────────────────
bot.action(/^task_done:(.+)$/, async (ctx) => {
  const taskId = ctx.match[1];

  try {
    const { rows } = await db.query(
      `UPDATE tasks
       SET done    = TRUE,
           done_at = NOW(),
           updated_at = NOW()
       WHERE id = $1 AND done = FALSE
       RETURNING text`,
      [taskId],
    );

    if (rows.length === 0) {
      // Already done or not found
      await ctx.answerCbQuery('Задача уже выполнена ✅');
      return;
    }

    const taskText = rows[0].text;

    await ctx.editMessageText(
      `✅ <b>Задача выполнена!</b>\n\n` +
      `<s>${taskText}</s>\n\n` +
      `Отличная работа! 🎉`,
      { parse_mode: 'HTML' },
    );
    await ctx.answerCbQuery('Выполнено! 🎉');
  } catch (err) {
    console.error('[Bot] task_done error:', err.message);
    await ctx.answerCbQuery('Ошибка. Попробуй снова.');
  }
});

// ── Inline: 💤 Отложить на 1 час ─────────────────────────
bot.action(/^task_snooze:(.+)$/, async (ctx) => {
  const taskId = ctx.match[1];

  try {
    // Shift deadline +1h; reset the two closest notification flags
    // so the user gets reminded again at the new deadline
    const { rows } = await db.query(
      `UPDATE tasks
       SET deadline     = deadline + INTERVAL '1 hour',
           notified_2h  = FALSE,
           notified_4h  = FALSE,
           updated_at   = NOW()
       WHERE id = $1 AND done = FALSE
       RETURNING text, deadline, user_id`,
      [taskId],
    );

    if (rows.length === 0) {
      await ctx.answerCbQuery('Задача уже выполнена или не найдена.');
      return;
    }

    const { text: taskText, deadline, user_id } = rows[0];

    // Fetch user timezone for display
    const { rows: userRows } = await db.query(
      'SELECT timezone FROM users WHERE id = $1',
      [user_id],
    );
    const timezone = userRows[0]?.timezone || 'Europe/Moscow';
    const newDeadlineStr = formatDeadline(deadline, timezone);

    await ctx.editMessageText(
      `💤 <b>Отложено на 1 час</b>\n\n` +
      `📝 ${taskText}\n\n` +
      `⏰ Новый дедлайн: <b>${newDeadlineStr}</b>`,
      { parse_mode: 'HTML' },
    );
    await ctx.answerCbQuery('Отложено на 1 час ⏰');
  } catch (err) {
    console.error('[Bot] task_snooze error:', err.message);
    await ctx.answerCbQuery('Ошибка. Попробуй снова.');
  }
});

// ── Error handler ──────────────────────────────────────────
bot.catch((err, ctx) => {
  console.error('[Bot] Unhandled error for update', ctx?.updateType, ':', err.message);
});

module.exports = bot;
