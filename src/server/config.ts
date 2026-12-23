import type { RuntimeConfig, WorkerEnv } from './types.ts';

function generateEphemeralHex(bytes = 32): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Ephemeral dev-only fallback secrets (kept strictly in memory, never written to disk)
let devFallbackSecrets:
  | {
      jwtSecret: string;
      cookieSecret: string;
      ipHashSalt: string;
    }
  | undefined;

function getDevFallbackSecrets() {
  if (!devFallbackSecrets) {
    devFallbackSecrets = {
      jwtSecret: generateEphemeralHex(32),
      cookieSecret: generateEphemeralHex(32),
      ipHashSalt: generateEphemeralHex(32),
    };
  }
  return devFallbackSecrets;
}

export function parseAllowedOrigins(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter((item) => item.length > 0 && item !== '*');
}

export function getRuntimeConfig(env: Partial<WorkerEnv>): RuntimeConfig {
  const nodeEnv = (env.NODE_ENV || 'development').trim();
  const isProd = nodeEnv === 'production';

  const jwtSecret = (env.JWT_SECRET || '').trim();
  const cookieSecret = (env.COOKIE_SIGNING_SECRET || '').trim();
  const ipHashSalt = (env.IP_HASH_SALT || '').trim();

  if (isProd && (!jwtSecret || !cookieSecret || !ipHashSalt)) {
    throw new Error(
      'Missing required Worker secrets: JWT_SECRET, COOKIE_SIGNING_SECRET, and IP_HASH_SALT must be configured.'
    );
  }

  return {
    nodeEnv,
    jwtSecret: jwtSecret || getDevFallbackSecrets().jwtSecret,
    cookieSecret: cookieSecret || getDevFallbackSecrets().cookieSecret,
    ipHashSalt: ipHashSalt || getDevFallbackSecrets().ipHashSalt,
    initialAdminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
    initialAdminPassword: env.ADMIN_PASSWORD || '',
    allowedOrigins: parseAllowedOrigins(env.ALLOWED_ORIGINS),
    turnstileSecretKey: (env.TURNSTILE_SECRET_KEY || '').trim(),
    turnstileSiteKey: (env.TURNSTILE_SITE_KEY || env.VITE_TURNSTILE_SITE_KEY || '').trim(),
    botWebhookUrl: (env.BOT_WEBHOOK_URL || '').trim(),
    botWebhookSecret: (env.BOT_WEBHOOK_SECRET || '').trim(),
    cooldownHours: 24,
    maxSubmissionsPerIp24h: 3,
  };
}
