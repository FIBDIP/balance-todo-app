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

    const { message } = req.body || {};
    if (!message) {
      return res.status(200).json({ ok: true });
    }

    const chatId = message.chat.id;
    const text = message.text || '';
    const firstName = message.from?.first_name || 'друг';

    if (text === '/start') {
      await sendMessage(chatId,
        `Привет, ${firstName}! 👋\n\nЭто твой минималистичный To-Do планировщик <b>Balance</b>.\nНажми на кнопку ниже, чтобы открыть приложение.`,
        {
          inline_keyboard: [[
            { text: '📋 Открыть планировщик', web_app: { url: WEBAPP_URL } }
          ]]
        }
      );
    }

    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('Bot error:', e);
    return res.status(200).json({ ok: true });
  }
};
