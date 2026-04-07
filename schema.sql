-- ============================================================
-- Balance To-Do — PostgreSQL Schema
-- Run once against your Railway / Supabase / any PG instance
-- ============================================================

-- Enable gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ── Users ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id           SERIAL PRIMARY KEY,
  telegram_id  BIGINT UNIQUE NOT NULL,
  first_name   TEXT,
  username     TEXT,
  timezone     TEXT NOT NULL DEFAULT 'Europe/Moscow',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Tasks ────────────────────────────────────────────────────
-- deadline is stored as UTC.
-- notification flags prevent duplicate pushes on server restart.
CREATE TABLE IF NOT EXISTS tasks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text          TEXT NOT NULL,
  notes         TEXT NOT NULL DEFAULT '',
  category      TEXT NOT NULL DEFAULT 'general',
  priority      TEXT NOT NULL DEFAULT 'medium'
                  CHECK (priority IN ('low', 'medium', 'high')),
  deadline      TIMESTAMPTZ NOT NULL,   -- date + time of deadline, UTC
  done          BOOLEAN NOT NULL DEFAULT FALSE,
  done_at       TIMESTAMPTZ,

  -- Notification state flags (idempotency guards)
  notified_3d   BOOLEAN NOT NULL DEFAULT FALSE,  -- 3 days before
  notified_1d   BOOLEAN NOT NULL DEFAULT FALSE,  -- 1 day before
  notified_12h  BOOLEAN NOT NULL DEFAULT FALSE,  -- 12 hours before
  notified_4h   BOOLEAN NOT NULL DEFAULT FALSE,  -- 4 hours before
  notified_2h   BOOLEAN NOT NULL DEFAULT FALSE,  -- 2 hours before

  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for worker queries (fast lookup of pending tasks)
CREATE INDEX IF NOT EXISTS idx_tasks_user_id   ON tasks(user_id);
CREATE INDEX IF NOT EXISTS idx_tasks_active     ON tasks(deadline) WHERE done = FALSE;

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION touch_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'tasks_updated_at'
  ) THEN
    CREATE TRIGGER tasks_updated_at
      BEFORE UPDATE ON tasks
      FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'users_updated_at'
  ) THEN
    CREATE TRIGGER users_updated_at
      BEFORE UPDATE ON users
      FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
  END IF;
END $$;
