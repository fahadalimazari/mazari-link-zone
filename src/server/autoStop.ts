// Automatic anti-spam pause for public link submissions.
//
// Submissions pause 3 times every 24 hours, for 30 minutes each time, at
// random-looking times. The windows are deterministic: they are derived
// from a seed based on the Pakistan-time (UTC+5, no DST) calendar date, so
// every Worker instance agrees on the same windows without any database,
// cron job, or stored state, while the times still change from day to day.
//
// The day is split into three 8-hour blocks and one 30-minute window is
// placed at a seeded random position inside each block (with a margin at
// both edges), which guarantees exactly 3 windows per day, never
// overlapping and never back-to-back.
//
// Only public submissions are paused. Admin routes are unaffected.

export const AUTO_STOP_WINDOWS_PER_DAY = 3;
export const AUTO_STOP_DURATION_MINUTES = 30;

const PAKISTAN_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const BLOCK_MS = DAY_MS / AUTO_STOP_WINDOWS_PER_DAY; // 8 hours
const DURATION_MS = AUTO_STOP_DURATION_MINUTES * 60 * 1000;
// Keep windows away from block edges so two windows can never merge into
// one longer pause across a block boundary.
const EDGE_MARGIN_MS = 30 * 60 * 1000;

export interface AutoStopWindow {
  startsAt: string; // ISO timestamp (UTC)
  endsAt: string; // ISO timestamp (UTC)
}

export interface AutoStopStatus {
  paused: boolean;
  /** ISO timestamp when submissions reopen; null when not paused. */
  resumesAt: string | null;
  /** Seconds until submissions reopen; 0 when not paused. */
  remainingSeconds: number;
}

// FNV-1a string hash -> 32-bit seed.
function seedFromString(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

// mulberry32: small deterministic PRNG, identical on every runtime.
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The 3 pause windows for the Pakistan-time calendar day containing `now`.
 * Exported for tests; the public API does not expose the schedule.
 */
export function getAutoStopWindows(now: Date = new Date()): AutoStopWindow[] {
  // Shift into Pakistan time, then read the calendar date from UTC fields.
  const pkt = new Date(now.getTime() + PAKISTAN_OFFSET_MS);
  const year = pkt.getUTCFullYear();
  const month = pkt.getUTCMonth();
  const day = pkt.getUTCDate();
  const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  // UTC instant of Pakistan-time midnight at the start of this day.
  const pktMidnightUtcMs = Date.UTC(year, month, day) - PAKISTAN_OFFSET_MS;

  const random = mulberry32(seedFromString(`mazari-link-zone-autostop:${dateKey}`));
  // Whole-minute offsets so pause/reopen times land on clean minutes.
  const usableMinutes = (BLOCK_MS - DURATION_MS - EDGE_MARGIN_MS * 2) / 60000;

  const windows: AutoStopWindow[] = [];
  for (let block = 0; block < AUTO_STOP_WINDOWS_PER_DAY; block++) {
    const offsetMs = EDGE_MARGIN_MS + Math.floor(random() * usableMinutes) * 60000;
    const startsMs = pktMidnightUtcMs + block * BLOCK_MS + offsetMs;
    windows.push({
      startsAt: new Date(startsMs).toISOString(),
      endsAt: new Date(startsMs + DURATION_MS).toISOString(),
    });
  }
  return windows;
}

export function getAutoStopStatus(now: Date = new Date()): AutoStopStatus {
  const nowMs = now.getTime();
  for (const window of getAutoStopWindows(now)) {
    const startsMs = Date.parse(window.startsAt);
    const endsMs = Date.parse(window.endsAt);
    if (nowMs >= startsMs && nowMs < endsMs) {
      return {
        paused: true,
        resumesAt: window.endsAt,
        remainingSeconds: Math.max(1, Math.ceil((endsMs - nowMs) / 1000)),
      };
    }
  }
  return { paused: false, resumesAt: null, remainingSeconds: 0 };
}

export const AUTO_STOP_MESSAGE =
  'Submissions are temporarily paused to prevent spam. Please try again in a few minutes.';
