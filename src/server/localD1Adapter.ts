import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { D1DatabaseLike, D1PreparedStatementLike, D1ResultLike } from './types.ts';

function toSqlInputs(values: unknown[]): SQLInputValue[] {
  return values.map((v) => {
    if (v === undefined) return null;
    if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint') {
      return v;
    }
    if (v instanceof Uint8Array) return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return String(v);
  });
}

class LocalD1PreparedStatement implements D1PreparedStatementLike {
  private readonly db: DatabaseSync;
  private readonly query: string;
  private readonly values: unknown[];

  constructor(db: DatabaseSync, query: string, values: unknown[] = []) {
    this.db = db;
    this.query = query;
    this.values = values;
  }

  bind(...values: unknown[]): D1PreparedStatementLike {
    return new LocalD1PreparedStatement(this.db, this.query, values);
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.query);
    const row = stmt.get(...toSqlInputs(this.values)) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) {
      return (row[colName] as T) ?? null;
    }
    return row as T;
  }

  async run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
    const stmt = this.db.prepare(this.query);
    const trimmed = this.query.trim().toUpperCase();
    // Statements with RETURNING must use .all() or .get() to capture returned rows cleanly if needed,
    // while standard INSERT/UPDATE/DELETE use .run()
    if (trimmed.includes('RETURNING ')) {
      const results = stmt.all(...toSqlInputs(this.values)) as T[];
      return {
        results,
        success: true,
        meta: { changes: results.length, last_row_id: 0 },
      };
    }
    const info = stmt.run(...toSqlInputs(this.values));
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes ?? 0),
        last_row_id: Number(info.lastInsertRowid ?? 0),
      },
    };
  }

  async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
    const stmt = this.db.prepare(this.query);
    const results = stmt.all(...toSqlInputs(this.values)) as T[];
    return {
      results,
      success: true,
      meta: { changes: 0, last_row_id: 0 },
    };
  }
}

