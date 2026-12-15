import { Hono } from 'hono';
import {
  getAdminActivityAnalytics,
  getAnalyticsSeries,
  getApprovedAuditCondition,
  getKpiSummary,
} from '../analytics.ts';
import { ensureAdminFromEnvIfEmpty, getAdminCount, writeAuditLog } from '../db.ts';
import {
  type AppHonoEnv,
  d1RateLimiter,
  requireAdminAuth,
  requirePermission,
  requireSuperAdmin,
} from '../middleware.ts';
import {
  ADMIN_COOKIE_NAME,
  extractClientIp,
  hashIpAddress,
  hashPassword,
  randomHex,
  serializeHttpOnlyCookie,
  signAdminToken,
  verifyPassword,
} from '../security.ts';
import {
  FULL_ADMIN_PERMISSIONS,
  resolveAdminPermissions,
  type D1DatabaseLike,
} from '../types.ts';
import {
  ALLOWED_CATEGORIES,
  adminBootstrapSchema,
  adminCreateSubAdminSchema,
  adminCreateSubmissionsSchema,
  adminLoginSchema,
  adminProfileUpdateSchema,
  adminReviewSchema,
  adminUpdateSubAdminSchema,
  parseAndCanonicalizeWhatsAppUrl,
} from '../validation.ts';

interface AdminRow {
  id: number;
  email: string;
  password_hash: string;
  display_name: string;
  role: string | null;
  permissions: string | null;
  is_active: number | null;
  token_version: number;
  last_login_at: string | null;
}

function buildSubmissionFilterQuery(query: Record<string, string | undefined>) {
  const where: string[] = [];
  const params: (string | number)[] = [];

  const status = typeof query.status === 'string' ? query.status : 'active';
  if (status === 'active') {
    where.push('s.deleted_at IS NULL AND s.copied_at IS NULL');
  } else if (status === 'copied') {
    where.push('s.deleted_at IS NULL AND s.copied_at IS NOT NULL');
  } else if (status === 'pending') {
    where.push("s.deleted_at IS NULL AND s.status = 'pending' AND s.copied_at IS NULL");
  } else if (status === 'approved') {
    where.push("s.deleted_at IS NULL AND s.status = 'approved'");
  } else if (status === 'rejected') {
    where.push("s.deleted_at IS NULL AND s.status = 'rejected'");
  } else if (status === 'deleted') {
    where.push('s.deleted_at IS NOT NULL');
  }

  const category = typeof query.category === 'string' ? query.category.trim() : '';
  if (category && category !== 'all') {
    where.push('s.category = ?');
    params.push(category);
  }

  const search = typeof query.search === 'string' ? query.search.trim() : '';
  if (search) {
    const like = `%${search}%`;
    where.push(
      `(s.reference_code LIKE ? OR s.canonical_url LIKE ? OR s.invite_code LIKE ? OR COALESCE(s.group_name, '') LIKE ? OR s.device_uuid_snapshot LIKE ?)`
    );
    params.push(like, like, like, like, like);
  }

  const startDate = typeof query.startDate === 'string' ? query.startDate.trim() : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    where.push('date(s.submitted_at) >= date(?)');
    params.push(startDate);
  }

  const endDate = typeof query.endDate === 'string' ? query.endDate.trim() : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    where.push('date(s.submitted_at) <= date(?)');
    params.push(endDate);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  return { whereClause, params, status };
}

