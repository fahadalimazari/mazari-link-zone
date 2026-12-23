// Tests for the anti-spam auto-stop schedule (src/server/autoStop.ts).
// Run with: bun scripts/test-auto-stop.ts
import {
  AUTO_STOP_DURATION_MINUTES,
  AUTO_STOP_WINDOWS_PER_DAY,
  getAutoStopStatus,
  getAutoStopWindows,
} from '../src/server/autoStop.ts';

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean) {
  if (condition) {
    passed++;
    console.log(`ok - ${name}`);
  } else {
    failed++;
    console.error(`FAIL - ${name}`);
  }
}

const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

// Sample a full year of Pakistan-time days.
let allDaysOk = true;
let allDurationsOk = true;
let noOverlapOk = true;
let withinDayOk = true;
const startSignatures = new Set<string>();

for (let dayOffset = 0; dayOffset < 365; dayOffset++) {
  // Midday Pakistan time on 2026-01-01 + dayOffset.
  const noonPktUtc = Date.UTC(2026, 0, 1 + dayOffset, 12) - PKT_OFFSET_MS;
  const windows = getAutoStopWindows(new Date(noonPktUtc));

  if (windows.length !== AUTO_STOP_WINDOWS_PER_DAY) allDaysOk = false;

  const pktMidnightUtc = Date.UTC(2026, 0, 1 + dayOffset) - PKT_OFFSET_MS;
  let prevEnd = -Infinity;
  for (const w of windows) {
    const start = Date.parse(w.startsAt);
    const end = Date.parse(w.endsAt);
    if (end - start !== AUTO_STOP_DURATION_MINUTES * 60 * 1000) allDurationsOk = false;
    if (start < pktMidnightUtc || end > pktMidnightUtc + 24 * 60 * 60 * 1000) withinDayOk = false;
    if (start < prevEnd) noOverlapOk = false;
    prevEnd = end;
  }
  startSignatures.add(windows.map((w) => w.startsAt.slice(11, 16)).join(','));
}

check('exactly 3 windows every day for 365 days', allDaysOk);
check('every window is exactly 30 minutes', allDurationsOk);
check('windows never overlap', noOverlapOk);
check('windows stay inside the Pakistan-time day', withinDayOk);
check('times vary day to day (random-looking)', startSignatures.size > 300);

// Deterministic: same instant -> same windows, every call.
const probe = new Date('2026-12-23T10:00:00.000Z');
check(
  'deterministic for the same day',
  JSON.stringify(getAutoStopWindows(probe)) === JSON.stringify(getAutoStopWindows(probe))
);

// Different days -> different schedule (sampled pair).
check(
  'schedule changes between days',
  JSON.stringify(getAutoStopWindows(new Date('2026-12-23T10:00:00.000Z'))) !==
    JSON.stringify(getAutoStopWindows(new Date('2026-12-24T10:00:00.000Z')))
);

// Status inside a window: paused, resumes at window end.
const windows = getAutoStopWindows(probe);
const firstStart = Date.parse(windows[0].startsAt);
const inside = getAutoStopStatus(new Date(firstStart + 60 * 1000));
check('paused inside a window', inside.paused === true);
check('resumesAt is the window end', inside.resumesAt === windows[0].endsAt);
check('remainingSeconds counts down (29 min left)', inside.remainingSeconds === 29 * 60);

// Status at window start boundary and end boundary.
check('paused exactly at window start', getAutoStopStatus(new Date(firstStart)).paused === true);
check(
  'open exactly at window end',
  getAutoStopStatus(new Date(Date.parse(windows[0].endsAt))).paused === false
);

// Status outside all windows: open.
const pktMidnight = Date.UTC(2026, 11, 23) - PKT_OFFSET_MS; // 2026-12-23 PKT
check('open at Pakistan midnight (margin)', getAutoStopStatus(new Date(pktMidnight)).paused === false);

// Total paused time per day = 90 minutes.
const totalPausedMinutes = windows.reduce(
  (sum, w) => sum + (Date.parse(w.endsAt) - Date.parse(w.startsAt)) / 60000,
  0
);
check('total paused time is 90 minutes per day', totalPausedMinutes === 90);

console.log(`\n${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
