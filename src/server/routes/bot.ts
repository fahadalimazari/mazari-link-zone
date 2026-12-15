import { Hono } from 'hono';
import { type AppHonoEnv, d1RateLimiter } from '../middleware.ts';
import { botQueueLinkSchema } from '../validation.ts';

interface BotQueueRow {
  id: number;
  url: string;
  source_chat_id: string | null;
  source_message_id: string | null;
  status: 'pending' | 'sent';
  received_at: string;
  sent_at: string | null;
}

function tokensMatch(expected: string, provided: string): boolean {
  const expectedBytes = new TextEncoder().encode(expected);
  const providedBytes = new TextEncoder().encode(provided);
  let mismatch = expectedBytes.length ^ providedBytes.length;
  const maxLength = Math.max(expectedBytes.length, providedBytes.length);

  for (let i = 0; i < maxLength; i += 1) {
    mismatch |= (expectedBytes[i] ?? 0) ^ (providedBytes[i] ?? 0);
  }

  return mismatch === 0;
}

export const botRouter = new Hono<AppHonoEnv>();

botRouter.use('*', async (c, next) => {
  const expectedToken = c.env.BOT_API_TOKEN?.trim();
  if (!expectedToken) {
    return c.json({ error: 'Bot API is not configured.' }, 503);
  }

  const authorization = c.req.header('authorization') || '';
  const providedToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || '';
  if (!providedToken || !tokensMatch(expectedToken, providedToken)) {
    return c.json({ error: 'Invalid bot API token.' }, 401);
  }

  await next();
});

const botLinkRateLimiter = d1RateLimiter({
  prefix: 'bot-link-queue',
  maxRequests: 120,
  windowMs: 60 * 1000,
  errorMessage: 'Too many bot link submissions. Please retry shortly.',
});

botRouter.post('/links', botLinkRateLimiter, async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = botQueueLinkSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Provide a URL and valid source identifiers.' }, 400);
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(parsed.data.url);
  } catch {
    return c.json({ error: 'The submitted URL is invalid.' }, 400);
  }

  if (
    (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') ||
    parsedUrl.username ||
    parsedUrl.password
  ) {
    return c.json({ error: 'Only HTTP and HTTPS links are accepted.' }, 400);
  }

  const { sourceChatId, sourceMessageId } = parsed.data;
  const db = c.get('db');
  const insertResult = await db
    .prepare(
      `INSERT OR IGNORE INTO bot_link_queue (url, source_chat_id, source_message_id)
       VALUES (?, ?, ?)`
    )
    .bind(parsedUrl.href, sourceChatId ?? null, sourceMessageId ?? null)
    .run();

  if (insertResult.meta.changes === 0 && sourceChatId && sourceMessageId) {
    const existing = await db
      .prepare(
        'SELECT id, status FROM bot_link_queue WHERE source_chat_id = ? AND source_message_id = ?'
      )
      .bind(sourceChatId, sourceMessageId)
      .first<{ id: number; status: BotQueueRow['status'] }>();

    if (existing) {
      return c.json(
        { ok: true, id: existing.id, status: existing.status, duplicate: true },
        200
      );
    }
  }

  if (insertResult.meta.changes === 0) {
    return c.json({ error: 'The link could not be added to the queue.' }, 500);
  }

  return c.json(
    {
      ok: true,
      id: Number(insertResult.meta.last_row_id),
      status: 'pending',
      duplicate: false,
    },
    202
  );
});

botRouter.get('/links/pending', async (c) => {
  const rawLimit = c.req.query('limit') ?? '20';
  const limit = Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    return c.json({ error: 'Limit must be an integer from 1 to 50.' }, 400);
  }

  const result = await c
    .get('db')
    .prepare(
      `SELECT id, url, source_chat_id, source_message_id, status, received_at, sent_at
       FROM bot_link_queue
       WHERE status = 'pending'
       ORDER BY id ASC
       LIMIT ?`
    )
    .bind(limit)
    .all<BotQueueRow>();

  return c.json({
    links: result.results.map((row) => ({
      id: row.id,
      url: row.url,
      sourceChatId: row.source_chat_id,
      sourceMessageId: row.source_message_id,
      receivedAt: row.received_at,
    })),
  });
});

botRouter.post('/links/:id/sent', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id < 1) {
    return c.json({ error: 'Invalid link ID.' }, 400);
  }

  const db = c.get('db');
  const existing = await db
    .prepare('SELECT status FROM bot_link_queue WHERE id = ?')
    .bind(id)
    .first<{ status: BotQueueRow['status'] }>();

  if (!existing) {
    return c.json({ error: 'Queued link not found.' }, 404);
  }
  if (existing.status === 'sent') {
    return c.json({ ok: true, alreadySent: true });
  }

  await db
    .prepare(
      `UPDATE bot_link_queue
       SET status = 'sent', sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status = 'pending'`
    )
    .bind(id)
    .run();

  return c.json({ ok: true, id, status: 'sent' });
});