function isValidDateOnly(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function parsePerformanceDateRange(startDate?: string, endDate?: string) {
  const start = startDate?.trim() || null;
  const end = endDate?.trim() || null;
  if ((start && !isValidDateOnly(start)) || (end && !isValidDateOnly(end))) return null;
  if (start && end && start > end) return null;
  return { startDate: start, endDate: end };
}

function parsePerformanceTimezoneOffset(value?: string) {
  if (value === undefined) return 0;
  const offset = Number(value);
  if (!Number.isInteger(offset) || Math.abs(offset) > 840) return null;
  return offset;
}

function buildAuditDateFilter(
  alias: string,
  range: { startDate: string | null; endDate: string | null },
  timezoneOffsetMinutes: number
) {
  const conditions: string[] = [];
  const params: string[] = [];
  const localTimeModifier = `${-timezoneOffsetMinutes} minutes`;
  if (range.startDate) {
    conditions.push(`date(${alias}.created_at, ?) >= date(?)`);
    params.push(localTimeModifier, range.startDate);
  }
  if (range.endDate) {
    conditions.push(`date(${alias}.created_at, ?) <= date(?)`);
    params.push(localTimeModifier, range.endDate);
  }
  return {
    whereClause: conditions.length ? ` AND ${conditions.join(' AND ')}` : '',
    params,
  };
}

const ADMIN_PORTAL_DEVICE_UUID = '00000000-0000-0000-0000-000000000000';

function generateAdminReferenceCode(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = randomHex(3).toUpperCase();
  return `MLZ-${datePart}-${randPart}`;
}

async function getOrCreateAdminPortalDeviceId(db: D1DatabaseLike): Promise<number> {
  const existing = await db
    .prepare('SELECT id FROM devices WHERE device_uuid = ?')
    .bind(ADMIN_PORTAL_DEVICE_UUID)
    .first<{ id: number }>();
  if (existing) {
    return existing.id;
  }

  await db
    .prepare(
      `INSERT OR IGNORE INTO devices (device_uuid, last_ip_hash, fingerprint_hash, is_blocked)
       VALUES (?, 'admin-portal', 'admin-portal', 0)`
    )
    .bind(ADMIN_PORTAL_DEVICE_UUID)
    .run();

  const created = await db
    .prepare('SELECT id FROM devices WHERE device_uuid = ?')
    .bind(ADMIN_PORTAL_DEVICE_UUID)
    .first<{ id: number }>();

  if (!created) {
    throw new Error('Could not initialize admin portal device record.');
  }
  return created.id;
}

async function loadAdminPerformanceDetail(
  db: D1DatabaseLike,
  actorAdminId: number | null,
  range: { startDate: string | null; endDate: string | null },
  timezoneOffsetMinutes: number,
  page: number,
  limit: number
) {
  const actorCondition = actorAdminId === null ? 'l.actor_admin_id IS NULL' : 'l.actor_admin_id = ?';
  const actorParams = actorAdminId === null ? [] : [actorAdminId];
  const dateFilter = buildAuditDateFilter('l', range, timezoneOffsetMinutes);
  const approvedCondition = getApprovedAuditCondition('l');
  const localTimeModifier = `${-timezoneOffsetMinutes} minutes`;

  const [totalsRow, dailyRes, activityCountRow] = await Promise.all([
    db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN ${approvedCondition} THEN 1 ELSE 0 END), 0) AS approved_count,
          COALESCE(SUM(CASE WHEN l.action = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected_count,
          MAX(l.created_at) AS last_activity_at
        FROM audit_logs l
        WHERE l.actor_type = 'admin' AND ${actorCondition}`
      )
      .bind(...actorParams)
      .first<{
        approved_count: number;
        rejected_count: number;
        last_activity_at: string | null;
      }>(),
    db
      .prepare(
        `SELECT
          date(l.created_at, ?) AS activity_date,
          COALESCE(SUM(CASE WHEN ${approvedCondition} THEN 1 ELSE 0 END), 0) AS approved_count,
          COALESCE(SUM(CASE WHEN l.action = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected_count
        FROM audit_logs l
        WHERE l.actor_type = 'admin'
          AND ${actorCondition}
          AND (${approvedCondition} OR l.action = 'rejected')
          ${dateFilter.whereClause}
        GROUP BY date(l.created_at, ?)
        ORDER BY activity_date DESC`
      )
      .bind(localTimeModifier, ...actorParams, ...dateFilter.params, localTimeModifier)
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT COUNT(*) AS total
        FROM audit_logs l
        WHERE l.actor_type = 'admin'
          AND ${actorCondition}
          ${dateFilter.whereClause}`
      )
      .bind(...actorParams, ...dateFilter.params)
      .first<{ total: number }>(),
  ]);

  const activityRes = await db
    .prepare(
      `SELECT
        l.id,
        CASE
          WHEN l.action = 'admin_created'
            AND json_extract(l.snapshot, '$.status') = 'approved'
          THEN 'created_approved'
          ELSE l.action
        END AS action,
        l.submission_id,
        l.reference_code,
        l.actor_admin_id,
        COALESCE(a.display_name, json_extract(l.snapshot, '$.actor.displayName'), 'Unknown') AS actor_name,
        COALESCE(
          a.email,
          json_extract(l.snapshot, '$.actor.email'),
          CASE WHEN l.actor_identifier LIKE '%@%' THEN l.actor_identifier END,
          'Unknown'
        ) AS actor_email,
        COALESCE(s.group_name, json_extract(l.snapshot, '$.group_name')) AS group_name,
        COALESCE(s.category, json_extract(l.snapshot, '$.category')) AS category,
        COALESCE(s.canonical_url, json_extract(l.snapshot, '$.canonical_url')) AS canonical_url,
        COALESCE(s.rejection_reason, json_extract(l.snapshot, '$.rejection_reason')) AS rejection_reason,
        l.created_at
      FROM audit_logs l
      LEFT JOIN admins a ON a.id = l.actor_admin_id
      LEFT JOIN submissions s ON s.id = l.submission_id
      WHERE l.actor_type = 'admin'
        AND ${actorCondition}
        ${dateFilter.whereClause}
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT ? OFFSET ?`
    )
    .bind(...actorParams, ...dateFilter.params, limit, (page - 1) * limit)
    .all<Record<string, unknown>>();

  const approvedCount = Number(totalsRow?.approved_count ?? 0);
  const rejectedCount = Number(totalsRow?.rejected_count ?? 0);
  const total = Number(activityCountRow?.total ?? 0);

  return {
    totals: {
      approved: approvedCount,
      rejected: rejectedCount,
      processed: approvedCount + rejectedCount,
      lastActivityAt: totalsRow?.last_activity_at ?? null,
    },
    dailyStats: dailyRes.results.map((row) => ({
      activity_date: String(row.activity_date),
      approved_count: Number(row.approved_count ?? 0),
      rejected_count: Number(row.rejected_count ?? 0),
    })),
    activities: activityRes.results.map((row) => ({
      id: Number(row.id),
      action: String(row.action),
      submission_id: row.submission_id === null ? null : Number(row.submission_id),
      reference_code: (row.reference_code as string | null) ?? null,
      actor_admin_id: row.actor_admin_id === null ? null : Number(row.actor_admin_id),
      actor_name: String(row.actor_name ?? 'Unknown'),
      actor_email: String(row.actor_email ?? 'Unknown'),
      group_name: (row.group_name as string | null) ?? null,
      category: (row.category as string | null) ?? null,
      canonical_url: (row.canonical_url as string | null) ?? null,
      rejection_reason: (row.rejection_reason as string | null) ?? null,
      created_at: String(row.created_at),
    })),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export const adminRouter = new Hono<AppHonoEnv>();

const loginRateLimiter = d1RateLimiter({
  prefix: 'admin_login',
  maxRequests: 8,
  windowMs: 15 * 60 * 1000,
  errorMessage: 'Too many login attempts. Please wait 15 minutes before trying again.',
});

adminRouter.get('/bootstrap-status', async (c) => {
  const cfg = c.get('config');
  const db = c.get('db');
  await ensureAdminFromEnvIfEmpty(db, cfg);
  const total = await getAdminCount(db);
  return c.json({ needsBootstrap: total === 0 });
});

adminRouter.post('/bootstrap', loginRateLimiter, async (c) => {
  const cfg = c.get('config');
  const db = c.get('db');
  await ensureAdminFromEnvIfEmpty(db, cfg);
  const existingCount = await getAdminCount(db);
  if (existingCount > 0) {
    return c.json({ error: 'Owner account already exists.' }, 403);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload.' }, 400);
  }

  const parsed = adminBootstrapSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Please provide a valid email and password (min 8 characters).' }, 400);
  }

  const email = parsed.data.email.trim().toLowerCase();
  const displayName = parsed.data.displayName.trim();
  const passwordHash = await hashPassword(parsed.data.password);
  const now = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO admins (email, password_hash, display_name, role, permissions, is_active, token_version, last_login_at)
       VALUES (?, ?, ?, 'super_admin', ?, 1, 1, ?)`
    )
    .bind(email, passwordHash, displayName, JSON.stringify(FULL_ADMIN_PERMISSIONS), now)
    .run();

  const created = await db
    .prepare('SELECT id, email, display_name, role, permissions, token_version FROM admins WHERE email = ?')
    .bind(email)
    .first<{
      id: number;
      email: string;
      display_name: string;
      role: string | null;
      permissions: string | null;
      token_version: number;
    }>();

  if (!created) {
    return c.json({ error: 'Could not initialize owner account.' }, 500);
  }

  const resolved = resolveAdminPermissions(created.role, created.permissions);

  const token = await signAdminToken(
    {
      adminId: created.id,
      email: created.email,
      displayName: created.display_name,
      tokenVersion: Number(created.token_version ?? 1),
    },
    cfg.jwtSecret
  );

  c.header(
    'Set-Cookie',
    serializeHttpOnlyCookie(c.req.raw, ADMIN_COOKIE_NAME, token, 12 * 60 * 60)
  );

  await writeAuditLog(db, {
    action: 'admin_bootstrapped',
    actorType: 'admin',
    actorIdentifier: created.email,
    actorAdminId: created.id,
    snapshot: { adminId: created.id, email: created.email, role: resolved.role, createdAt: now },
  });

  return c.json({
    authenticated: true,
    token,
    admin: {
      id: created.id,
      email: created.email,
      displayName: created.display_name,
      role: resolved.role,
      permissions: resolved.permissions,
      lastLoginAt: now,
    },
  });
});

adminRouter.post('/login', loginRateLimiter, async (c) => {
  const cfg = c.get('config');
  const db = c.get('db');
  await ensureAdminFromEnvIfEmpty(db, cfg);

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload.' }, 400);
  }

  const parsed = adminLoginSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Please enter a valid email address and password.' }, 400);
  }

  const email = parsed.data.email.trim().toLowerCase();
  const admin = await db
    .prepare(
      'SELECT id, email, password_hash, display_name, role, permissions, is_active, token_version, last_login_at FROM admins WHERE email = ?'
    )
    .bind(email)
    .first<AdminRow>();

  const verification = admin
    ? await verifyPassword(parsed.data.password, admin.password_hash)
    : { valid: false, needsRehash: false };

  if (!admin || !verification.valid) {
    const ipHash = await hashIpAddress(extractClientIp(c.req.raw), cfg.ipHashSalt);
    await writeAuditLog(db, {
      action: 'admin_login_failed',
      actorType: 'system',
      actorIdentifier: ipHash,
      snapshot: { email },
    });
    return c.json({ error: 'Invalid admin email or password.' }, 401);
  }

  if (Number(admin.is_active ?? 1) !== 1) {
    return c.json({ error: 'This admin account has been deactivated by the Super Admin.' }, 403);
  }

  const resolved = resolveAdminPermissions(admin.role, admin.permissions);
  const now = new Date().toISOString();

  // Seamless rehash-on-login: upgrade legacy bcrypt hashes to Web Crypto PBKDF2 without altering user password
  if (verification.needsRehash) {
    const upgradedHash = await hashPassword(parsed.data.password);
    await db
      .prepare('UPDATE admins SET last_login_at = ?, password_hash = ? WHERE id = ?')
      .bind(now, upgradedHash, admin.id)
      .run();
  } else {
    await db.prepare('UPDATE admins SET last_login_at = ? WHERE id = ?').bind(now, admin.id).run();
  }

  const token = await signAdminToken(
    {
      adminId: admin.id,
      email: admin.email,
      displayName: admin.display_name,
      tokenVersion: Number(admin.token_version ?? 1),
    },
    cfg.jwtSecret
  );

  c.header(
    'Set-Cookie',
    serializeHttpOnlyCookie(c.req.raw, ADMIN_COOKIE_NAME, token, 12 * 60 * 60)
  );

  await writeAuditLog(db, {
    action: 'admin_login',
    actorType: 'admin',
    actorIdentifier: admin.email,
    actorAdminId: admin.id,
    snapshot: {
      adminId: admin.id,
      email: admin.email,
      role: resolved.role,
      loginAt: now,
      passwordUpgradedToPbkdf2: verification.needsRehash,
    },
  });

  return c.json({
    authenticated: true,
    token,
    admin: {
      id: admin.id,
      email: admin.email,
      displayName: admin.display_name,
      role: resolved.role,
      permissions: resolved.permissions,
      lastLoginAt: now,
    },
  });
});

adminRouter.post('/logout', (c) => {
  c.header('Set-Cookie', serializeHttpOnlyCookie(c.req.raw, ADMIN_COOKIE_NAME, '', 0));
  return c.json({ ok: true });
});

adminRouter.get('/me', requireAdminAuth, (c) => {
  return c.json({ authenticated: true, admin: c.get('admin') });
});

adminRouter.post('/profile', requireAdminAuth, async (c) => {
  const cfg = c.get('config');
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload.' }, 400);
  }

  const parsed = adminProfileUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error:
          'Please check your email, name, or password fields (minimum 8 characters for new password).',
      },
      400
    );
  }

  const admin = await db
    .prepare(
      'SELECT id, email, password_hash, display_name, role, permissions, is_active, token_version FROM admins WHERE id = ?'
    )
    .bind(sessionAdmin.adminId)
    .first<AdminRow>();

  const check = admin
    ? await verifyPassword(parsed.data.currentPassword, admin.password_hash)
    : { valid: false, needsRehash: false };

  if (!admin || !check.valid) {
    return c.json({ error: 'Current password is incorrect.' }, 400);
  }

  const nextEmail = parsed.data.newEmail ? parsed.data.newEmail.trim().toLowerCase() : admin.email;
  const nextDisplayName = parsed.data.displayName ? parsed.data.displayName.trim() : admin.display_name;
  const nextHash = parsed.data.newPassword
    ? await hashPassword(parsed.data.newPassword)
    : check.needsRehash
      ? await hashPassword(parsed.data.currentPassword)
      : admin.password_hash;

  const shouldBumpTokenVersion = Boolean(parsed.data.newPassword) || nextEmail !== admin.email;
  const nextTokenVersion = Number(admin.token_version ?? 1) + (shouldBumpTokenVersion ? 1 : 0);

  await db
    .prepare(
      'UPDATE admins SET email = ?, display_name = ?, password_hash = ?, token_version = ? WHERE id = ?'
    )
    .bind(nextEmail, nextDisplayName, nextHash, nextTokenVersion, admin.id)
    .run();

  const refreshedToken = await signAdminToken(
    {
      adminId: admin.id,
      email: nextEmail,
      displayName: nextDisplayName,
      tokenVersion: nextTokenVersion,
    },
    cfg.jwtSecret
  );

  c.header(
    'Set-Cookie',
    serializeHttpOnlyCookie(c.req.raw, ADMIN_COOKIE_NAME, refreshedToken, 12 * 60 * 60)
  );

  await writeAuditLog(db, {
    action: 'admin_profile_updated',
    actorType: 'admin',
    actorIdentifier: nextEmail,
    actorAdminId: sessionAdmin.adminId,
    snapshot: {
      adminId: admin.id,
      previousEmail: admin.email,
      nextEmail,
      displayName: nextDisplayName,
      passwordChanged: Boolean(parsed.data.newPassword),
      updatedAt: new Date().toISOString(),
    },
  });

  const resolved = resolveAdminPermissions(admin.role, admin.permissions);

  return c.json({
    ok: true,
    token: refreshedToken,
    message: 'Account settings updated successfully.',
    admin: {
      id: admin.id,
      email: nextEmail,
      displayName: nextDisplayName,
      role: resolved.role,
      permissions: resolved.permissions,
    },
  });
});

// ==========================================
// SUPER ADMIN ADMIN PERFORMANCE
// ==========================================
adminRouter.get('/performance', requireAdminAuth, requireSuperAdmin, async (c) => {
  const db = c.get('db');
  const range = parsePerformanceDateRange(c.req.query('startDate'), c.req.query('endDate'));
  const timezoneOffsetMinutes = parsePerformanceTimezoneOffset(c.req.query('timezoneOffsetMinutes'));
  if (!range || timezoneOffsetMinutes === null) {
    return c.json(
      { error: 'Provide valid YYYY-MM-DD date filters and a valid timezone offset.' },
      400
    );
  }
  const approvedCondition = getApprovedAuditCondition('l');

  const [adminRows, unknownRow] = await Promise.all([
    db
      .prepare(
        `SELECT
          a.id,
          a.display_name,
          a.email,
          COALESCE(SUM(CASE WHEN ${approvedCondition} THEN 1 ELSE 0 END), 0) AS approved_count,
          COALESCE(SUM(CASE WHEN l.action = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected_count,
          MAX(l.created_at) AS last_activity_at,
          COUNT(l.id) AS activity_count
        FROM admins a
        LEFT JOIN audit_logs l
          ON l.actor_admin_id = a.id AND l.actor_type = 'admin'
        GROUP BY a.id
        ORDER BY a.display_name COLLATE NOCASE, a.email COLLATE NOCASE`
      )
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN ${approvedCondition} THEN 1 ELSE 0 END), 0) AS approved_count,
          COALESCE(SUM(CASE WHEN l.action = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected_count,
          MAX(l.created_at) AS last_activity_at,
          COUNT(l.id) AS activity_count
        FROM audit_logs l
        WHERE l.actor_type = 'admin' AND l.actor_admin_id IS NULL`
      )
      .first<Record<string, unknown>>(),
  ]);

  const dailyFilter = buildAuditDateFilter('l', range, timezoneOffsetMinutes);
  const localTimeModifier = `${-timezoneOffsetMinutes} minutes`;
  const dailyRows = await db
    .prepare(
      `SELECT
        l.actor_admin_id AS admin_id,
        COALESCE(a.display_name, json_extract(l.snapshot, '$.actor.displayName'), 'Unknown') AS admin_name,
        COALESCE(
          a.email,
          json_extract(l.snapshot, '$.actor.email'),
          CASE WHEN l.actor_identifier LIKE '%@%' THEN l.actor_identifier END,
          'Unknown'
        ) AS admin_email,
        date(l.created_at, ?) AS activity_date,
        COALESCE(SUM(CASE WHEN ${approvedCondition} THEN 1 ELSE 0 END), 0) AS approved_count,
        COALESCE(SUM(CASE WHEN l.action = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected_count
      FROM audit_logs l
      LEFT JOIN admins a ON a.id = l.actor_admin_id
      WHERE l.actor_type = 'admin'
        AND (${approvedCondition} OR l.action = 'rejected')
        ${dailyFilter.whereClause}
      GROUP BY
        l.actor_admin_id,
        date(l.created_at, ?),
        COALESCE(a.display_name, json_extract(l.snapshot, '$.actor.displayName'), 'Unknown'),
        COALESCE(
          a.email,
          json_extract(l.snapshot, '$.actor.email'),
          CASE WHEN l.actor_identifier LIKE '%@%' THEN l.actor_identifier END,
          'Unknown'
        )
      ORDER BY activity_date DESC, admin_name COLLATE NOCASE`
    )
    .bind(localTimeModifier, ...dailyFilter.params, localTimeModifier)
    .all<Record<string, unknown>>();

  const admins: Array<{
    id: number | null;
    displayName: string;
    email: string;
    approved: number;
    rejected: number;
    processed: number;
    lastActivityAt: string | null;
  }> = adminRows.results.map((row) => {
    const approved = Number(row.approved_count ?? 0);
    const rejected = Number(row.rejected_count ?? 0);
    return {
      id: Number(row.id),
      displayName: String(row.display_name),
      email: String(row.email),
      approved,
      rejected,
      processed: approved + rejected,
      lastActivityAt: (row.last_activity_at as string | null) ?? null,
    };
  });

  if (Number(unknownRow?.activity_count ?? 0) > 0) {
    const approved = Number(unknownRow?.approved_count ?? 0);
    const rejected = Number(unknownRow?.rejected_count ?? 0);
    admins.push({
      id: null,
      displayName: 'Unknown',
      email: 'Unknown',
      approved,
      rejected,
      processed: approved + rejected,
      lastActivityAt: (unknownRow?.last_activity_at as string | null) ?? null,
    });
  }

  return c.json({
    admins,
    dailyStats: dailyRows.results.map((row) => ({
      admin_id: row.admin_id === null ? null : Number(row.admin_id),
      admin_name: String(row.admin_name ?? 'Unknown'),
      admin_email: String(row.admin_email ?? 'Unknown'),
      activity_date: String(row.activity_date),
      approved_count: Number(row.approved_count ?? 0),
      rejected_count: Number(row.rejected_count ?? 0),
    })),
    dateRange: { ...range, timezoneOffsetMinutes },
  });
});

adminRouter.get('/performance/unknown', requireAdminAuth, requireSuperAdmin, async (c) => {
  const db = c.get('db');
  const range = parsePerformanceDateRange(c.req.query('startDate'), c.req.query('endDate'));
  const timezoneOffsetMinutes = parsePerformanceTimezoneOffset(c.req.query('timezoneOffsetMinutes'));
  if (!range || timezoneOffsetMinutes === null) {
    return c.json(
      { error: 'Provide valid YYYY-MM-DD date filters and a valid timezone offset.' },
      400
    );
  }
  const page = Math.max(1, Number(c.req.query('page') || 1));
  const limit = Math.min(100, Math.max(10, Number(c.req.query('limit') || 50)));
  const detail = await loadAdminPerformanceDetail(
    db,
    null,
    range,
    timezoneOffsetMinutes,
    page,
    limit
  );
  return c.json({
    admin: { id: null, displayName: 'Unknown', email: 'Unknown' },
    ...detail,
    dateRange: { ...range, timezoneOffsetMinutes },
  });
});

adminRouter.get('/performance/:id', requireAdminAuth, requireSuperAdmin, async (c) => {
  const db = c.get('db');
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'Invalid Admin ID.' }, 400);
  }
  const range = parsePerformanceDateRange(c.req.query('startDate'), c.req.query('endDate'));
  const timezoneOffsetMinutes = parsePerformanceTimezoneOffset(c.req.query('timezoneOffsetMinutes'));
  if (!range || timezoneOffsetMinutes === null) {
    return c.json(
      { error: 'Provide valid YYYY-MM-DD date filters and a valid timezone offset.' },
      400
    );
  }
  const admin = await db
    .prepare('SELECT id, display_name, email FROM admins WHERE id = ?')
    .bind(id)
    .first<{ id: number; display_name: string; email: string }>();
  if (!admin) {
    return c.json({ error: 'Admin not found.' }, 404);
  }

  const page = Math.max(1, Number(c.req.query('page') || 1));
  const limit = Math.min(100, Math.max(10, Number(c.req.query('limit') || 50)));
  const detail = await loadAdminPerformanceDetail(
    db,
    id,
    range,
    timezoneOffsetMinutes,
    page,
    limit
  );
  return c.json({
    admin: {
      id: admin.id,
      displayName: admin.display_name,
      email: admin.email,
    },
    ...detail,
    dateRange: { ...range, timezoneOffsetMinutes },
  });
});

