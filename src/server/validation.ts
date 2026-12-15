import { z } from 'zod';

export const ALLOWED_CATEGORIES = [
  'Homework & Assignments',
  'Education & Study',
  'Business & Trade',
  'Technology & AI',
  'Gaming & Esports',
  'Jobs & Careers',
  'Crypto & Finance',
  'News & Updates',
  'Community & Social',
  'Sports & Fitness',
  'Other',
] as const;

const WHATSAPP_INVITE_REGEX =
  /^https:\/\/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9_-]{18,30})(?:\/)?(?:\?.*)?$/i;

export function parseAndCanonicalizeWhatsAppUrl(rawInput: string): {
  valid: boolean;
  inviteCode?: string;
  canonicalUrl?: string;
  error?: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { valid: false, error: 'Please paste a WhatsApp group invitation link.' };
  }
  if (trimmed.length > 500) {
    return { valid: false, error: 'URL exceeds maximum allowed length.' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL format. Link must start with https://chat.whatsapp.com/' };
  }

  if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname.toLowerCase() !== 'chat.whatsapp.com') {
    return {
      valid: false,
      error: 'Only official https://chat.whatsapp.com/ group invitation links are accepted.',
    };
  }

  const match = trimmed.match(WHATSAPP_INVITE_REGEX);
  if (!match || !match[1]) {
    return {
      valid: false,
      error: 'Invalid WhatsApp group invite code. Example: https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv',
    };
  }

  const inviteCode = match[1];
  const canonicalUrl = `https://chat.whatsapp.com/${inviteCode}`;
  return { valid: true, inviteCode, canonicalUrl };
}

export const submitLinkSchema = z.object({
  url: z.string().trim().min(10).max(500),
  groupName: z.string().trim().max(100).optional().default(''),
  category: z.string().trim().max(60).optional().default(''),
  fingerprintHash: z.string().trim().max(128).optional().default(''),
  honeypot: z.string().max(100).optional().default(''),
  turnstileToken: z.string().optional().default(''),
  challengeToken: z.string().optional().default(''),
  challengeAnswer: z.union([z.string(), z.number()]).optional(),
});

export const botQueueLinkSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  sourceChatId: z.string().trim().min(1).max(256).optional(),
  sourceMessageId: z.string().trim().min(1).max(256).optional(),
});

export const adminBootstrapSchema = z.object({
  email: z.string().trim().email().max(120),
  displayName: z.string().trim().min(2).max(60).optional().default('Owner'),
  password: z.string().min(8).max(128),
});

export const adminLoginSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(6).max(128),
});

export const adminReviewSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  rejectionReason: z.string().trim().max(300).optional().default(''),
});

export const adminProfileUpdateSchema = z.object({
  currentPassword: z.string().min(6).max(128),
  newEmail: z.string().trim().email().max(120).optional(),
  displayName: z.string().trim().min(2).max(60).optional(),
  newPassword: z.string().min(8).max(128).optional(),
});

export const adminCreateLinkItemSchema = z.object({
  url: z.string().trim().min(10).max(500),
  groupName: z.string().trim().max(100).optional().default(''),
  category: z.string().trim().max(60).optional().default(''),
});

export const adminCreateSubmissionsSchema = z.object({
  links: z.array(adminCreateLinkItemSchema).min(1).max(50),
  initialStatus: z.enum(['pending', 'approved']).optional().default('pending'),
});

export const adminPermissionsSchema = z.object({
  canOpenLinks: z.boolean().default(false),
  canReview: z.boolean().default(true),
  canUpload: z.boolean().default(false),
  canDelete: z.boolean().default(false),
  canManageDevices: z.boolean().default(false),
  canExport: z.boolean().default(false),
  canViewAudit: z.boolean().default(false),
});

export const adminCreateSubAdminSchema = z.object({
  email: z.string().trim().email().max(120),
  displayName: z.string().trim().min(2).max(60),
  password: z.string().min(8).max(128),
  permissions: adminPermissionsSchema,
  isActive: z.boolean().optional().default(true),
});

export const adminUpdateSubAdminSchema = z.object({
  displayName: z.string().trim().min(2).max(60).optional(),
  password: z.string().min(8).max(128).optional(),
  permissions: adminPermissionsSchema.optional(),
  isActive: z.boolean().optional(),
});

export function computeSpamScore(params: {
  groupName: string;
  rawUrl: string;
  recentIpCount24h: number;
  fingerprintDuplicateWithin24h: boolean;
}): number {
  let score = 0;
  if (params.recentIpCount24h >= 2) score += 25;
  if (params.fingerprintDuplicateWithin24h) score += 45;
  if (params.rawUrl.includes('?')) score += 5;

  const lowerName = params.groupName.toLowerCase();
  const suspiciousKeywords = [
    'free money',
    'guaranteed profit',
    'hack',
    'carding',
    '18+',
    'xxx',
    'betting tip',
  ];
  for (const kw of suspiciousKeywords) {
    if (lowerName.includes(kw)) {
      score += 35;
      break;
    }
  }
  return Math.min(100, score);
}

export async function verifyTurnstileToken(
  token: string,
  remoteIp: string,
  turnstileSecretKey: string
): Promise<boolean> {
  if (!turnstileSecretKey || !token) return false;
  try {
    const body = new URLSearchParams({
      secret: turnstileSecretKey,
      response: token,
      remoteip: remoteIp,
    });
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const data = (await res.json()) as { success?: boolean };
    return Boolean(data.success);
  } catch (err) {
    console.error('Turnstile verification error:', err);
    return false;
  }
}
