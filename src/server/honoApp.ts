import { Hono } from 'hono';
import { getRuntimeConfig } from './config.ts';
import {
  type AppHonoEnv,
  enforceOriginAndCsrf,
  isAllowedOrigin,
} from './middleware.ts';
import { adminRouter } from './routes/admin.ts';
import { botRouter } from './routes/bot.ts';
import { publicRouter } from './routes/public.ts';

export const honoApp = new Hono<AppHonoEnv>();

// Initialize per-request runtime config and D1 binding
honoApp.use('*', async (c, next) => {
  try {
    const cfg = getRuntimeConfig(c.env);
    c.set('config', cfg);
    c.set('db', c.env.DB);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Server configuration error.';
    return c.json({ error: message }, 500);
  }
  await next();
});

// Strict Origin-allowlist CORS with Credentials support (no wildcards)
honoApp.use('/api/*', async (c, next) => {
  const cfg = c.get('config');
  const origin = c.req.header('origin');

  if (origin && isAllowedOrigin(origin, c.req.raw, cfg)) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Credentials', 'true');
    c.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With, Authorization');
    c.header('Access-Control-Max-Age', '86400');
  }
  c.header('Vary', 'Origin');

  if (c.req.method === 'OPTIONS') {
    if (origin && !isAllowedOrigin(origin, c.req.raw, cfg)) {
      return c.json({ error: 'CORS origin not allowed.' }, 403);
    }
    return c.body(null, 204);
  }

  await next();
});

// Baseline API security headers
honoApp.use('/api/*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Cache-Control', 'no-store');
});

// Enforce Origin & CSRF validation on all state-changing API routes
honoApp.use('/api/*', enforceOriginAndCsrf);

honoApp.route('/api', publicRouter);
honoApp.route('/api/admin', adminRouter);
honoApp.route('/api/bot', botRouter);

honoApp.notFound((c) => {
  return c.json({ error: 'API endpoint not found.' }, 404);
});

honoApp.onError((err, c) => {
  console.error('Unhandled API error:', err);
  return c.json({ error: 'Internal server error.' }, 500);
});