// ==========================================
// SUPER ADMIN TEAM & PERMISSIONS MANAGEMENT
// ==========================================
adminRouter.get('/team', requireAdminAuth, requireSuperAdmin, async (c) => {
  const db = c.get('db');
  const rows = await db
    .prepare(
      `SELECT id, email, display_name, role, permissions, is_active, created_at, last_login_at
       FROM admins
       ORDER BY CASE WHEN role = 'super_admin' THEN 0 ELSE 1 END, created_at ASC`
    )
    .all<{
      id: number;
      email: string;
      display_name: string;
      role: string;
      permissions: string | null;
      is_active: number | null;
      created_at: string;
      last_login_at: string | null;
    }>();

  const members = rows.results.map((row) => {
    const resolved = resolveAdminPermissions(row.role, row.permissions);
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: resolved.role,
      permissions: resolved.permissions,
      isActive: Number(row.is_active ?? 1) === 1,
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at,
    };
  });

  return c.json({ members });
});

adminRouter.post('/team', requireAdminAuth, requireSuperAdmin, async (c) => {
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload.' }, 400);
  }

  const parsed = adminCreateSubAdminSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Please provide a valid email, name (min 2 chars), and password (min 8 chars).' },
      400
    );
  }

  const email = parsed.data.email.trim().toLowerCase();
  const displayName = parsed.data.displayName.trim();
  const existing = await db
    .prepare('SELECT id FROM admins WHERE email = ?')
    .bind(email)
    .first<{ id: number }>();

  if (existing) {
    return c.json({ error: 'An admin account with this email already exists.' }, 409);
  }

  const passwordHash = await hashPassword(parsed.data.password);
  const permissionsJson = JSON.stringify(parsed.data.permissions);
  const isActive = parsed.data.isActive ? 1 : 0;

  await db
    .prepare(
      `INSERT INTO admins (email, password_hash, display_name, role, permissions, is_active, created_by_admin_id, token_version)
       VALUES (?, ?, ?, 'admin', ?, ?, ?, 1)`
    )
    .bind(email, passwordHash, displayName, permissionsJson, isActive, sessionAdmin.adminId)
    .run();

  const created = await db
    .prepare(
      'SELECT id, email, display_name, role, permissions, is_active, created_at, last_login_at FROM admins WHERE email = ?'
    )
    .bind(email)
    .first<{
      id: number;
      email: string;
      display_name: string;
      role: string;
      permissions: string;
      is_active: number;
      created_at: string;
      last_login_at: string | null;
    }>();

  if (!created) {
    return c.json({ error: 'Could not create admin account.' }, 500);
  }

  const resolved = resolveAdminPermissions(created.role, created.permissions);

  await writeAuditLog(db, {
    action: 'admin_member_created',
    actorType: 'admin',
    actorIdentifier: sessionAdmin.email,
    actorAdminId: sessionAdmin.adminId,
    snapshot: {
      memberId: created.id,
      email: created.email,
      displayName: created.display_name,
      role: resolved.role,
      permissions: resolved.permissions,
      isActive: Number(created.is_active) === 1,
    },
  });

  return c.json(
    {
      ok: true,
      member: {
        id: created.id,
        email: created.email,
        displayName: created.display_name,
        role: resolved.role,
        permissions: resolved.permissions,
        isActive: Number(created.is_active) === 1,
        createdAt: created.created_at,
        lastLoginAt: created.last_login_at,
      },
    },
    201
  );
});

