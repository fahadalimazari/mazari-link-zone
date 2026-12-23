import type { RuntimeConfig } from './types.ts';

/**
 * Website -> MAZARI-MD bot webhook.
 *
 * The bot does NOT poll this website. After a clean submission is saved,
 * the Worker sends one POST request to the bot (see routes/public.ts,
 * which schedules this with a short delay in the background).
 *
 * Config comes only from Worker secrets (BOT_WEBHOOK_URL /
 * BOT_WEBHOOK_SECRET). If either is empty the webhook is skipped
 * silently, so the website keeps working before the bot is configured.
 */

export interface BotWebhookPayload {
  id: string;
  canonical_url: string;
  group_name: string | null;
  category: string | null;
}

// Log the "not configured" skip only once per Worker instance.
let loggedNotConfigured = false;

/**
 * Send the submission to the bot. Never throws: any failure is logged
 * and swallowed so it can never break the user's submission response.
 */
export async function sendBotWebhook(
  cfg: Pick<RuntimeConfig, 'botWebhookUrl' | 'botWebhookSecret'>,
  payload: BotWebhookPayload
): Promise<void> {
  const url = (cfg.botWebhookUrl || '').trim();
  const secret = (cfg.botWebhookSecret || '').trim();

  if (!url || !secret) {
    if (!loggedNotConfigured) {
      loggedNotConfigured = true;
      console.log('[linkzone-webhook] BOT_WEBHOOK_URL/SECRET not set, skipping bot webhook.');
    }
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify({
        id: payload.id,
        canonical_url: payload.canonical_url,
        group_name: payload.group_name,
        category: payload.category,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      console.error(
        `[linkzone-webhook] Bot webhook failed for ${payload.id}: HTTP ${res.status}`
      );
    } else {
      console.log(`[linkzone-webhook] Bot webhook sent for ${payload.id}.`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[linkzone-webhook] Bot webhook error for ${payload.id}: ${message}`);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Spam / unsafe group-name check. If this returns true the submission is
 * still saved as pending for the admin, but it is NOT sent to the bot /
 * WhatsApp channel automatically.
 *
 * Matching is case-insensitive and word-boundary-ish, so normal names
 * like "Hackathon Team", "Essex Study Group" or "Adult Education Class"
 * are not blocked by accident. ("adult" is only blocked together with
 * an explicit context word, for the same reason.)
 */
const SPAM_NAME_PATTERNS: RegExp[] = [
  /\bbetting\b/i,
  /\bcasino\b/i,
  /\bscam(?:mer|ming|s)?\b/i,
  /\bfree\s+money\b/i,
  /\bguaranteed\s+profit\b/i,
  /\bhack(?:ing|er|ers)?\b/i,
  /\bcarding\b/i,
  /\bxxx\b/i,
  /18\s*\+/,
  /\badult\s+(?:chat|group|video|videos|content|only|fun|dating)\b/i,
  /\bporn(?:o|ography)?\b/i,
  // "sex" blocked, but not legit names like "Sex Education Awareness"
  /\bsex\b(?!\s+(?:education|educational|health|awareness)\b)/i,
  /\bsex(?:chat|group|video|videos|call|dating)\b/i,
  /\bearning\s+trick\b/i,
  /\bearn\s+(?:money|online|cash)\b/i,
  /\bmake\s+money\s+(?:fast|online)\b/i,
  /\binvestment\s+scam\b/i,
  /\bdouble\s+(?:your\s+)?money\b/i,
  /\bviagra\b/i,
  /\bonlyfans\b/i,
  /\bnude(?:s)?\b/i,
];

export function isSpamName(
  groupName: string | null | undefined,
  category?: string | null
): boolean {
  const text = `${groupName || ''} ${category || ''}`.trim();
  if (!text) return false;
  return SPAM_NAME_PATTERNS.some((pattern) => pattern.test(text));
}
