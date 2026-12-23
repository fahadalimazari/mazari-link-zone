import 'dotenv/config';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { honoApp } from './src/server/honoApp.ts';
import { createLocalD1Database } from './src/server/localD1Adapter.ts';
import type { WorkerEnv } from './src/server/types.ts';

function buildLocalEnv(db: ReturnType<typeof createLocalD1Database>): WorkerEnv {
  return {
    DB: db,
    NODE_ENV: process.env.NODE_ENV || 'development',
    JWT_SECRET: process.env.JWT_SECRET,
    COOKIE_SIGNING_SECRET: process.env.COOKIE_SIGNING_SECRET,
    IP_HASH_SALT: process.env.IP_HASH_SALT,
    ADMIN_EMAIL: process.env.ADMIN_EMAIL,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
    TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY,
    TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY,
    VITE_TURNSTILE_SITE_KEY: process.env.VITE_TURNSTILE_SITE_KEY,
    BOT_WEBHOOK_URL: process.env.BOT_WEBHOOK_URL,
    BOT_WEBHOOK_SECRET: process.env.BOT_WEBHOOK_SECRET,
  };
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const nodeEnv = process.env.NODE_ENV || 'development';
  const localDb = createLocalD1Database();
  const workerEnv = buildLocalEnv(localDb);

  const apiListener = getRequestListener((request: Request) => honoApp.fetch(request, workerEnv));

  let viteMiddleware: ((req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void) | null =
    null;

  if (nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    viteMiddleware = vite.middlewares;
  }

  const distDir = path.resolve(process.cwd(), 'dist');

  const server = http.createServer((req, res) => {
    const reqUrl = req.url || '/';
    if (reqUrl === '/api' || reqUrl.startsWith('/api/')) {
      void apiListener(req, res);
      return;
    }

    if (viteMiddleware) {
      viteMiddleware(req, res, () => {
        res.statusCode = 404;
        res.end('Not Found');
      });
      return;
    }

    if (fs.existsSync(distDir)) {
      const cleanPath = reqUrl.split('?')[0];
      const requested = path.normalize(path.join(distDir, cleanPath === '/' ? 'index.html' : cleanPath));
      if (requested.startsWith(distDir) && fs.existsSync(requested) && fs.statSync(requested).isFile()) {
        const ext = path.extname(requested).toLowerCase();
        res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
        fs.createReadStream(requested).pipe(res);
        return;
      }

      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        fs.createReadStream(indexPath).pipe(res);
        return;
      }
    }

    res.statusCode = 404;
    res.end('Not Found');
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`Mazari Link Zone local server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