adminRouter.patch('/team/:id', requireAdminAuth, requireSuperAdmin, async (c) => {
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;
  const targetId = Number(c.req.param('id'));
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return c.json({ error: 'Invalid admin ID.' }, 400);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload.' }, 400);
  }

  const parsed = adminUpdateSubAdminSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid admin update payload.' }, 400);
  }

  const target = await db
    .prepare(
      'SELECT id, email, display_name, password_hash, role, permissions, is_active, token_version FROM admins WHERE id = ?'
    )
    .bind(targetId)
    .first<AdminRow>();

  if (!target) {
    return c.json({ error: 'Admin account not found.' }, 404);
  }

  if (target.role === 'super_admin') {
    return c.json({ error: 'Super Admin role permissions cannot be restricted.' }, 400);
  }

  const nextDisplayName = parsed.data.displayName ? parsed.data.displayName.trim() : target.display_name;
  const nextPermissionsJson = parsed.data.permissions
    ? JSON.stringify(parsed.data.permissions)
    : target.permissions || '{}';
  const nextIsActive =
    typeof parsed.data.isActive === 'boolean'
      ? parsed.data.isActive
        ? 1
        : 0
      : Number(target.is_active ?? 1);
  const nextHash = parsed.data.password
    ? await hashPassword(parsed.data.password)
    : target.password_hash;
  const shouldBumpToken = Boolean(parsed.data.password) || nextIsActive === 0;
  const nextTokenVersion = Number(target.token_version ?? 1) + (shouldBumpToken ? 1 : 0);

  await db
    .prepare(
      `UPDATE admins
       SET display_name = ?, permissions = ?, is_active = ?, password_hash = ?, token_version = ?
       WHERE id = ?`
    )
    .bind(nextDisplayName, nextPermissionsJson, nextIsActive, nextHash, nextTokenVersion, targetId)
    .run();

  const updated = await db
    .prepare(
      'SELECT id, email, display_name, role, permissions, is_active, created_at, last_login_at FROM admins WHERE id = ?'
    )
    .bind(targetId)
    .first<{
      id: number;
      email: string;
      display_name: string;
      role: string;
      permissions: string;
      is_active: number;
      created_at: string;
      last_login_at: string | null;
    }>();

  if (!updated) {
    return c.json({ error: 'Admin account not found after update.' }, 404);
  }

  const resolved = resolveAdminPermissions(updated.role, updated.permissions);

  await writeAuditLog(db, {
    action: 'admin_member_updated',
    actorType: 'admin',
    actorIdentifier: sessionAdmin.email,
    actorAdminId: sessionAdmin.adminId,
    snapshot: {
      memberId: updated.id,
      email: updated.email,
      displayName: updated.display_name,
      permissions: resolved.permissions,
      isActive: Number(updated.is_active) === 1,
      passwordReset: Boolean(parsed.data.password),
    },
  });

  return c.json({
    ok: true,
    member: {
      id: updated.id,
      email: updated.email,
      displayName: updated.display_name,
      role: resolved.role,
      permissions: resolved.permissions,
      isActive: Number(updated.is_active) === 1,
      createdAt: updated.created_at,
      lastLoginAt: updated.last_login_at,
    },
  });
});

