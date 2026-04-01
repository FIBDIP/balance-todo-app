const { Telegraf, Markup } = require('telegraf');

const BOT_TOKEN = process.env.BOT_TOKEN;
const WEBAPP_URL = process.env.WEBAPP_URL;

if (!BOT_TOKEN) {
  console.error('BOT_TOKEN is not set');
}

const bot = new Telegraf(BOT_TOKEN);

bot.command('start', (ctx) => {
  return ctx.reply(
    `Привет, ${ctx.from.first_name}! 👋\n\nЭто твой минималистичный To-Do планировщик Balance.\nНажми на кнопку ниже, чтобы открыть приложение.`,
    Markup.inlineKeyboard([
      Markup.button.webApp('📋 Открыть планировщик', WEBAPP_URL)
    ])
  );
});

// Vercel Serverless Function
module.exports = async (req, res) => {
  try {
    if (req.method === 'POST') {
      await bot.handleUpdate(req.body);
      res.status(200).json({ ok: true });
    } else {
      res.status(200).json({ ok: true, message: 'Balance Bot is running!' });
    }
  } catch (e) {
    console.error('Bot error:', e);
    res.status(200).json({ ok: true, error: e.message });
  }
};
