/* ========================================================
   Balance To-Do Bot — Daily Digest Cron
   Runs once daily (morning) via Vercel Cron or external cron
   Sends a summary of today's tasks to registered users
   ======================================================== */

const BOT_TOKEN = process.env.BOT_TOKEN;
const CRON_SECRET = process.env.CRON_SECRET || '';
const TG_API = `https://api.telegram.org/bot${BOT_TOKEN}`;

// Store chat IDs in environment variable (comma-separated)
// Example: NOTIFY_CHAT_IDS=123456789,987654321
const CHAT_IDS = (process.env.NOTIFY_CHAT_IDS || '')
  .split(',')
  .map(id => id.trim())
  .filter(Boolean);

async function sendMessage(chatId, text, replyMarkup) {
  const body = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
  };
  if (replyMarkup) body.reply_markup = replyMarkup;

  const res = await fetch(`${TG_API}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

function getMorningGreeting() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return '☀️ Доброе утро';
  if (hour >= 12 && hour < 18) return '🌤 Добрый день';
  if (hour >= 18 && hour < 23) return '🌙 Добрый вечер';
  return '🌙 Доброй ночи';
}

module.exports = async (req, res) => {
  try {
    // Security: verify cron secret
    const authHeader = req.headers['authorization'];
    const querySecret = req.query?.secret;

    if (CRON_SECRET && authHeader !== `Bearer ${CRON_SECRET}` && querySecret !== CRON_SECRET) {
      console.log('[CRON] Unauthorized request');
      return res.status(401).json({ error: 'Unauthorized' });
    }

    if (CHAT_IDS.length === 0) {
      console.log('[CRON] No chat IDs configured');
      return res.status(200).json({ ok: true, message: 'No chat IDs configured' });
    }

    const greeting = getMorningGreeting();
    const today = new Date();
    const dateStr = today.toLocaleDateString('ru-RU', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });

    const text =
      `${greeting}! 👋\n\n` +
      `📅 <b>${dateStr}</b>\n\n` +
      `Не забудь заглянуть в свой планировщик и проверить задачи на сегодня! 💪\n\n` +
      `Нажми кнопку ниже, чтобы открыть Balance 👇`;

    const WEBAPP_URL = process.env.WEBAPP_URL;

    const results = [];
    for (const chatId of CHAT_IDS) {
      const result = await sendMessage(chatId, text, WEBAPP_URL ? {
        inline_keyboard: [[
          { text: '📋 Открыть планировщик', web_app: { url: WEBAPP_URL } }
        ]]
      } : undefined);
      results.push({ chatId, ok: result.ok });
      console.log(`[CRON] Sent to ${chatId}:`, result.ok ? 'OK' : result.description);
    }

    return res.status(200).json({ ok: true, sent: results });
  } catch (e) {
    console.error('[CRON] Error:', e);
    return res.status(500).json({ ok: false, error: e.message });
  }
};