adminRouter.delete('/team/:id', requireAdminAuth, requireSuperAdmin, async (c) => {
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;
  const targetId = Number(c.req.param('id'));
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return c.json({ error: 'Invalid admin ID.' }, 400);
  }

  if (targetId === sessionAdmin.adminId) {
    return c.json({ error: 'You cannot remove your own Super Admin account.' }, 400);
  }

  const target = await db
    .prepare('SELECT id, email, display_name, role FROM admins WHERE id = ?')
    .bind(targetId)
    .first<{ id: number; email: string; display_name: string; role: string }>();

  if (!target) {
    return c.json({ error: 'Admin account not found.' }, 404);
  }

  if (target.role === 'super_admin') {
    return c.json({ error: 'Super Admin accounts cannot be deleted.' }, 403);
  }

  // Nullify foreign key references safely before deleting the admin row
  await db.batch([
    db.prepare('UPDATE submissions SET reviewed_by_admin_id = NULL WHERE reviewed_by_admin_id = ?').bind(targetId),
    db.prepare('UPDATE submissions SET copied_by_admin_id = NULL WHERE copied_by_admin_id = ?').bind(targetId),
    db.prepare('UPDATE submissions SET deleted_by_admin_id = NULL WHERE deleted_by_admin_id = ?').bind(targetId),
    db.prepare('UPDATE admins SET created_by_admin_id = NULL WHERE created_by_admin_id = ?').bind(targetId),
    db.prepare("DELETE FROM admins WHERE id = ? AND role != 'super_admin'").bind(targetId),
  ]);

  await writeAuditLog(db, {
    action: 'admin_member_removed',
    actorType: 'admin',
    actorIdentifier: sessionAdmin.email,
    actorAdminId: sessionAdmin.adminId,
    snapshot: {
      removedAdminId: target.id,
      email: target.email,
      displayName: target.display_name,
    },
  });

  return c.json({ ok: true, id: targetId });
});

