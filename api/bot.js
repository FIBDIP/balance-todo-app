const { Telegraf, Markup } = require('telegraf');

const bot = new Telegraf(process.env.BOT_TOKEN);
const webAppUrl = process.env.WEBAPP_URL;

bot.command('start', (ctx) => {
  ctx.reply(
    `Привет, ${ctx.from.first_name}! 👋\n\nЭто твой минималистичный To-Do планировщик Balance.\nНажми на кнопку ниже, чтобы открыть приложение.`,
    Markup.inlineKeyboard([
      Markup.button.webApp('📋 Открыть планировщик', webAppUrl)
    ])
  );
});

// Vercel Serverless Handler (Webhook mode)
module.exports = async (req, res) => {
  try {
    if (req.method === 'POST') {
      await bot.handleUpdate(req.body, res);
    } else {
      res.status(200).json({ ok: true, message: 'Balance Bot is running!' });
    }
  } catch (e) {
    console.error('Bot error:', e);
    res.status(200).json({ ok: true });
  }
};
