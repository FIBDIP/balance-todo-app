const BOT_TOKEN = process.env.BOT_TOKEN;
const WEBAPP_URL = process.env.WEBAPP_URL;
const TG_API = `https://api.telegram.org/bot${BOT_TOKEN}`;

async function sendMessage(chatId, text, replyMarkup) {
  const body = {
    chat_id: chatId,
    text: text,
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

module.exports = async (req, res) => {
  try {
    if (req.method !== 'POST') {
      return res.status(200).json({ ok: true, message: 'Balance Bot is running!' });
    }

    const update = req.body || {};
    console.log('[BOT] Update received:', JSON.stringify(update).slice(0, 500));

    // Handle message updates
    const { message } = update;
    if (!message) {
      return res.status(200).json({ ok: true });
    }

    const chatId = message.chat.id;
    const text = (message.text || '').trim();
    const firstName = message.from?.first_name || 'друг';

    // Parse command: extract base command without @botname suffix
    const commandMatch = text.match(/^\/(\w+)(@\S+)?/);
    const command = commandMatch ? commandMatch[1].toLowerCase() : null;

    if (command === 'start') {
      console.log(`[BOT] /start from ${firstName} (chat ${chatId})`);
      await sendMessage(chatId,
        `Привет, ${firstName}! 👋\n\nЭто твой минималистичный To-Do планировщик <b>Balance</b>.\nНажми на кнопку ниже, чтобы открыть приложение.`,
        {
          inline_keyboard: [[
            { text: '📋 Открыть планировщик', web_app: { url: WEBAPP_URL } }
          ]]
        }
      );
    } else if (command === 'help') {
      console.log(`[BOT] /help from ${firstName} (chat ${chatId})`);
      await sendMessage(chatId,
        `🔹 /start — открыть планировщик задач\n` +
        `🔹 /help — показать эту справку\n\n` +
        `Все задачи сохраняются в облаке Telegram и синхронизируются между устройствами.`
      );
    }

    // Handle web_app_data from Mini App (reminders, gamification sync)
    if (message.web_app_data) {
      try {
        const payload = JSON.parse(message.web_app_data.data);
        console.log('[BOT] web_app_data:', payload.type);

        if (payload.type === 'set_reminder') {
          // Store reminder info — will be handled by cron
          console.log('[BOT] Reminder set:', payload);
        }
      } catch (e) {
        console.error('[BOT] web_app_data parse error:', e);
      }
    }

    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('[BOT] Error:', e);
    return res.status(200).json({ ok: true });
  }
};