adminRouter.get('/analytics', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;
  const tzOffsetMinutes = Number(c.req.query('tzOffsetMinutes') || 0);
  const startDate = c.req.query('startDate');
  const endDate = c.req.query('endDate');

  if (sessionAdmin.role !== 'super_admin') {
    return c.json({
      scope: 'personal' as const,
      ...(await getAdminActivityAnalytics(db, sessionAdmin.adminId, tzOffsetMinutes)),
    });
  }

  const [kpis, series, personalAnalytics] = await Promise.all([
    getKpiSummary(db, tzOffsetMinutes),
    getAnalyticsSeries(db, { tzOffsetMinutes, startDate, endDate }),
    getAdminActivityAnalytics(db, sessionAdmin.adminId, tzOffsetMinutes),
  ]);

  return c.json({
    scope: 'all' as const,
    kpis,
    ...series,
    personalAnalytics,
  });
});

adminRouter.get('/submissions', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;
  const canOpenLinks =
    sessionAdmin.role === 'super_admin' || sessionAdmin.permissions.canOpenLinks;
  const page = Math.max(1, Number(c.req.query('page') || 1));
  const limit = Math.min(100, Math.max(5, Number(c.req.query('limit') || 25)));
  const offset = (page - 1) * limit;

  const { whereClause, params, status } = buildSubmissionFilterQuery({
    status: c.req.query('status'),
    category: c.req.query('category'),
    search: c.req.query('search'),
    startDate: c.req.query('startDate'),
    endDate: c.req.query('endDate'),
  });

  const totalRow = await db
    .prepare(`SELECT COUNT(*) AS total FROM submissions s ${whereClause}`)
    .bind(...params)
    .first<{ total: number }>();

  const orderBy =
    status === 'copied'
      ? 'ORDER BY COALESCE(s.copied_at, s.submitted_at) DESC'
      : 'ORDER BY s.submitted_at DESC';

  const itemsRes = await db
    .prepare(
      `SELECT
        s.id, s.reference_code, s.device_id, s.device_uuid_snapshot, s.raw_url,
        s.canonical_url, s.invite_code, s.group_name, s.category, s.status,
        s.rejection_reason, s.spam_score, s.submitted_at, s.reviewed_at,
        s.reviewed_by_admin_id, s.copied_at, s.copied_by_admin_id, s.deleted_at,
        d.is_blocked AS device_blocked,
        a.display_name AS reviewed_by_name,
        a.email AS reviewed_by_email,
        ca.display_name AS copied_by_name,
        ca.email AS copied_by_email
      FROM submissions s
      LEFT JOIN devices d ON d.id = s.device_id
      LEFT JOIN admins a ON a.id = s.reviewed_by_admin_id
      LEFT JOIN admins ca ON ca.id = s.copied_by_admin_id
      ${whereClause}
      ${orderBy}
      LIMIT ? OFFSET ?`
    )
    .bind(...params, limit, offset)
    .all<Record<string, unknown>>();

  const total = Number(totalRow?.total ?? 0);
  const items = canOpenLinks
    ? itemsRes.results
    : itemsRes.results.map((row) => ({
        ...row,
        raw_url: '',
        canonical_url: 'Restricted by Super Admin',
        invite_code: 'LOCKED',
      }));

  return c.json({
    items,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  });
});

// Admin Direct Create / Bulk Upload Links (requires canUpload permission)
adminRouter.post('/submissions', requireAdminAuth, requirePermission('canUpload'), async (c) => {
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload.' }, 400);
  }

  const parsed = adminCreateSubmissionsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Provide 1 to 50 valid WhatsApp group invite links per upload.' },
      400
    );
  }

  const adminDeviceId = await getOrCreateAdminPortalDeviceId(db);
  const initialStatus = parsed.data.initialStatus;
  const now = new Date().toISOString();

  const createdItems: Record<string, unknown>[] = [];
  const skippedItems: Array<{ url: string; reason: string }> = [];
  const seenBatchCodes = new Set<string>();

  for (const entry of parsed.data.links) {
    const urlCheck = parseAndCanonicalizeWhatsAppUrl(entry.url);
    if (!urlCheck.valid || !urlCheck.inviteCode || !urlCheck.canonicalUrl) {
      skippedItems.push({
        url: entry.url,
        reason: urlCheck.error || 'Invalid WhatsApp invite URL.',
      });
      continue;
    }

    if (seenBatchCodes.has(urlCheck.inviteCode)) {
      skippedItems.push({
        url: urlCheck.canonicalUrl,
        reason: 'Duplicate link within upload batch.',
      });
      continue;
    }
    seenBatchCodes.add(urlCheck.inviteCode);

    const existingDup = await db
      .prepare('SELECT id, reference_code FROM submissions WHERE invite_code = ?')
      .bind(urlCheck.inviteCode)
      .first<{ id: number; reference_code: string }>();

    if (existingDup) {
      skippedItems.push({
        url: urlCheck.canonicalUrl,
        reason: `Already exists (${existingDup.reference_code}).`,
      });
      continue;
    }

    const safeCategory =
      entry.category && (ALLOWED_CATEGORIES as readonly string[]).includes(entry.category)
        ? entry.category
        : 'Other';
    const safeGroupName = entry.groupName ? entry.groupName.slice(0, 100) : null;
    const refCode = generateAdminReferenceCode();
    const reviewedAt = initialStatus === 'approved' ? now : null;
    const reviewedByAdminId = initialStatus === 'approved' ? sessionAdmin.adminId : null;

    await db
      .prepare(
        `INSERT INTO submissions (
          reference_code, device_id, device_uuid_snapshot, raw_url, canonical_url,
          invite_code, group_name, category, status, spam_score, submitted_ip_hash,
          user_agent, submitted_at, reviewed_at, reviewed_by_admin_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'admin-dashboard', 'admin-dashboard', ?, ?, ?)`
      )
      .bind(
        refCode,
        adminDeviceId,
        ADMIN_PORTAL_DEVICE_UUID,
        entry.url.slice(0, 500),
        urlCheck.canonicalUrl,
        urlCheck.inviteCode,
        safeGroupName,
        safeCategory,
        initialStatus,
        now,
        reviewedAt,
        reviewedByAdminId
      )
      .run();

    const inserted = await db
      .prepare(
        `SELECT s.*, 0 AS device_blocked,
                a.display_name AS reviewed_by_name, a.email AS reviewed_by_email,
                ca.display_name AS copied_by_name, ca.email AS copied_by_email
         FROM submissions s
         LEFT JOIN admins a ON a.id = s.reviewed_by_admin_id
         LEFT JOIN admins ca ON ca.id = s.copied_by_admin_id
         WHERE s.reference_code = ?`
      )
      .bind(refCode)
      .first<Record<string, unknown>>();

    if (inserted) {
      createdItems.push(inserted);
      await writeAuditLog(db, {
        submissionId: Number(inserted.id),
        referenceCode: refCode,
        action: initialStatus === 'approved' ? 'created_approved' : 'admin_created',
        actorType: 'admin',
        actorIdentifier: sessionAdmin.email,
        actorAdminId: sessionAdmin.adminId,
        snapshot: {
          ...inserted,
          actor: {
            adminId: sessionAdmin.adminId,
            displayName: sessionAdmin.displayName,
            email: sessionAdmin.email,
          },
        },
      });
    }
  }

  return c.json({
    ok: true,
    createdCount: createdItems.length,
    skippedCount: skippedItems.length,
    created: createdItems,
    skipped: skippedItems,
  });
});

