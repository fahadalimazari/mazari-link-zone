import type { ExecutionContext } from 'hono';
import { honoApp } from './server/honoApp.ts';
import type { WorkerEnv } from './server/types.ts';

export default {
  fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Response | Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/') {
      return new Response(
        JSON.stringify({
          ok: true,
          service: 'Mazari Link Zone Backend API',
          runtime: 'cloudflare-workers-hono-d1',
          health: '/api/health',
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        }
      );
    }
    return honoApp.fetch(request, env, ctx);
  },
};
