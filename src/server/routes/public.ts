import { Hono, type MiddlewareHandler } from 'hono';
import { AUTO_STOP_MESSAGE, getAutoStopStatus } from '../autoStop.ts';
import { isSpamName, sendBotWebhook } from '../botWebhook.ts';
import { writeAuditLog } from '../db.ts';
import { type AppHonoEnv, d1RateLimiter } from '../middleware.ts';
import {
  DEVICE_COOKIE_NAME,
  extractClientIp,
  hashIpAddress,
  parseRawCookies,
  randomHex,
  serializeHttpOnlyCookie,
  signDeviceUuid,
  verifySignedDeviceUuid,
} from '../security.ts';
import type { D1DatabaseLike } from '../types.ts';
import {
  ALLOWED_CATEGORIES,
  computeSpamScore,
  parseAndCanonicalizeWhatsAppUrl,
  submitLinkSchema,
  verifyTurnstileToken,
} from '../validation.ts';

interface DeviceRow {
  id: number;
  device_uuid: string;
  last_ip_hash: string;
  fingerprint_hash: string | null;
  is_blocked: number;
  block_reason: string | null;
  last_submitted_at: string | null;
  cooldown_reset_at: string | null;
  total_submissions: number;
}

interface SubmissionSummaryRow {
  reference_code: string;
  canonical_url: string;
  group_name: string | null;
  category: string | null;
  status: string;
  rejection_reason: string | null;
  submitted_at: string;
  reviewed_at: string | null;
}

function computeDeviceCooldown(device: DeviceRow, cooldownHours: number) {
  const cooldownMs = cooldownHours * 60 * 60 * 1000;
  if (!device.last_submitted_at) {
    return { inCooldown: false, unlocksAt: null as string | null, remainingSeconds: 0 };
  }
  const lastSubmittedMs = Date.parse(device.last_submitted_at);
  const resetMs = device.cooldown_reset_at ? Date.parse(device.cooldown_reset_at) : 0;
  if (resetMs >= lastSubmittedMs) {
    return { inCooldown: false, unlocksAt: null, remainingSeconds: 0 };
  }
  const unlocksMs = lastSubmittedMs + cooldownMs;
  const remainingMs = unlocksMs - Date.now();
  if (remainingMs <= 0) {
    return { inCooldown: false, unlocksAt: null, remainingSeconds: 0 };
  }
  return {
    inCooldown: true,
    unlocksAt: new Date(unlocksMs).toISOString(),
    remainingSeconds: Math.ceil(remainingMs / 1000),
  };
}

