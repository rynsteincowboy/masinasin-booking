import { DatabaseSync } from 'node:sqlite';

export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      pw TEXT,                          -- NULL until they open their invitation and choose one
      admin INTEGER NOT NULL DEFAULT 0,
      disabled INTEGER NOT NULL DEFAULT 0,
      created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS tokens (
      hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS spaces (
      id TEXT PRIMARY KEY, name TEXT NOT NULL,
      info TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    -- One row per booked or blocked hour. The UNIQUE rule is what makes a double booking impossible.
    CREATE TABLE IF NOT EXISTS slots (
      id INTEGER PRIMARY KEY,
      space TEXT NOT NULL REFERENCES spaces(id),
      date TEXT NOT NULL, hour INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
      kind TEXT NOT NULL CHECK (kind IN ('booking','block')),
      user_id INTEGER REFERENCES users(id),
      label TEXT,                       -- guest name, or the reason for a block
      block_id TEXT,
      series_id TEXT,                   -- shared by every week of a repeating booking
      reminded INTEGER NOT NULL DEFAULT 0,
      created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (space, date, hour)
    );
    CREATE TABLE IF NOT EXISTS notices (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
      posted TEXT NOT NULL,             -- local date
      until TEXT,                       -- last local date to show it, or NULL to keep it up
      important INTEGER NOT NULL DEFAULT 0,
      members INTEGER NOT NULL DEFAULT 0 -- 1 hides it from visitors
    );
    CREATE INDEX IF NOT EXISTS slots_user ON slots(user_id, date);
    CREATE INDEX IF NOT EXISTS slots_series ON slots(series_id);
    INSERT OR IGNORE INTO spaces (id, name) VALUES ('golf', 'Virtual golf'), ('gym', 'Gymnasium');
    INSERT OR IGNORE INTO settings VALUES ('cutoff', '2');
  `);
  db.tx = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  return db;
}