adminRouter.get(
  '/submissions/export',
  requireAdminAuth,
  requirePermission('canExport'),
  requirePermission('canOpenLinks'),
  async (c) => {
  const db = c.get('db');
  const format = c.req.query('format') === 'json' ? 'json' : 'csv';
  const { whereClause, params } = buildSubmissionFilterQuery({
    status: c.req.query('status'),
    category: c.req.query('category'),
    search: c.req.query('search'),
    startDate: c.req.query('startDate'),
    endDate: c.req.query('endDate'),
  });

  const rowsRes = await db
    .prepare(
      `SELECT
        s.reference_code, s.canonical_url, s.invite_code, s.group_name, s.category,
        s.status, s.rejection_reason, s.spam_score, s.device_uuid_snapshot,
        s.submitted_at, s.reviewed_at, s.copied_at, s.deleted_at,
        a.email AS reviewed_by_email,
        ca.email AS copied_by_email
      FROM submissions s
      LEFT JOIN admins a ON a.id = s.reviewed_by_admin_id
      LEFT JOIN admins ca ON ca.id = s.copied_by_admin_id
      ${whereClause}
      ORDER BY s.submitted_at DESC`
    )
    .bind(...params)
    .all<Record<string, unknown>>();

  const rows = rowsRes.results;

  if (format === 'json') {
    return new Response(JSON.stringify(rows, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="mazari-submissions-history.json"',
      },
    });
  }

  const headers = [
    'reference_code',
    'canonical_url',
    'invite_code',
    'group_name',
    'category',
    'status',
    'rejection_reason',
    'spam_score',
    'device_uuid_snapshot',
    'submitted_at',
    'reviewed_at',
    'reviewed_by_email',
    'copied_at',
    'copied_by_email',
    'deleted_at',
  ];

  const escapeCsv = (val: unknown) => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const csvLines = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(',')),
  ];

  return new Response(csvLines.join('\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="mazari-submissions-history.csv"',
    },
  });
});

// Atomic Copy-to-Approve + Remove from Active Queue (requires canOpenLinks)
adminRouter.post('/submissions/:id/copy', requireAdminAuth, requirePermission('canOpenLinks'), async (c) => {
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'Invalid submission ID.' }, 400);
  }

  const now = new Date().toISOString();
  const updateRes = await db
    .prepare(
      `UPDATE submissions
       SET status = 'approved',
           reviewed_at = ?,
           reviewed_by_admin_id = ?,
           copied_at = ?,
           copied_by_admin_id = ?
       WHERE id = ? AND deleted_at IS NULL AND copied_at IS NULL`
    )
    .bind(now, sessionAdmin.adminId, now, sessionAdmin.adminId, id)
    .run();

  if (Number(updateRes.meta?.changes ?? 0) === 0) {
    const existing = await db
      .prepare('SELECT id, copied_at, deleted_at FROM submissions WHERE id = ?')
      .bind(id)
      .first<{ id: number; copied_at: string | null; deleted_at: string | null }>();

    if (!existing || existing.deleted_at) {
      return c.json({ error: 'Submission not found.' }, 404);
    }
    return c.json(
      {
        alreadyCopied: true,
        error: 'This link was already copied and moved to Copied History.',
      },
      409
    );
  }

  const updated = await db
    .prepare(
      `SELECT s.*, d.is_blocked AS device_blocked,
              a.display_name AS reviewed_by_name, a.email AS reviewed_by_email,
              ca.display_name AS copied_by_name, ca.email AS copied_by_email
       FROM submissions s
       LEFT JOIN devices d ON d.id = s.device_id
       LEFT JOIN admins a ON a.id = s.reviewed_by_admin_id
       LEFT JOIN admins ca ON ca.id = s.copied_by_admin_id
       WHERE s.id = ?`
    )
    .bind(id)
    .first<Record<string, unknown>>();

  await writeAuditLog(db, {
    submissionId: id,
    referenceCode: updated ? String(updated.reference_code) : null,
    action: 'copied_and_approved',
    actorType: 'admin',
    actorIdentifier: sessionAdmin.email,
    actorAdminId: sessionAdmin.adminId,
    snapshot: {
      ...(updated ?? { id, copiedAt: now }),
      actor: {
        adminId: sessionAdmin.adminId,
        displayName: sessionAdmin.displayName,
        email: sessionAdmin.email,
      },
    },
  });

  return c.json({ ok: true, submission: updated });
});