async function getOrBindDevice(params: {
  db: D1DatabaseLike;
  cookieSecret: string;
  signedCookie: unknown;
  ipHash: string;
  fingerprintHash?: string;
}): Promise<{ device: DeviceRow; newlyIssuedCookie: boolean }> {
  const { db, cookieSecret, signedCookie, ipHash, fingerprintHash } = params;
  const verifiedUuid = await verifySignedDeviceUuid(signedCookie, cookieSecret);

  if (verifiedUuid) {
    const existing = await db
      .prepare('SELECT * FROM devices WHERE device_uuid = ?')
      .bind(verifiedUuid)
      .first<DeviceRow>();
    if (existing) {
      await db
        .prepare(
          `UPDATE devices
           SET last_ip_hash = ?,
               fingerprint_hash = COALESCE(NULLIF(?, ''), fingerprint_hash),
               last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`
        )
        .bind(ipHash, fingerprintHash || '', existing.id)
        .run();

      const refreshed = await db
        .prepare('SELECT * FROM devices WHERE id = ?')
        .bind(existing.id)
        .first<DeviceRow>();
      return { device: refreshed ?? existing, newlyIssuedCookie: false };
    }
  }

  // Secondary check: if cookie was cleared/absent, match recent device with same IP hash + browser fingerprint
  if (fingerprintHash && fingerprintHash.length >= 16) {
    const recentMatch = await db
      .prepare(
        `SELECT * FROM devices
         WHERE last_ip_hash = ?
           AND fingerprint_hash = ?
           AND last_submitted_at IS NOT NULL
         ORDER BY last_submitted_at DESC
         LIMIT 1`
      )
      .bind(ipHash, fingerprintHash)
      .first<DeviceRow>();

    if (recentMatch) {
      await db
        .prepare(`UPDATE devices SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
        .bind(recentMatch.id)
        .run();
      return { device: recentMatch, newlyIssuedCookie: true };
    }
  }

  const newUuid = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO devices (device_uuid, last_ip_hash, fingerprint_hash)
       VALUES (?, ?, ?)`
    )
    .bind(newUuid, ipHash, fingerprintHash || null)
    .run();

  const created = await db
    .prepare('SELECT * FROM devices WHERE device_uuid = ?')
    .bind(newUuid)
    .first<DeviceRow>();

  if (!created) {
    throw new Error('Failed to create device record.');
  }
  return { device: created, newlyIssuedCookie: true };
}

function generateReferenceCode(): string {
  const now = new Date();
  const datePart = now.toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = randomHex(3).toUpperCase();
  return `MLZ-${datePart}-${randPart}`;
}

export const publicRouter = new Hono<AppHonoEnv>();

publicRouter.get('/health', (c) => {
  return c.json({ ok: true, service: 'mazari-link-zone', runtime: 'workers-hono-d1' });
});

// Public stats for the homepage: only two real numbers from D1.
// "Today" is the current UTC date; deleted submissions are not counted.
publicRouter.get('/stats', async (c) => {
  const db = c.get('db');
  const row = await db
    .prepare(
      `SELECT
         SUM(CASE WHEN date(submitted_at) = date('now') THEN 1 ELSE 0 END) AS submitted_today,
         COUNT(*) AS total_submitted
       FROM submissions
       WHERE deleted_at IS NULL`
    )
    .first<{ submitted_today: number | null; total_submitted: number }>();

  return c.json({
    submittedToday: Number(row?.submitted_today ?? 0),
    totalSubmitted: Number(row?.total_submitted ?? 0),
  });
});

publicRouter.get('/challenge', async (c) => {
  const cfg = c.get('config');
  if (cfg.turnstileSiteKey && cfg.turnstileSecretKey) {
    return c.json({
      mode: 'turnstile',
      siteKey: cfg.turnstileSiteKey,
    });
  }

  return c.json({
    mode: 'none',
  });
});

publicRouter.get('/submissions/status', async (c) => {
  const cfg = c.get('config');
  const db = c.get('db');
  const clientIp = extractClientIp(c.req.raw);
  const ipHash = await hashIpAddress(clientIp, cfg.ipHashSalt);
  const fp = (c.req.query('fp') || '').slice(0, 128);
  const cookies = parseRawCookies(c.req.header('cookie'));

  const { device } = await getOrBindDevice({
    db,
    cookieSecret: cfg.cookieSecret,
    signedCookie: cookies[DEVICE_COOKIE_NAME],
    ipHash,
    fingerprintHash: fp,
  });

  const signedDeviceToken = await signDeviceUuid(device.device_uuid, cfg.cookieSecret);
  c.header(
    'Set-Cookie',
    serializeHttpOnlyCookie(c.req.raw, DEVICE_COOKIE_NAME, signedDeviceToken, 365 * 24 * 60 * 60)
  );

  const cooldown = computeDeviceCooldown(device, cfg.cooldownHours);
  const autoStop = getAutoStopStatus();
  const recentHistoryRes = await db
    .prepare(
      `SELECT reference_code, canonical_url, group_name, category, status, rejection_reason, submitted_at, reviewed_at
       FROM submissions
       WHERE device_id = ? AND deleted_at IS NULL
       ORDER BY submitted_at DESC
       LIMIT 5`
    )
    .bind(device.id)
    .all<SubmissionSummaryRow>();

  return c.json({
    canSubmit: !device.is_blocked && !cooldown.inCooldown && !autoStop.paused,
    submissionsPaused: autoStop.paused,
    pauseResumesAt: autoStop.resumesAt,
    pauseRemainingSeconds: autoStop.remainingSeconds,
    isBlocked: Boolean(device.is_blocked),
    blockReason: device.block_reason,
    inCooldown: cooldown.inCooldown,
    unlocksAt: cooldown.unlocksAt,
    remainingSeconds: cooldown.remainingSeconds,
    serverTime: new Date().toISOString(),
    deviceReference: device.device_uuid.slice(0, 8).toUpperCase(),
    categories: ALLOWED_CATEGORIES,
    recentSubmissions: recentHistoryRes.results,
  });
});

const submitBurstLimiter = d1RateLimiter({
  prefix: 'submit',
  maxRequests: 15,
  windowMs: 15 * 60 * 1000,
  errorMessage:
    'Too many submission attempts from this connection. Please wait a few minutes and try again.',
});

// Anti-spam auto-stop: 3 random 30-minute pauses per day (Pakistan time).
// Runs before the burst limiter so paused attempts never count against a
// visitor, and before any device/cooldown claim so nobody loses their
// 24-hour slot to a paused attempt. Admin routes are not affected.
const autoStopGuard: MiddlewareHandler<AppHonoEnv> = async (c, next) => {
  const autoStop = getAutoStopStatus();
  if (autoStop.paused) {
    return c.json(
      {
        error: AUTO_STOP_MESSAGE,
        submissionsPaused: true,
        pauseResumesAt: autoStop.resumesAt,
        pauseRemainingSeconds: autoStop.remainingSeconds,
      },
      503
    );
  }
  await next();
};

publicRouter.post('/submissions', autoStopGuard, submitBurstLimiter, async (c) => {
  const cfg = c.get('config');
  const db = c.get('db');

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = submitLinkSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Please check your submission fields and ensure the WhatsApp link is valid.' },
      400
    );
  }

  const payload = parsed.data;

  // 1. Invisible honeypot check
  if (payload.honeypot && payload.honeypot.trim().length > 0) {
    return c.json({ error: 'Automated submission rejected.' }, 400);
  }

  const clientIp = extractClientIp(c.req.raw);
  const ipHash = await hashIpAddress(clientIp, cfg.ipHashSalt);

  // 2. Server-side bot protection (Cloudflare Turnstile when configured; honeypot + rate limits always active)
  if (cfg.turnstileSecretKey && cfg.turnstileSiteKey) {
    const turnstileOk = await verifyTurnstileToken(
      payload.turnstileToken,
      clientIp,
      cfg.turnstileSecretKey
    );
    if (!turnstileOk) {
      return c.json(
        { error: 'Bot verification failed. Please complete the verification check.' },
        400
      );
    }
  }

  // 3. Authoritative WhatsApp link validation & canonicalization
  const urlCheck = parseAndCanonicalizeWhatsAppUrl(payload.url);
  if (!urlCheck.valid || !urlCheck.inviteCode || !urlCheck.canonicalUrl) {
    return c.json(
      { error: urlCheck.error || 'Invalid WhatsApp group invitation link.' },
      400
    );
  }

  const cleanCategory =
    payload.category &&
    ALLOWED_CATEGORIES.includes(payload.category as (typeof ALLOWED_CATEGORIES)[number])
      ? payload.category
      : null;

  const cookies = parseRawCookies(c.req.header('cookie'));
  const { device } = await getOrBindDevice({
    db,
    cookieSecret: cfg.cookieSecret,
    signedCookie: cookies[DEVICE_COOKIE_NAME],
    ipHash,
    fingerprintHash: payload.fingerprintHash,
  });

  const signedDeviceToken = await signDeviceUuid(device.device_uuid, cfg.cookieSecret);
  c.header(
    'Set-Cookie',
    serializeHttpOnlyCookie(c.req.raw, DEVICE_COOKIE_NAME, signedDeviceToken, 365 * 24 * 60 * 60)
  );

  const userAgent = (c.req.header('user-agent') || '').slice(0, 300) || null;

  // Pre-checks before atomic claim
  if (device.is_blocked) {
    return c.json(
      { error: device.block_reason || 'This device has been restricted from submitting links.' },
      403
    );
  }

  const preCooldown = computeDeviceCooldown(device, cfg.cooldownHours);
  if (preCooldown.inCooldown) {
    return c.json(
      {
        error: 'You have already submitted a link within the last 24 hours.',
        inCooldown: true,
        unlocksAt: preCooldown.unlocksAt,
        remainingSeconds: preCooldown.remainingSeconds,
      },
      429
    );
  }

  const ip24hCountRow = await db
    .prepare(
      `SELECT COUNT(*) AS total
       FROM submissions
       WHERE submitted_ip_hash = ?
         AND submitted_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-24 hours')`
    )
    .bind(ipHash)
    .first<{ total: number }>();

  const ip24hCount = Number(ip24hCountRow?.total ?? 0);
  if (ip24hCount >= cfg.maxSubmissionsPerIp24h) {
    return c.json(
      {
        error:
          'Submission limit reached for this network in the last 24 hours. Please try again later.',
      },
      429
    );
  }

  let fpDuplicate24h = false;
  if (payload.fingerprintHash && payload.fingerprintHash.length >= 16) {
    const fpRow = await db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM devices
         WHERE last_ip_hash = ?
           AND fingerprint_hash = ?
           AND id != ?
           AND last_submitted_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-24 hours')`
      )
      .bind(ipHash, payload.fingerprintHash, device.id)
      .first<{ total: number }>();

    if (Number(fpRow?.total ?? 0) > 0) {
      fpDuplicate24h = true;
      return c.json(
        { error: 'A submission from this device was already recorded within the last 24 hours.' },
        429
      );
    }
  }

  const existingInvite = await db
    .prepare(
      `SELECT id FROM submissions
       WHERE invite_code = ? AND deleted_at IS NULL
       LIMIT 1`
    )
    .bind(urlCheck.inviteCode)
    .first<{ id: number }>();

  if (existingInvite) {
    return c.json(
      { error: 'This WhatsApp group invitation link has already been submitted.' },
      409
    );
  }

  // Atomic conditional claim on `devices` prevents parallel double-submit races in D1
  const submittedAt = new Date().toISOString();
  const cutoff24hIso = new Date(Date.now() - cfg.cooldownHours * 60 * 60 * 1000).toISOString();

  const claimResult = await db
    .prepare(
      `UPDATE devices
       SET last_submitted_at = ?,
           last_ip_hash = ?,
           fingerprint_hash = COALESCE(NULLIF(?, ''), fingerprint_hash),
           total_submissions = total_submissions + 1,
           last_seen_at = ?
       WHERE id = ?
         AND is_blocked = 0
         AND (
           last_submitted_at IS NULL
           OR (cooldown_reset_at IS NOT NULL AND cooldown_reset_at >= last_submitted_at)
           OR last_submitted_at <= ?
         )`
    )
    .bind(submittedAt, ipHash, payload.fingerprintHash || '', submittedAt, device.id, cutoff24hIso)
    .run();

  if (Number(claimResult.meta?.changes ?? 0) === 0) {
    const latestDevice = await db
      .prepare('SELECT * FROM devices WHERE id = ?')
      .bind(device.id)
      .first<DeviceRow>();
    if (latestDevice?.is_blocked) {
      return c.json(
        {
          error:
            latestDevice.block_reason || 'This device has been restricted from submitting links.',
        },
        403
      );
    }
    const latestCooldown = latestDevice
      ? computeDeviceCooldown(latestDevice, cfg.cooldownHours)
      : { inCooldown: true, unlocksAt: null, remainingSeconds: cfg.cooldownHours * 3600 };
    return c.json(
      {
        error: 'You have already submitted a link within the last 24 hours.',
        inCooldown: true,
        unlocksAt: latestCooldown.unlocksAt,
        remainingSeconds: latestCooldown.remainingSeconds,
      },
      429
    );
  }

  const referenceCode = generateReferenceCode();
  const spamScore = computeSpamScore({
    groupName: payload.groupName,
    rawUrl: payload.url,
    recentIpCount24h: ip24hCount,
    fingerprintDuplicateWithin24h: fpDuplicate24h,
  });

  try {
    const insertResult = await db
      .prepare(
        `INSERT INTO submissions (
          reference_code, device_id, device_uuid_snapshot, raw_url, canonical_url,
          invite_code, group_name, category, status, spam_score,
          submitted_ip_hash, user_agent, submitted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`
      )
      .bind(
        referenceCode,
        device.id,
        device.device_uuid,
        payload.url,
        urlCheck.canonicalUrl,
        urlCheck.inviteCode,
        payload.groupName || null,
        cleanCategory,
        spamScore,
        ipHash,
        userAgent,
        submittedAt
      )
      .run();

    const submissionId = Number(insertResult.meta?.last_row_id ?? 0);
    const createdRow = await db
      .prepare('SELECT * FROM submissions WHERE id = ?')
      .bind(submissionId)
      .first<Record<string, unknown>>();

    await writeAuditLog(db, {
      submissionId,
      referenceCode,
      action: 'submitted',
      actorType: 'device',
      actorIdentifier: device.device_uuid,
      snapshot: createdRow ?? { referenceCode, canonicalUrl: urlCheck.canonicalUrl, submittedAt },
    });

    // Bot webhook (website -> bot; the bot does not poll). Spam-looking
    // submissions stay pending for admin review and are never auto-posted.
    if (spamScore >= 35 || isSpamName(payload.groupName, cleanCategory)) {
      try {
        await writeAuditLog(db, {
          submissionId,
          referenceCode,
          action: 'webhook_skipped_spam',
          actorType: 'system',
          actorIdentifier: 'linkzone-webhook',
          snapshot: { referenceCode, spamScore, groupName: payload.groupName || null, category: cleanCategory },
        });
      } catch (auditErr) {
        console.error('Failed to write webhook_skipped_spam audit log:', auditErr);
      }
    } else {
      // Send after a 15-second delay, in the background. The user
      // response below must not wait for the bot.
      const webhookTask = (async () => {
        await new Promise((resolve) => setTimeout(resolve, 15_000));
        await sendBotWebhook(cfg, {
          id: referenceCode,
          canonical_url: urlCheck.canonicalUrl,
          group_name: payload.groupName || null,
          category: cleanCategory,
        });
      })().catch((err) => {
        console.error('Bot webhook background task failed:', err);
      });

      try {
        c.executionCtx.waitUntil(webhookTask);
      } catch {
        // Local Node dev has no executionCtx; the promise above is
        // already running fire-and-forget.
      }
    }

    const unlocksAt = new Date(Date.parse(submittedAt) + cfg.cooldownHours * 60 * 60 * 1000).toISOString();

    return c.json(
      {
        success: true,
        message: 'WhatsApp group link submitted successfully.',
        submission: {
          referenceCode,
          canonicalUrl: urlCheck.canonicalUrl,
          groupName: payload.groupName || null,
          category: cleanCategory,
          status: 'pending',
          submittedAt,
        },
        inCooldown: true,
        unlocksAt,
        remainingSeconds: cfg.cooldownHours * 3600,
      },
      201
    );
  } catch (error: unknown) {
    // Compensate atomic device claim if submission insertion failed (e.g., duplicate invite_code race)
    try {
      await db
        .prepare(
          `UPDATE devices
           SET last_submitted_at = ?,
               total_submissions = CASE WHEN total_submissions > 0 THEN total_submissions - 1 ELSE 0 END
           WHERE id = ? AND last_submitted_at = ?`
        )
        .bind(device.last_submitted_at, device.id, submittedAt)
        .run();
    } catch {
      // ignore compensating cleanup failure
    }

    const errMsg = error instanceof Error ? error.message : String(error);
    if (errMsg.includes('UNIQUE constraint failed')) {
      return c.json(
        { error: 'This WhatsApp group invitation link has already been submitted.' },
        409
      );
    }

    console.error('Failed to process submission:', error);
    return c.json({ error: 'Unable to save submission right now. Please try again.' }, 500);
  }
});
