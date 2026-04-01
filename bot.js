/* ========================================================
   Balance To-Do Bot — Telegraf
   Sends a Web App button on /start
   ======================================================== */

const { Telegraf, Markup } = require('telegraf');

// ─── Configuration ────────────────────────────────────
// Set these via environment variables:
//   BOT_TOKEN  — Telegram bot token from @BotFather
//   WEBAPP_URL — Public URL where index.html is hosted

const BOT_TOKEN  = process.env.BOT_TOKEN;
const WEBAPP_URL = process.env.WEBAPP_URL;

if (!BOT_TOKEN) {
  console.error('❌ BOT_TOKEN не задан. Установите переменную окружения BOT_TOKEN.');
  process.exit(1);
}

if (!WEBAPP_URL) {
  console.error('❌ WEBAPP_URL не задан. Установите переменную окружения WEBAPP_URL.');
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

// ─── /start ───────────────────────────────────────────
bot.start((ctx) => {
  const firstName = ctx.from.first_name || 'друг';

  return ctx.reply(
    `Привет, ${firstName}! 👋\n\n` +
    `Я помогу тебе сохранять баланс между учёбой, спортом, играми и отдыхом.\n\n` +
    `Нажми кнопку ниже, чтобы открыть планировщик 👇`,
    Markup.inlineKeyboard([
      [Markup.button.webApp('📋 Открыть планировщик', WEBAPP_URL)],
    ])
  );
});

// ─── /help ────────────────────────────────────────────
bot.help((ctx) => {
  return ctx.reply(
    `🔹 /start — открыть планировщик задач\n` +
    `🔹 /help  — показать эту справку\n\n` +
    `Все задачи сохраняются в облаке Telegram и синхронизируются между устройствами.`
  );
});

// ─── Launch ───────────────────────────────────────────
bot.launch()
  .then(() => {
    console.log('✅ Бот запущен!');
  })
  .catch((err) => {
    console.error('❌ Ошибка запуска бота:', err);
  });

// Graceful shutdown
process.once('SIGINT',  () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
