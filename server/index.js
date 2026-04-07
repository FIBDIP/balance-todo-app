/* ============================================================
   index.js  —  Express entrypoint
   ● Serves the Mini App static files
   ● Mounts REST API routes
   ● Registers Telegram webhook
   ● Starts the BullMQ notification worker
   ============================================================ */
'use strict';

require('dotenv').config();

const path    = require('path');
const express = require('express');
const db      = require('./db');
const bot     = require('./bot');
const { startWorker } = require('./worker');
const tasksRouter     = require('./routes/tasks');

const PORT        = parseInt(process.env.PORT || '3000', 10);
const WEBHOOK_URL = process.env.WEBHOOK_URL; // e.g. https://myapp.railway.app
const BOT_SECRET  = process.env.BOT_WEBHOOK_SECRET || 'balance-todo-secret';

const app = express();

// ── Body parsers ───────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));

// ── CORS (Mini App runs on Telegram's WebView, different origin) ──
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin',  '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Telegram-Id');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// ── Telegram Webhook ───────────────────────────────────────
// Telegraf handles signature verification internally
app.use(bot.webhookCallback(`/bot/${BOT_SECRET}`));

// ── REST API ───────────────────────────────────────────────
app.use('/api/tasks', tasksRouter);
// User sync is included in the tasks router under /api/tasks/users/sync
// but let's also expose it at /api/users/sync for clarity:
app.post('/api/users/sync', async (req, res) => {
  // Delegate to the same handler
  const { telegram_id, first_name, username, timezone } = req.body;
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  try {
    const { rows } = await db.query(
      `INSERT INTO users (telegram_id, first_name, username, timezone)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (telegram_id) DO UPDATE
         SET first_name = EXCLUDED.first_name,
             username   = EXCLUDED.username,
             timezone   = COALESCE(NULLIF(EXCLUDED.timezone, ''), users.timezone),
             updated_at = NOW()
       RETURNING *`,
      [String(telegram_id), first_name || '', username || '', timezone || 'Europe/Moscow'],
    );
    return res.json({ ok: true, user: rows[0] });
  } catch (err) {
    console.error('[API] /users/sync error:', err.message);
    return res.status(500).json({ error: 'Database error' });
  }
});

// ── Health check ────────────────────────────────────────────
app.get('/health', (_, res) => res.json({ ok: true, ts: new Date().toISOString() }));

// ── Static Mini App files ──────────────────────────────────
// Serve index.html, app.js, style.css from the project root
const staticDir = path.join(__dirname, '..');
app.use(express.static(staticDir, { index: 'index.html' }));

// ── Startup ────────────────────────────────────────────────
(async () => {
  try {
    // 1. Run DB migrations (idempotent)
    await db.migrate();

    // 2. Register Telegram webhook
    if (WEBHOOK_URL) {
      const webhookPath = `/bot/${BOT_SECRET}`;
      await bot.telegram.setWebhook(`${WEBHOOK_URL}${webhookPath}`, {
        allowed_updates: ['message', 'callback_query'],
      });
      console.log(`[Bot] Webhook set → ${WEBHOOK_URL}${webhookPath}`);
    } else {
      console.warn('[Bot] WEBHOOK_URL not set — webhook not registered. Set it and restart.');
    }

    // 3. Start HTTP server
    app.listen(PORT, () => {
      console.log(`[Server] 🚀 Listening on port ${PORT}`);
    });

    // 4. Start notification worker
    await startWorker();

  } catch (err) {
    console.error('[Startup] Fatal error:', err);
    process.exit(1);
  }
})();
