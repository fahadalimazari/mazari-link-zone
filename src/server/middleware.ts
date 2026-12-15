import type { Context, Next } from 'hono';
import { checkRateLimit } from './db.ts';
import {
  ADMIN_COOKIE_NAME,
  extractClientIp,
  hashIpAddress,
  parseRawCookies,
  verifyAdminToken,
} from './security.ts';
import {
  resolveAdminPermissions,
  type AdminPermissions,
  type AdminRole,
  type D1DatabaseLike,
  type RuntimeConfig,
  type WorkerEnv,
} from './types.ts';

export interface AdminSessionUser {
  adminId: number;
  email: string;
  displayName: string;
  role: AdminRole;
  permissions: AdminPermissions;
  tokenVersion: number;
}

export type AppHonoEnv = {
  Bindings: WorkerEnv;
  Variables: {
    config: RuntimeConfig;
    db: D1DatabaseLike;
    admin?: AdminSessionUser;
  };
};

export function getRequestSelfOrigin(req: Request): string {
  const url = new URL(req.url);
  const forwardedHost = req.headers.get('x-forwarded-host') || req.headers.get('host');
  const forwardedProto = req.headers.get('x-forwarded-proto');
  const proto = forwardedProto ? forwardedProto.split(',')[0].trim() : url.protocol.replace(':', '');
  const host = forwardedHost ? forwardedHost.split(',')[0].trim() : url.host;
  return `${proto}://${host}`;
}

export function isAllowedOrigin(origin: string, req: Request, cfg: RuntimeConfig): boolean {
  const normalized = origin.trim().replace(/\/+$/, '');
  if (!normalized) return false;
  if (normalized === getRequestSelfOrigin(req)) return true;
  if (cfg.allowedOrigins.includes(normalized)) return true;
  // Allow localhost / 127.0.0.1 origins only during non-production development
  if (cfg.nodeEnv !== 'production') {
    try {
      const parsed = new URL(normalized);
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export async function enforceOriginAndCsrf(c: Context<AppHonoEnv>, next: Next) {
  const method = c.req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    await next();
    return;
  }

  const cfg = c.get('config');
  const originHeader = c.req.header('origin');
  const refererHeader = c.req.header('referer');

  let candidateOrigin = originHeader ? originHeader.trim() : '';
  if (!candidateOrigin && refererHeader) {
    try {
      candidateOrigin = new URL(refererHeader).origin;
    } catch {
      candidateOrigin = '';
    }
  }

  if (candidateOrigin) {
    if (!isAllowedOrigin(candidateOrigin, c.req.raw, cfg)) {
      return c.json({ error: 'Origin not permitted.' }, 403);
    }
  } else if (cfg.nodeEnv === 'production' && c.req.path.startsWith('/api/admin')) {
    return c.json({ error: 'Missing required Origin header.' }, 403);
  }

  // Require custom X-Requested-With header on cookie-authenticated admin mutations
  if (
    c.req.path.startsWith('/api/admin') &&
    c.req.path !== '/api/admin/login' &&
    c.req.path !== '/api/admin/logout'
  ) {
    const xrw = c.req.header('x-requested-with');
    if (xrw !== 'XMLHttpRequest') {
      return c.json({ error: 'Invalid request header.' }, 403);
    }
  }

  await next();
}

export async function requireAdminAuth(c: Context<AppHonoEnv>, next: Next) {
  const cfg = c.get('config');
  const db = c.get('db');
  const authHeader = c.req.header('authorization');
  const bearerToken =
    authHeader && authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
  const cookies = parseRawCookies(c.req.header('cookie'));
  const token = bearerToken || cookies[ADMIN_COOKIE_NAME];

  if (!token) {
    return c.json({ error: 'Authentication required.' }, 401);
  }

  const payload = await verifyAdminToken(token, cfg.jwtSecret);
  if (!payload) {
    return c.json({ error: 'Invalid or expired admin session.' }, 401);
  }

  const adminRow = await db
    .prepare(
      'SELECT id, email, display_name, role, permissions, is_active, token_version FROM admins WHERE id = ?'
    )
    .bind(payload.adminId)
    .first<{
      id: number;
      email: string;
      display_name: string;
      role: string | null;
      permissions: string | null;
      is_active: number | null;
      token_version: number;
    }>();

  if (!adminRow || Number(adminRow.token_version ?? 1) !== payload.tokenVersion) {
    return c.json({ error: 'Session is no longer valid. Please sign in again.' }, 401);
  }

  if (Number(adminRow.is_active ?? 1) !== 1) {
    return c.json({ error: 'This admin account has been deactivated by the Super Admin.' }, 403);
  }

  const resolved = resolveAdminPermissions(adminRow.role, adminRow.permissions);

  c.set('admin', {
    adminId: adminRow.id,
    email: adminRow.email,
    displayName: adminRow.display_name,
    role: resolved.role,
    permissions: resolved.permissions,
    tokenVersion: Number(adminRow.token_version ?? 1),
  });

  await next();
}

export async function requireSuperAdmin(c: Context<AppHonoEnv>, next: Next) {
  const admin = c.get('admin');
  if (!admin || admin.role !== 'super_admin') {
    return c.json({ error: 'Super Admin access is required for this action.' }, 403);
  }
  await next();
}

export function requirePermission(permission: keyof AdminPermissions) {
  return async (c: Context<AppHonoEnv>, next: Next) => {
    const admin = c.get('admin');
    if (!admin) {
      return c.json({ error: 'Authentication required.' }, 401);
    }
    if (admin.role === 'super_admin' || admin.permissions[permission]) {
      await next();
      return;
    }
    return c.json({ error: 'Permission denied by Super Admin policy.' }, 403);
  };
}

export function d1RateLimiter(params: {
  prefix: string;
  maxRequests: number;
  windowMs: number;
  errorMessage: string;
}) {
  return async (c: Context<AppHonoEnv>, next: Next) => {
    const cfg = c.get('config');
    const db = c.get('db');
    const clientIp = extractClientIp(c.req.raw);
    const ipHash = await hashIpAddress(clientIp, cfg.ipHashSalt);
    const result = await checkRateLimit(
      db,
      `${params.prefix}:${ipHash}`,
      params.maxRequests,
      params.windowMs
    );

    c.header('X-RateLimit-Limit', String(params.maxRequests));
    c.header('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      c.header('Retry-After', String(result.resetInSeconds));
      return c.json({ error: params.errorMessage }, 429);
    }

    await next();
  };
}
