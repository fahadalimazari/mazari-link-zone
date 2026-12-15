import { hashPassword } from './security.ts';
import { FULL_ADMIN_PERMISSIONS, type D1DatabaseLike, type RuntimeConfig } from './types.ts';

export async function writeAuditLog(
  db: D1DatabaseLike,
  params: {
    submissionId?: number | null;
    referenceCode?: string | null;
    action: string;
    actorType: 'device' | 'admin' | 'system';
    actorIdentifier: string;
    actorAdminId?: number;
    snapshot: Record<string, unknown>;
  }
): Promise<void> {
  let actorAdminId: number | null = null;
  let snapshot = params.snapshot;
  if (params.actorType === 'admin') {
    if (!Number.isInteger(params.actorAdminId) || !params.actorAdminId) {
      throw new Error('An authenticated Admin ID is required for Admin audit events.');
    }
    const actor = await db
      .prepare('SELECT id, email, display_name FROM admins WHERE id = ?')
      .bind(params.actorAdminId)
      .first<{ id: number; email: string; display_name: string }>();
    if (!actor) {
      throw new Error('Could not resolve the authenticated Admin for the audit event.');
    }
    actorAdminId = actor.id;
    snapshot = {
      ...params.snapshot,
      actor: {
        adminId: actor.id,
        displayName: actor.display_name,
        email: actor.email,
      },
    };
  }

  await db
    .prepare(
      `INSERT INTO audit_logs (
        submission_id, reference_code, action, actor_type, actor_identifier, actor_admin_id, snapshot
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      params.submissionId ?? null,
      params.referenceCode ?? null,
      params.action,
      params.actorType,
      params.actorIdentifier,
      actorAdminId,
      JSON.stringify(snapshot)
    )
    .run();
}

export async function getAdminCount(db: D1DatabaseLike): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS total FROM admins').first<{ total: number }>();
  return Number(row?.total ?? 0);
}

/**
 * Only seeds an initial owner account when:
 * 1) the `admins` table is completely empty (brand-new database), AND
 * 2) ADMIN_EMAIL + ADMIN_PASSWORD environment secrets are configured.
 * Existing owner accounts (including migrated passwords) are NEVER overwritten.
 */
export async function ensureAdminFromEnvIfEmpty(
  db: D1DatabaseLike,
  cfg: RuntimeConfig
): Promise<void> {
  const total = await getAdminCount(db);
  if (total > 0) return;
  if (!cfg.initialAdminEmail || !cfg.initialAdminPassword) return;

  const passwordHash = await hashPassword(cfg.initialAdminPassword);
  await db
    .prepare(
      `INSERT OR IGNORE INTO admins (email, password_hash, display_name, role, permissions, is_active, token_version)
       VALUES (?, ?, 'Super Admin', 'super_admin', ?, 1, 1)`
    )
    .bind(cfg.initialAdminEmail, passwordHash, JSON.stringify(FULL_ADMIN_PERMISSIONS))
    .run();
}

/**
 * Shared D1-backed sliding/fixed window rate limiter that persists across Worker instances.
 */
export async function checkRateLimit(
  db: D1DatabaseLike,
  key: string,
  maxRequests: number,
  windowMs: number
): Promise<{ allowed: boolean; remaining: number; resetInSeconds: number }> {
  const now = Date.now();
  const cutoff = now - windowMs;

  // Atomic reset-or-increment upsert supported in SQLite 3.35+ / D1
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, count, window_start)
       VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE
           WHEN rate_limits.window_start <= ? THEN 1
           ELSE rate_limits.count + 1
         END,
         window_start = CASE
           WHEN rate_limits.window_start <= ? THEN excluded.window_start
           ELSE rate_limits.window_start
         END
       RETURNING count, window_start`
    )
    .bind(key, now, cutoff, cutoff)
    .first<{ count: number; window_start: number }>();

  const count = Number(row?.count ?? 1);
  const windowStart = Number(row?.window_start ?? now);
  const resetInSeconds = Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000));

  return {
    allowed: count <= maxRequests,
    remaining: Math.max(0, maxRequests - count),
    resetInSeconds,
  };
}
