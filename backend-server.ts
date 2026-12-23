import 'dotenv/config';
import http from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { honoApp } from './src/server/honoApp.ts';
import { createLocalD1Database } from './src/server/localD1Adapter.ts';
import type { WorkerEnv } from './src/server/types.ts';

function buildBackendEnv(db: ReturnType<typeof createLocalD1Database>): WorkerEnv {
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

function startBackendServer() {
  const port = Number(process.env.BACKEND_PORT || process.env.PORT || 4000);
  const localDb = createLocalD1Database();
  const workerEnv = buildBackendEnv(localDb);

  const apiListener = getRequestListener((request: Request) => honoApp.fetch(request, workerEnv));

  const server = http.createServer((req, res) => {
    const reqUrl = req.url || '/';
    if (reqUrl === '/' || reqUrl === '') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          ok: true,
          service: 'Mazari Link Zone Backend API',
          status: 'running',
          endpoints: {
            health: '/api/health',
            publicStatus: '/api/submissions/status',
            publicSubmit: '/api/submissions',
            adminLogin: '/api/admin/login',
          },
        })
      );
      return;
    }

    void apiListener(req, res);
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`Mazari Link Zone standalone backend API listening on http://0.0.0.0:${port}`);
  });
}

startBackendServer();
