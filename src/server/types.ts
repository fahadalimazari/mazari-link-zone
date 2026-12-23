export interface D1ResultMeta {
  changes?: number;
  last_row_id?: number;
  [key: string]: unknown;
}

export interface D1ResultLike<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: D1ResultMeta;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
  all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1ResultLike<T>[]>;
}

export interface WorkerEnv {
  DB: D1DatabaseLike;
  NODE_ENV?: string;
  JWT_SECRET?: string;
  COOKIE_SIGNING_SECRET?: string;
  IP_HASH_SALT?: string;
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
  BOT_API_TOKEN?: string;
  BOT_WEBHOOK_URL?: string;
  BOT_WEBHOOK_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  TURNSTILE_SECRET_KEY?: string;
  VITE_TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
}

export interface RuntimeConfig {
  nodeEnv: string;
  jwtSecret: string;
  cookieSecret: string;
  ipHashSalt: string;
  initialAdminEmail: string;
  initialAdminPassword: string;
  allowedOrigins: string[];
  turnstileSecretKey: string;
  turnstileSiteKey: string;
  botWebhookUrl: string;
  botWebhookSecret: string;
  cooldownHours: number;
  maxSubmissionsPerIp24h: number;
}

export type AdminRole = 'super_admin' | 'admin';

export interface AdminPermissions {
  canOpenLinks: boolean;
  canReview: boolean;
  canUpload: boolean;
  canDelete: boolean;
  canManageDevices: boolean;
  canExport: boolean;
  canViewAudit: boolean;
}

export const FULL_ADMIN_PERMISSIONS: AdminPermissions = {
  canOpenLinks: true,
  canReview: true,
  canUpload: true,
  canDelete: true,
  canManageDevices: true,
  canExport: true,
  canViewAudit: true,
};

export const DEFAULT_SUB_ADMIN_PERMISSIONS: AdminPermissions = {
  canOpenLinks: false,
  canReview: true,
  canUpload: false,
  canDelete: false,
  canManageDevices: false,
  canExport: false,
  canViewAudit: false,
};

export function resolveAdminPermissions(
  role: string | null | undefined,
  rawPermissions: string | null | undefined
): { role: AdminRole; permissions: AdminPermissions } {
  const resolvedRole: AdminRole = role === 'super_admin' ? 'super_admin' : 'admin';
  if (resolvedRole === 'super_admin') {
    return { role: 'super_admin', permissions: { ...FULL_ADMIN_PERMISSIONS } };
  }
  let parsed: Partial<AdminPermissions> = {};
  if (rawPermissions) {
    try {
      const obj = JSON.parse(rawPermissions) as unknown;
      if (obj && typeof obj === 'object') {
        parsed = obj as Partial<AdminPermissions>;
      }
    } catch {
      parsed = {};
    }
  }
  return {
    role: 'admin',
    permissions: {
      canOpenLinks: Boolean(parsed.canOpenLinks),
      canReview: Boolean(parsed.canReview),
      canUpload: Boolean(parsed.canUpload),
      canDelete: Boolean(parsed.canDelete),
      canManageDevices: Boolean(parsed.canManageDevices),
      canExport: Boolean(parsed.canExport),
      canViewAudit: Boolean(parsed.canViewAudit),
    },
  };
}