adminRouter.patch('/submissions/:id/review', requireAdminAuth, requirePermission('canReview'), async (c) => {
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'Invalid submission ID.' }, 400);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload.' }, 400);
  }

  const parsed = adminReviewSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid review payload.' }, 400);
  }

  const existing = await db
    .prepare('SELECT id FROM submissions WHERE id = ? AND deleted_at IS NULL')
    .bind(id)
    .first<{ id: number }>();

  if (!existing) {
    return c.json({ error: 'Submission not found.' }, 404);
  }

  const now = new Date().toISOString();
  const reason =
    parsed.data.status === 'rejected'
      ? parsed.data.rejectionReason || 'Did not meet guidelines'
      : null;

  await db
    .prepare(
      `UPDATE submissions
       SET status = ?,
           rejection_reason = ?,
           reviewed_by_admin_id = ?,
           reviewed_at = ?
       WHERE id = ?`
    )
    .bind(parsed.data.status, reason, sessionAdmin.adminId, now, id)
    .run();

  const updated = await db
    .prepare(
      `SELECT s.*, d.is_blocked AS device_blocked,
              a.display_name AS reviewed_by_name, a.email AS reviewed_by_email,
              ca.display_name AS copied_by_name, ca.email AS copied_by_email
       FROM submissions s
       LEFT JOIN devices d ON d.id = s.device_id
       LEFT JOIN admins a ON a.id = s.reviewed_by_admin_id
       LEFT JOIN admins ca ON ca.id = s.copied_by_admin_id
       WHERE s.id = ?`
    )
    .bind(id)
    .first<Record<string, unknown>>();

  await writeAuditLog(db, {
    submissionId: id,
    referenceCode: updated ? String(updated.reference_code) : null,
    action: parsed.data.status,
    actorType: 'admin',
    actorIdentifier: sessionAdmin.email,
    actorAdminId: sessionAdmin.adminId,
    snapshot: {
      ...(updated ?? { id, status: parsed.data.status }),
      actor: {
        adminId: sessionAdmin.adminId,
        displayName: sessionAdmin.displayName,
        email: sessionAdmin.email,
      },
    },
  });

  return c.json({ submission: updated });
});

adminRouter.delete('/submissions/:id', requireAdminAuth, requirePermission('canDelete'), async (c) => {
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'Invalid submission ID.' }, 400);
  }

  const now = new Date().toISOString();
  const res = await db
    .prepare(
      `UPDATE submissions
       SET status = 'deleted',
           deleted_at = ?,
           deleted_by_admin_id = ?
       WHERE id = ? AND deleted_at IS NULL`
    )
    .bind(now, sessionAdmin.adminId, id)
    .run();

  if (Number(res.meta?.changes ?? 0) === 0) {
    return c.json({ error: 'Submission not found or already deleted.' }, 404);
  }

  const updated = await db
    .prepare('SELECT * FROM submissions WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();

  await writeAuditLog(db, {
    submissionId: id,
    referenceCode: updated ? String(updated.reference_code) : null,
    action: 'deleted',
    actorType: 'admin',
    actorIdentifier: sessionAdmin.email,
    actorAdminId: sessionAdmin.adminId,
    snapshot: updated ?? { id, deletedAt: now },
  });

  return c.json({ ok: true, id, preservedInHistory: true });
});

adminRouter.get('/devices', requireAdminAuth, requirePermission('canManageDevices'), async (c) => {
  const db = c.get('db');
  const search = (c.req.query('search') || '').trim();
  const where = search ? 'WHERE d.device_uuid LIKE ?' : '';
  const params = search ? [`%${search}%`] : [];

  const devicesRes = await db
    .prepare(
      `SELECT
        d.id, d.device_uuid, d.is_blocked, d.block_reason,
        d.last_submitted_at, d.cooldown_reset_at, d.total_submissions,
        d.first_seen_at, d.last_seen_at
      FROM devices d
      ${where}
      ORDER BY COALESCE(d.last_submitted_at, d.last_seen_at) DESC
      LIMIT 200`
    )
    .bind(...params)
    .all<Record<string, unknown>>();

  return c.json({ devices: devicesRes.results });
});

adminRouter.post('/devices/:id/reset-cooldown', requireAdminAuth, requirePermission('canManageDevices'), async (c) => {
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'Invalid device ID.' }, 400);
  }

  const device = await db
    .prepare('SELECT * FROM devices WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();

  if (!device) {
    return c.json({ error: 'Device not found.' }, 404);
  }

  const now = new Date().toISOString();
  await db.prepare('UPDATE devices SET cooldown_reset_at = ? WHERE id = ?').bind(now, id).run();
  const updated = await db
    .prepare('SELECT * FROM devices WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();

  await writeAuditLog(db, {
    action: 'cooldown_reset',
    actorType: 'admin',
    actorIdentifier: sessionAdmin.email,
    actorAdminId: sessionAdmin.adminId,
    snapshot: updated ?? { id, cooldownResetAt: now },
  });

  return c.json({ device: updated });
});

adminRouter.post('/devices/:id/block', requireAdminAuth, requirePermission('canManageDevices'), async (c) => {
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'Invalid device ID.' }, 400);
  }

  const device = await db
    .prepare('SELECT id, is_blocked, device_uuid FROM devices WHERE id = ?')
    .bind(id)
    .first<{ id: number; is_blocked: number; device_uuid: string }>();

  if (!device) {
    return c.json({ error: 'Device not found.' }, 404);
  }

  let body: { blocked?: boolean; reason?: string } = {};
  try {
    body = (await c.req.json()) as { blocked?: boolean; reason?: string };
  } catch {
    body = {};
  }

  const nextBlocked = body.blocked === false ? 0 : 1;
  const blockReason =
    nextBlocked === 1 && typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 200)
      : nextBlocked === 1
        ? 'Restricted by administrator'
        : null;

  await db
    .prepare('UPDATE devices SET is_blocked = ?, block_reason = ? WHERE id = ?')
    .bind(nextBlocked, blockReason, id)
    .run();

  const updated = await db
    .prepare('SELECT * FROM devices WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();

  await writeAuditLog(db, {
    action: nextBlocked === 1 ? 'device_blocked' : 'device_unblocked',
    actorType: 'admin',
    actorIdentifier: sessionAdmin.email,
    actorAdminId: sessionAdmin.adminId,
    snapshot: updated ?? { id, isBlocked: nextBlocked },
  });

  return c.json({ device: updated });
});

adminRouter.get('/audit-logs', requireAdminAuth, requirePermission('canViewAudit'), async (c) => {
  const db = c.get('db');
  const sessionAdmin = c.get('admin')!;
  const canOpenLinks =
    sessionAdmin.role === 'super_admin' || sessionAdmin.permissions.canOpenLinks;
  const page = Math.max(1, Number(c.req.query('page') || 1));
  const limit = Math.min(100, Math.max(10, Number(c.req.query('limit') || 30)));
  const offset = (page - 1) * limit;
  const search = (c.req.query('search') || '').trim();

  const where = search
    ? "WHERE action LIKE ? OR COALESCE(reference_code, '') LIKE ? OR actor_identifier LIKE ? OR snapshot LIKE ?"
    : '';
  const params = search ? [`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`] : [];

  const totalRow = await db
    .prepare(`SELECT COUNT(*) AS total FROM audit_logs ${where}`)
    .bind(...params)
    .first<{ total: number }>();

  const itemsRes = await db
    .prepare(
      `SELECT id, submission_id, reference_code, action, actor_type, actor_identifier, snapshot, created_at
       FROM audit_logs
       ${where}
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`
    )
    .bind(...params, limit, offset)
    .all<Record<string, unknown>>();

  const total = Number(totalRow?.total ?? 0);
  const items = canOpenLinks
    ? itemsRes.results
    : itemsRes.results.map((row) => ({
        ...row,
        snapshot: String(row.snapshot || '').replace(/https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]+/gi, 'https://chat.whatsapp.com/[RESTRICTED]'),
      }));

  return c.json({
    items,
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  });
});
