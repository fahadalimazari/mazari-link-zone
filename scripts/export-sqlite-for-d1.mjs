import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const sourceDbPath = path.resolve(process.cwd(), 'data', 'mazari-link-zone.db');
const backupDir = path.resolve(process.cwd(), 'data', 'backups');
const outputSqlPath = path.join(backupDir, 'mazari-link-zone-d1-data.sql');

if (!fs.existsSync(sourceDbPath)) {
  console.error(`Source SQLite database not found at ${sourceDbPath}`);
  process.exit(1);
}

fs.mkdirSync(backupDir, { recursive: true });

function sqlEscape(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'bigint') return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
}

const db = new DatabaseSync(sourceDbPath, { readOnly: true });

const tableSpecs = [
  {
    name: 'devices',
    columns: [
      'id',
      'device_uuid',
      'last_ip_hash',
      'fingerprint_hash',
      'is_blocked',
      'block_reason',
      'last_submitted_at',
      'cooldown_reset_at',
      'total_submissions',
      'first_seen_at',
      'last_seen_at',
    ],
  },
  {
    name: 'admins',
    columns: ['id', 'email', 'password_hash', 'display_name', 'token_version', 'last_login_at', 'created_at'],
  },
  {
    name: 'submissions',
    columns: [
      'id',
      'reference_code',
      'device_id',
      'device_uuid_snapshot',
      'raw_url',
      'canonical_url',
      'invite_code',
      'group_name',
      'category',
      'status',
      'rejection_reason',
      'spam_score',
      'submitted_ip_hash',
      'user_agent',
      'submitted_at',
      'reviewed_by_admin_id',
      'reviewed_at',
      'copied_at',
      'copied_by_admin_id',
      'deleted_at',
      'deleted_by_admin_id',
    ],
  },
  {
    name: 'audit_logs',
    columns: ['id', 'submission_id', 'reference_code', 'action', 'actor_type', 'actor_identifier', 'snapshot', 'created_at'],
  },
];

const lines = [
  '-- Mazari Link Zone - Read-only SQLite to Cloudflare D1 Data Export',
  `-- Generated at ${new Date().toISOString()}`,
  '',
];

const summary = {};

for (const spec of tableSpecs) {
  const existingCols = db
    .prepare(`PRAGMA table_info(${spec.name})`)
    .all()
    .map((col) => String(col.name));

  const selectExprs = spec.columns.map((col) => {
    if (existingCols.includes(col)) return col;
    if (col === 'token_version') return '1 AS token_version';
    return `NULL AS ${col}`;
  });

  const rows = db.prepare(`SELECT ${selectExprs.join(', ')} FROM ${spec.name} ORDER BY id ASC`).all();
  summary[spec.name] = rows.length;

  if (rows.length > 0) {
    lines.push(`-- Table: ${spec.name} (${rows.length} rows)`);
    for (const row of rows) {
      const values = spec.columns.map((col) => sqlEscape(row[col]));
      lines.push(`INSERT OR IGNORE INTO ${spec.name} (${spec.columns.join(', ')}) VALUES (${values.join(', ')});`);
    }
    lines.push('');
  }
}

fs.writeFileSync(outputSqlPath, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
console.log('Exported SQLite records cleanly (read-only) to:', outputSqlPath);
console.log('Row counts:', JSON.stringify(summary));
