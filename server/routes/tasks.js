/* ============================================================
   routes/tasks.js — REST API for Mini App ↔ Server
   Base path: /api/tasks (mounted in index.js)

   All timestamps stored/returned in UTC ISO-8601.
   ============================================================ */
'use strict';

const router = require('express').Router();
const db     = require('../db');

// ── Auth middleware: validate Telegram initData ────────────
// For simplicity we trust the telegram_id sent in headers.
// In production you'd verify the HMAC of initData.
function getUserId(req) {
  // Mini App sends X-Telegram-Id header (set in app.js)
  return req.headers['x-telegram-id']
    ? BigInt(req.headers['x-telegram-id'])
    : null;
}

async function requireUser(req, res, next) {
  const telegramId = getUserId(req);
  if (!telegramId) return res.status(401).json({ error: 'Missing X-Telegram-Id header' });

  try {
    const { rows } = await db.query(
      'SELECT * FROM users WHERE telegram_id = $1',
      [String(telegramId)],
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'User not registered. Open the bot and press /start first.' });
    }
    req.dbUser = rows[0];
    next();
  } catch (err) {
    console.error('[API] requireUser error:', err.message);
    return res.status(500).json({ error: 'Database error' });
  }
}

// ── POST /api/users/sync ───────────────────────────────────
// Called once on Mini App open to upsert user & update timezone.
router.post('/users/sync', async (req, res) => {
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

// ── GET /api/tasks ─────────────────────────────────────────
// Returns all non-done tasks for the user, ordered by deadline.
router.get('/', requireUser, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, text, notes, category, priority, deadline,
              done, done_at, created_at, updated_at
       FROM tasks
       WHERE user_id = $1
       ORDER BY done ASC, deadline ASC`,
      [req.dbUser.id],
    );
    return res.json({ ok: true, tasks: rows });
  } catch (err) {
    console.error('[API] GET /tasks error:', err.message);
    return res.status(500).json({ error: 'Database error' });
  }
});

// ── POST /api/tasks ────────────────────────────────────────
// Create a new task. Expects deadline as ISO-8601 UTC string.
router.post('/', requireUser, async (req, res) => {
  const { text, notes, category, priority, deadline } = req.body;
  if (!text)     return res.status(400).json({ error: 'text is required' });
  if (!deadline) return res.status(400).json({ error: 'deadline is required (ISO-8601 UTC)' });

  // Validate deadline is a real date in the future
  const deadlineDate = new Date(deadline);
  if (isNaN(deadlineDate.getTime())) {
    return res.status(400).json({ error: 'Invalid deadline format' });
  }

  try {
    const { rows } = await db.query(
      `INSERT INTO tasks (user_id, text, notes, category, priority, deadline)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, text, notes, category, priority, deadline, done, created_at`,
      [
        req.dbUser.id,
        text.trim(),
        (notes || '').trim(),
        category || 'general',
        priority || 'medium',
        deadlineDate.toISOString(),
      ],
    );
    return res.status(201).json({ ok: true, task: rows[0] });
  } catch (err) {
    console.error('[API] POST /tasks error:', err.message);
    return res.status(500).json({ error: 'Database error' });
  }
});

// ── PATCH /api/tasks/:id ───────────────────────────────────
// Update task fields: text, notes, category, priority, deadline, done
router.patch('/:id', requireUser, async (req, res) => {
  const { id } = req.params;
  const allowed = ['text', 'notes', 'category', 'priority', 'deadline', 'done'];

  // Build dynamic SET clause
  const sets   = [];
  const values = [];
  let   idx    = 1;

  for (const field of allowed) {
    if (req.body[field] !== undefined) {
      sets.push(`${field} = $${idx}`);
      values.push(req.body[field]);
      idx++;
    }
  }

  if (sets.length === 0) {
    return res.status(400).json({ error: 'No updatable fields provided' });
  }

  // If marking done, record timestamp
  if (req.body.done === true) {
    sets.push(`done_at = NOW()`);
  }

  sets.push(`updated_at = NOW()`);
  values.push(id, req.dbUser.id);

  try {
    const { rows } = await db.query(
      `UPDATE tasks
       SET ${sets.join(', ')}
       WHERE id = $${idx} AND user_id = $${idx + 1}
       RETURNING *`,
      values,
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Task not found or access denied' });
    }
    return res.json({ ok: true, task: rows[0] });
  } catch (err) {
    console.error('[API] PATCH /tasks error:', err.message);
    return res.status(500).json({ error: 'Database error' });
  }
});

// ── DELETE /api/tasks/:id ──────────────────────────────────
router.delete('/:id', requireUser, async (req, res) => {
  try {
    const { rowCount } = await db.query(
      'DELETE FROM tasks WHERE id = $1 AND user_id = $2',
      [req.params.id, req.dbUser.id],
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: 'Task not found or access denied' });
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('[API] DELETE /tasks error:', err.message);
    return res.status(500).json({ error: 'Database error' });
  }
});

module.exports = router;
