import bcrypt from 'bcryptjs';

export const DEVICE_COOKIE_NAME = 'mlz_device_id';
export const ADMIN_COOKIE_NAME = 'mlz_admin_session';

export interface AdminTokenPayload {
  adminId: number;
  email: string;
  displayName: string;
  tokenVersion: number;
  exp: number;
  iat: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[a-f0-9]+$/i.test(hex) || hex.length % 2 !== 0) return null;
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function hmacSignBase64Url(data: string, secret: string): Promise<string> {
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return bytesToBase64Url(new Uint8Array(sig));
}

async function hmacSignHex(data: string, secret: string): Promise<string> {
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return bytesToHex(new Uint8Array(sig));
}

async function hmacVerifyBase64Url(data: string, signature: string, secret: string): Promise<boolean> {
  const expected = await hmacSignBase64Url(data, secret);
  return timingSafeEqualBytes(encoder.encode(signature), encoder.encode(expected));
}

export function randomHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function randomInt(min: number, maxExclusive: number): number {
  const range = maxExclusive - min;
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return min + (arr[0] % range);
}

// Fast Web Crypto PBKDF2-SHA256 (<2ms CPU in Workers) with bcryptjs backward compatibility
const PBKDF2_ITERATIONS = 100000;

export async function hashPassword(password: string): Promise<string> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return `pbkdf2$sha256$${PBKDF2_ITERATIONS}$${bytesToHex(saltBytes)}$${bytesToHex(new Uint8Array(derived))}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<{ valid: boolean; needsRehash: boolean }> {
  if (!storedHash) return { valid: false, needsRehash: false };

  if (storedHash.startsWith('pbkdf2$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 5 || parts[1] !== 'sha256') {
      return { valid: false, needsRehash: false };
    }
    const iterations = Number(parts[2]);
    const saltBytes = hexToBytes(parts[3]);
    const expectedBytes = hexToBytes(parts[4]);
    if (!Number.isInteger(iterations) || iterations < 10000 || !saltBytes || !expectedBytes) {
      return { valid: false, needsRehash: false };
    }

    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const derived = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      expectedBytes.length * 8
    );

    const valid = timingSafeEqualBytes(new Uint8Array(derived), expectedBytes);
    return { valid, needsRehash: false };
  }

  // Backward compatibility for existing bcrypt ($2a$ / $2b$ / $2y$) hashes
  if (storedHash.startsWith('$2')) {
    try {
      const valid = bcrypt.compareSync(password, storedHash);
      return { valid, needsRehash: valid };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  return { valid: false, needsRehash: false };
}

export function isSecureRequest(req: Request): boolean {
  const forwardedProto = req.headers.get('x-forwarded-proto');
  if (forwardedProto) {
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  try {
    return new URL(req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function serializeHttpOnlyCookie(
  req: Request,
  name: string,
  value: string,
  maxAgeSeconds: number
): string {
  const secure = isSecureRequest(req);
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export async function signDeviceUuid(deviceUuid: string, cookieSecret: string): Promise<string> {
  const sig = await hmacSignBase64Url(deviceUuid, cookieSecret);
  return `${deviceUuid}.${sig}`;
}

export async function verifySignedDeviceUuid(
  signedValue: unknown,
  cookieSecret: string
): Promise<string | null> {
  if (typeof signedValue !== 'string') return null;
  const dotIdx = signedValue.lastIndexOf('.');
  if (dotIdx <= 0) return null;

  const deviceUuid = signedValue.slice(0, dotIdx);
  const providedSig = signedValue.slice(dotIdx + 1);
  if (!/^[a-f0-9-]{36}$/i.test(deviceUuid)) return null;

  const valid = await hmacVerifyBase64Url(deviceUuid, providedSig, cookieSecret);
  return valid ? deviceUuid : null;
}

export function extractClientIp(req: Request): string {
  const cfIp = req.headers.get('cf-connecting-ip');
  if (cfIp && cfIp.trim().length > 0) {
    return cfIp.trim();
  }
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded && forwarded.trim().length > 0) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = req.headers.get('x-real-ip');
  if (realIp && realIp.trim().length > 0) {
    return realIp.trim();
  }
  return 'unknown';
}

export async function hashIpAddress(ip: string, ipHashSalt: string): Promise<string> {
  return hmacSignHex(ip, ipHashSalt);
}

export async function signAdminToken(
  payload: Omit<AdminTokenPayload, 'iat' | 'exp'>,
  jwtSecret: string,
  ttlSeconds = 12 * 60 * 60
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: AdminTokenPayload = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const headerB64 = bytesToBase64Url(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(fullPayload)));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigB64 = await hmacSignBase64Url(signingInput, jwtSecret);
  return `${signingInput}.${sigB64}`;
}

export async function verifyAdminToken(
  token: string,
  jwtSecret: string
): Promise<AdminTokenPayload | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const ok = await hmacVerifyBase64Url(`${headerB64}.${payloadB64}`, sigB64, jwtSecret);
    if (!ok) return null;

    const header = JSON.parse(decoder.decode(base64UrlToBytes(headerB64))) as { alg?: string };
    if (header.alg !== 'HS256') return null;

    const decoded = JSON.parse(decoder.decode(base64UrlToBytes(payloadB64))) as AdminTokenPayload;
    if (
      !decoded ||
      typeof decoded.adminId !== 'number' ||
      typeof decoded.email !== 'string' ||
      typeof decoded.exp !== 'number' ||
      typeof decoded.tokenVersion !== 'number'
    ) {
      return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (decoded.exp <= nowSec) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function parseRawCookies(cookieHeader: string | null | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export async function createSignedBotChallenge(cookieSecret: string) {
  const a = randomInt(2, 12);
  const b = randomInt(2, 12);
  const nonce = randomHex(12);
  const issuedAt = Date.now();
  const payload = JSON.stringify({ answer: a + b, nonce, issuedAt });
  const encoded = bytesToBase64Url(encoder.encode(payload));
  const sig = await hmacSignBase64Url(encoded, cookieSecret);
  return {
    question: `${a} + ${b}`,
    challengeToken: `${encoded}.${sig}`,
  };
}

export async function verifySignedBotChallenge(
  token: unknown,
  userAnswer: unknown,
  cookieSecret: string
): Promise<boolean> {
  if (typeof token !== 'string') return false;
  const dotIdx = token.lastIndexOf('.');
  if (dotIdx <= 0) return false;

  const encoded = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  const validSig = await hmacVerifyBase64Url(encoded, providedSig, cookieSecret);
  if (!validSig) return false;

  try {
    const parsed = JSON.parse(decoder.decode(base64UrlToBytes(encoded))) as {
      answer: number;
      issuedAt: number;
    };
    const ageMs = Date.now() - parsed.issuedAt;
    if (ageMs < 500 || ageMs > 15 * 60 * 1000) {
      return false;
    }
    const numericAnswer = Number(userAnswer);
    return Number.isFinite(numericAnswer) && numericAnswer === parsed.answer;
  } catch {
    return false;
  }
}