export function createLocalD1Database(dbPath?: string): D1DatabaseLike {
  const resolvedPath =
    dbPath || process.env.SQLITE_DB_PATH || path.resolve(process.cwd(), 'data', 'mazari-link-zone.db');

  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  const sqlite = new DatabaseSync(resolvedPath);
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec('PRAGMA busy_timeout = 5000;');

  // Keep the local development schema aligned with the current D1 migrations.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_uuid TEXT NOT NULL UNIQUE,
      last_ip_hash TEXT NOT NULL,
      fingerprint_hash TEXT,
      is_blocked INTEGER NOT NULL DEFAULT 0,
      block_reason TEXT,
      last_submitted_at TEXT,
      cooldown_reset_at TEXT,
      total_submissions INTEGER NOT NULL DEFAULT 0,
      first_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT 'Owner',
      role TEXT NOT NULL DEFAULT 'admin',
      permissions TEXT NOT NULL DEFAULT '{}',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by_admin_id INTEGER,
      token_version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reference_code TEXT NOT NULL UNIQUE,
      device_id INTEGER NOT NULL,
      device_uuid_snapshot TEXT NOT NULL,
      raw_url TEXT NOT NULL,
      canonical_url TEXT NOT NULL,
      invite_code TEXT NOT NULL UNIQUE,
      group_name TEXT,
      category TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'deleted')),
      rejection_reason TEXT,
      spam_score INTEGER NOT NULL DEFAULT 0,
      submitted_ip_hash TEXT NOT NULL,
      user_agent TEXT,
      submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      reviewed_at TEXT,
      reviewed_by_admin_id INTEGER,
      copied_at TEXT,
      copied_by_admin_id INTEGER,
      deleted_at TEXT,
      deleted_by_admin_id INTEGER,
      FOREIGN KEY (device_id) REFERENCES devices(id),
      FOREIGN KEY (reviewed_by_admin_id) REFERENCES admins(id),
      FOREIGN KEY (copied_by_admin_id) REFERENCES admins(id),
      FOREIGN KEY (deleted_by_admin_id) REFERENCES admins(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      submission_id INTEGER,
      reference_code TEXT,
      action TEXT NOT NULL,
      actor_type TEXT NOT NULL,
      actor_identifier TEXT NOT NULL,
      actor_admin_id INTEGER,
      snapshot TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      window_start INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bot_link_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      source_chat_id TEXT,
      source_message_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent')),
      received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      sent_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_submissions_status_submitted_at ON submissions(status, submitted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_submissions_submitted_at ON submissions(submitted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_submissions_device_id ON submissions(device_id, submitted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_submissions_copied_at ON submissions(copied_at DESC);
    CREATE INDEX IF NOT EXISTS idx_submissions_deleted_at ON submissions(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_devices_ip_fp ON devices(last_ip_hash, fingerprint_hash);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_link_queue_source_message
      ON bot_link_queue (source_chat_id, source_message_id)
      WHERE source_chat_id IS NOT NULL AND source_message_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_bot_link_queue_status_id
      ON bot_link_queue (status, id);
  `);

  const auditLogCols = sqlite.prepare('PRAGMA table_info(audit_logs)').all() as Array<{ name: string }>;
  if (!auditLogCols.some((c) => c.name === 'actor_admin_id')) {
    sqlite.exec('ALTER TABLE audit_logs ADD COLUMN actor_admin_id INTEGER;');
  }
  sqlite.exec(`
    UPDATE audit_logs
    SET actor_admin_id = COALESCE(
      CAST(json_extract(snapshot, '$.actor.adminId') AS INTEGER),
      (
        SELECT id
        FROM admins
        WHERE lower(admins.email) = lower(audit_logs.actor_identifier)
        LIMIT 1
      ),
      CAST(json_extract(snapshot, '$.reviewed_by_admin_id') AS INTEGER),
      CAST(json_extract(snapshot, '$.copied_by_admin_id') AS INTEGER)
    )
    WHERE actor_type = 'admin' AND actor_admin_id IS NULL;
    CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created_at
      ON audit_logs(actor_admin_id, created_at DESC);
  `);

  // Safe additive migration for pre-existing local SQLite databases
  const adminCols = sqlite.prepare('PRAGMA table_info(admins)').all() as Array<{ name: string }>;
  if (!adminCols.some((c) => c.name === 'token_version')) {
    sqlite.exec('ALTER TABLE admins ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;');
  }
  if (!adminCols.some((c) => c.name === 'role')) {
    sqlite.exec("ALTER TABLE admins ADD COLUMN role TEXT NOT NULL DEFAULT 'admin';");
  }
  if (!adminCols.some((c) => c.name === 'permissions')) {
    sqlite.exec("ALTER TABLE admins ADD COLUMN permissions TEXT NOT NULL DEFAULT '{}';");
  }
  if (!adminCols.some((c) => c.name === 'is_active')) {
    sqlite.exec('ALTER TABLE admins ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;');
  }
  if (!adminCols.some((c) => c.name === 'created_by_admin_id')) {
    sqlite.exec('ALTER TABLE admins ADD COLUMN created_by_admin_id INTEGER;');
  }
  const superAdminCount = sqlite
    .prepare("SELECT COUNT(*) AS total FROM admins WHERE role = 'super_admin'")
    .get() as { total: number } | undefined;
  if (!superAdminCount || Number(superAdminCount.total) === 0) {
    sqlite.exec(`
      UPDATE admins
      SET role = 'super_admin',
          permissions = '{"canOpenLinks":true,"canReview":true,"canUpload":true,"canDelete":true,"canManageDevices":true,"canExport":true,"canViewAudit":true}'
      WHERE id = (SELECT MIN(id) FROM admins);
    `);
  }

  return {
    prepare(query: string): D1PreparedStatementLike {
      return new LocalD1PreparedStatement(sqlite, query);
    },
    async batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1ResultLike<T>[]> {
      const results: D1ResultLike<T>[] = [];
      sqlite.exec('BEGIN');
      try {
        for (const stmt of statements) {
          results.push(await stmt.run<T>());
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}
