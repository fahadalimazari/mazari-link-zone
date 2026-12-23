import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getBrowserSignalHash } from '../lib/fingerprint';
import type { ChallengeResponse, PublicStatsResponse, PublicStatusResponse } from '../types';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: 'dark' | 'light';
          callback: (token: string) => void;
          'expired-callback'?: () => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

const MAZARI_CHANNEL_URL = 'https://whatsapp.com/channel/0029Vb6GUj8BPzjOWNfnhm1B';
const BACKUP_CHANNEL_URL = 'https://whatsapp.com/channel/0029VbEkCO9KLaHi1qysbw3c';

const WHATSAPP_PREVIEW_REGEX =
  /^https:\/\/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9_-]{18,30})(?:\/)?(?:\?.*)?$/i;

function formatCountdown(totalSeconds: number) {
  const safe = Math.max(0, totalSeconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return {
    hours: String(hours).padStart(2, '0'),
    minutes: String(minutes).padStart(2, '0'),
    seconds: String(seconds).padStart(2, '0'),
  };
}

function formatDateTime(iso: string | null) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export default function PublicPortal() {
  const [statusData, setStatusData] = useState<PublicStatusResponse | null>(null);
  const [challenge, setChallenge] = useState<ChallengeResponse | null>(null);
  const [stats, setStats] = useState<PublicStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [fpHash, setFpHash] = useState('');

  // Follow gate: the form stays locked until the visitor clicks the
  // Mazari MD Bot Channel button (which opens WhatsApp in a new tab).
  // Note: the website cannot verify an actual WhatsApp follow, so this
  // unlock is click-based and kept only in memory for this page visit.
  const [gateUnlocked, setGateUnlocked] = useState(false);

  const [urlInput, setUrlInput] = useState('');
  const [groupName, setGroupName] = useState('');
  const [category, setCategory] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<{
    referenceCode: string;
    canonicalUrl: string;
    submittedAt: string;
  } | null>(null);

  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [pauseRemainingSeconds, setPauseRemainingSeconds] = useState(0);
  const turnstileRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetId = useRef<string | undefined>(undefined);

  const loadChallenge = useCallback(async () => {
    try {
      const res = await apiFetch('/api/challenge');
      if (res.ok) {
        const data = (await res.json()) as ChallengeResponse;
        setChallenge(data);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const loadStats = useCallback(async () => {
    try {
      const res = await apiFetch('/api/stats');
      if (res.ok) {
        const data = (await res.json()) as PublicStatsResponse;
        setStats({
          submittedToday: Number(data.submittedToday ?? 0),
          totalSubmitted: Number(data.totalSubmitted ?? 0),
        });
      }
    } catch {
      // Stats are display-only; keep the last known values on failure.
    }
  }, []);

  const loadStatus = useCallback(async (signalHash: string) => {
    try {
      const qs = signalHash ? `?fp=${encodeURIComponent(signalHash)}` : '';
      const res = await apiFetch(`/api/submissions/status${qs}`);
      if (res.ok) {
        const data = (await res.json()) as PublicStatusResponse;
        setStatusData(data);
        setRemainingSeconds(data.remainingSeconds || 0);
        setPauseRemainingSeconds(data.pauseRemainingSeconds || 0);
      }
    } catch {
      setErrorMsg('Unable to connect to the server. Please refresh the page.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const hash = await getBrowserSignalHash();
      if (!active) return;
      setFpHash(hash);
      await Promise.all([loadStatus(hash), loadChallenge(), loadStats()]);
    })();
    return () => {
      active = false;
    };
  }, [loadStatus, loadChallenge, loadStats]);

  useEffect(() => {
    if (!statusData?.unlocksAt || !statusData.inCooldown) {
      setRemainingSeconds(0);
      return;
    }

    const updateTick = () => {
      const unlocksMs = Date.parse(statusData.unlocksAt!);
      const diffSec = Math.max(0, Math.ceil((unlocksMs - Date.now()) / 1000));
      setRemainingSeconds(diffSec);
      if (diffSec === 0) {
        loadStatus(fpHash);
        loadChallenge();
      }
    };

    updateTick();
    const timer = window.setInterval(updateTick, 1000);
    return () => window.clearInterval(timer);
  }, [statusData?.unlocksAt, statusData?.inCooldown, fpHash, loadStatus, loadChallenge]);

  // Anti-spam auto-stop countdown: tick down to reopening, then reload.
  useEffect(() => {
    if (!statusData?.submissionsPaused || !statusData.pauseResumesAt) {
      setPauseRemainingSeconds(0);
      return;
    }
    const updateTick = () => {
      const resumesMs = Date.parse(statusData.pauseResumesAt!);
      const diffSec = Math.max(0, Math.ceil((resumesMs - Date.now()) / 1000));
      setPauseRemainingSeconds(diffSec);
      if (diffSec === 0) {
        loadStatus(fpHash);
        loadChallenge();
      }
    };
    updateTick();
    const timer = window.setInterval(updateTick, 1000);
    return () => window.clearInterval(timer);
  }, [statusData?.submissionsPaused, statusData?.pauseResumesAt, fpHash, loadStatus, loadChallenge]);

  // Quietly refresh status once a minute so a pause starting or ending
  // while the page is open is reflected without a manual reload. Form
  // inputs and the follow-gate unlock are kept in state, so nothing the
  // visitor typed is lost.
  useEffect(() => {
    if (!fpHash) return;
    const timer = window.setInterval(() => {
      loadStatus(fpHash);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [fpHash, loadStatus]);

  const formVisible =
    !loading &&
    !statusData?.isBlocked &&
    !statusData?.inCooldown &&
    !statusData?.submissionsPaused &&
    gateUnlocked;

  useEffect(() => {
    if (!formVisible) return;
    if (challenge?.mode !== 'turnstile' || !challenge.siteKey || !turnstileRef.current) return;

    const renderWidget = () => {
      if (!window.turnstile || !turnstileRef.current) return;
      if (turnstileWidgetId.current) {
        window.turnstile.remove(turnstileWidgetId.current);
      }
      turnstileWidgetId.current = window.turnstile.render(turnstileRef.current, {
        sitekey: challenge.siteKey!,
        theme: 'dark',
        callback: (token: string) => setTurnstileToken(token),
        'expired-callback': () => setTurnstileToken(''),
      });
    };

    if (window.turnstile) {
      renderWidget();
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = renderWidget;
    document.head.appendChild(script);
  }, [challenge, formVisible]);

  const urlPreview = useMemo(() => {
    const trimmed = urlInput.trim();
    if (!trimmed) return null;
    const match = trimmed.match(WHATSAPP_PREVIEW_REGEX);
    if (match && match[1]) {
      return {
        valid: true,
        canonical: `https://chat.whatsapp.com/${match[1]}`,
      };
    }
    if (/whatsapp\.com\/channel\//i.test(trimmed)) {
      return {
        valid: false,
        message:
          'WhatsApp Channel links are not supported. Open your WhatsApp Group and copy its "Invite via link" URL (chat.whatsapp.com).',
      };
    }
    if (/^https?:\/\/(www\.)?wa\.me\//i.test(trimmed)) {
      return {
        valid: false,
        message:
          'Personal wa.me links are not group invites. Open Group Info → Invite via link to copy a chat.whatsapp.com URL.',
      };
    }
    return {
      valid: false,
      message: 'Please paste an official https://chat.whatsapp.com/ group invitation link.',
    };
  }, [urlInput]);

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrlInput(text.trim());
        setErrorMsg(null);
      }
    } catch {
      setErrorMsg('Clipboard access was blocked by your browser. Please paste the link manually.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!urlPreview?.valid) {
      setErrorMsg(
        urlPreview?.message ||
          'Please enter a valid https://chat.whatsapp.com/ group invitation link.'
      );
      return;
    }

    if (challenge?.mode === 'turnstile' && !turnstileToken) {
      setErrorMsg('Please complete the verification check before submitting.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch('/api/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: urlInput.trim(),
          groupName: groupName.trim(),
          category,
          fingerprintHash: fpHash,
          honeypot,
          turnstileToken,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setErrorMsg(data.error || 'Submission could not be completed.');
        if (data.submissionsPaused) {
          await loadStatus(fpHash);
        } else if (data.inCooldown && data.unlocksAt) {
          await loadStatus(fpHash);
        } else {
          await loadChallenge();
          if (turnstileWidgetId.current && window.turnstile) {
            window.turnstile.reset(turnstileWidgetId.current);
            setTurnstileToken('');
          }
        }
        return;
      }

      setSuccessInfo({
        referenceCode: data.submission.referenceCode,
        canonicalUrl: data.submission.canonicalUrl,
        submittedAt: data.submission.submittedAt,
      });
      setUrlInput('');
      setGroupName('');
      setCategory('');
      await Promise.all([loadStatus(fpHash), loadStats()]);
    } catch {
      setErrorMsg('Network error while submitting your link. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const countdown = formatCountdown(remainingSeconds);
  const pauseCountdown = formatCountdown(pauseRemainingSeconds);

  const inputClass =
    'min-h-[46px] w-full rounded-lg border border-white/12 bg-[#1b1b1e] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-red-600 focus:outline-none transition-colors';

  return (
    <div className="flex min-h-screen w-full flex-col overflow-x-hidden bg-[#0b0b0d] text-zinc-100">
      {/* Slim header */}
      <header className="border-b border-white/10 bg-black">
        <div className="mx-auto flex h-14 w-full max-w-2xl items-center justify-between px-4 sm:px-6">
          <a href="/" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-600 text-sm font-extrabold text-white">
              M
            </span>
            <span className="font-display text-[17px] font-bold tracking-tight text-white">
              Mazari <span className="text-red-500">Link Zone</span>
            </span>
          </a>
          <span className="hidden text-xs font-medium text-zinc-400 sm:block">
            WhatsApp Group Links
          </span>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 pt-5 pb-10 sm:px-6 sm:pt-8">
        {/* Submit card — first thing on the page */}
        <section
          id="submit"
          className="rounded-2xl border border-white/10 bg-[#141416] p-5 shadow-[0_16px_40px_-16px_rgba(0,0,0,0.8)] sm:p-7"
        >
          <h1 className="font-display text-xl font-bold tracking-tight text-white sm:text-2xl">
            Submit Your WhatsApp Group Link
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
            Paste your official{' '}
            <span className="font-mono text-[13px] text-zinc-200">chat.whatsapp.com</span> invite
            link. One link per device every 24 hours.
          </p>

          <div className="mt-5">
            {loading ? (
              <div className="space-y-4 py-4" aria-label="Loading">
                <div className="h-11 w-full animate-pulse rounded-lg bg-white/8" />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="h-11 animate-pulse rounded-lg bg-white/8" />
                  <div className="h-11 animate-pulse rounded-lg bg-white/8" />
                </div>
                <div className="h-12 w-full animate-pulse rounded-lg bg-white/8" />
              </div>
            ) : statusData?.isBlocked ? (
              <div className="flex flex-col items-center py-8 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-red-600/40 bg-red-600/10 text-red-500">
                  <Ban className="h-6 w-6" />
                </div>
                <h2 className="mt-4 text-lg font-semibold text-white">Device Restricted</h2>
                <p className="mt-2 max-w-sm text-sm text-zinc-400">
                  {statusData.blockReason ||
                    'This device has been blocked from submitting links due to policy violations.'}
                </p>
              </div>
            ) : statusData?.inCooldown ? (
              <div className="space-y-5">
                {successInfo && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                    <div className="flex items-start gap-3">
                      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-emerald-300">
                          Link Submitted Successfully
                        </p>
                        <p className="mt-1 text-xs text-zinc-300">
                          Reference ID:{' '}
                          <span className="font-mono font-bold text-white">
                            {successInfo.referenceCode}
                          </span>
                        </p>
                        <p className="mt-0.5 break-all font-mono text-xs text-zinc-400">
                          {successInfo.canonicalUrl}
                        </p>
                        <p className="mt-2 text-xs leading-relaxed text-zinc-300">
                          Your link will be posted to the Mazari MD Bot Channel shortly. Please
                          wait a little and check the channel.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                <div className="text-center">
                  <p className="flex items-center justify-center gap-2 text-xs font-semibold tracking-wide text-red-400 uppercase">
                    <Lock className="h-3.5 w-3.5" />
                    24-Hour Limit Active
                  </p>
                  <h2 className="mt-1.5 text-lg font-bold text-white">
                    Next Submission Unlocks In
                  </h2>
                  <div className="mx-auto mt-4 grid max-w-xs grid-cols-3 divide-x divide-white/10 rounded-xl border border-white/10 bg-black/40 font-mono tabular-nums">
                    <div className="px-2 py-3.5">
                      <span className="block text-2xl font-bold text-white">
                        {countdown.hours}
                      </span>
                      <span className="mt-0.5 block font-sans text-[11px] text-zinc-500">
                        Hours
                      </span>
                    </div>
                    <div className="px-2 py-3.5">
                      <span className="block text-2xl font-bold text-white">
                        {countdown.minutes}
                      </span>
                      <span className="mt-0.5 block font-sans text-[11px] text-zinc-500">
                        Minutes
                      </span>
                    </div>
                    <div className="px-2 py-3.5">
                      <span className="block text-2xl font-bold text-red-500">
                        {countdown.seconds}
                      </span>
                      <span className="mt-0.5 block font-sans text-[11px] text-zinc-500">
                        Seconds
                      </span>
                    </div>
                  </div>
                  <p className="mt-3 text-xs text-zinc-500">
                    Unlocks at{' '}
                    <span className="font-mono font-medium text-zinc-300 tabular-nums">
                      {formatDateTime(statusData.unlocksAt)}
                    </span>
                  </p>
                </div>
              </div>
            ) : statusData?.submissionsPaused ? (
              <div className="rounded-xl border border-white/10 bg-black/40 p-5 text-center">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-red-600/40 bg-red-600/10 text-red-500">
                  <Clock className="h-5 w-5" />
                </div>
                <h2 className="mt-3 text-base font-semibold text-white">
                  Submissions Temporarily Paused
                </h2>
                <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-zinc-400">
                  To prevent spam, link submissions pause for 30 minutes, three times a day, at
                  random times. Please try again shortly.
                </p>
                <div className="mx-auto mt-4 grid max-w-[220px] grid-cols-2 divide-x divide-white/10 rounded-xl border border-white/10 bg-black/40 font-mono tabular-nums">
                  <div className="px-2 py-3.5">
                    <span className="block text-2xl font-bold text-white">
                      {pauseCountdown.minutes}
                    </span>
                    <span className="mt-0.5 block font-sans text-[11px] text-zinc-500">
                      Minutes
                    </span>
                  </div>
                  <div className="px-2 py-3.5">
                    <span className="block text-2xl font-bold text-red-500">
                      {pauseCountdown.seconds}
                    </span>
                    <span className="mt-0.5 block font-sans text-[11px] text-zinc-500">
                      Seconds
                    </span>
                  </div>
                </div>
                <p className="mt-3 text-xs text-zinc-500">
                  Submissions reopen at{' '}
                  <span className="font-mono font-medium text-zinc-300 tabular-nums">
                    {formatDateTime(statusData.pauseResumesAt ?? null)}
                  </span>
                </p>
              </div>
            ) : !gateUnlocked ? (
              <div className="rounded-xl border border-white/10 bg-black/40 p-5 text-center">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-red-600/40 bg-red-600/10 text-red-500">
                  <Lock className="h-5 w-5" />
                </div>
                <h2 className="mt-3 text-base font-semibold text-white">
                  Follow Our Channel to Unlock
                </h2>
                <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-zinc-400">
                  First follow the Mazari MD Bot Channel on WhatsApp. Your submitted link will be
                  posted there.
                </p>
                <a
                  href={MAZARI_CHANNEL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setGateUnlocked(true)}
                  className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-red-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-700"
                >
                  Mazari MD Bot Channel
                  <ArrowRight className="h-4 w-4" />
                </a>
                <p className="mt-3 text-xs text-zinc-500">
                  Tap the button above, follow the channel, then come back — the form will be
                  unlocked.
                </p>
                {errorMsg && (
                  <p className="mt-3 flex items-start justify-center gap-1.5 text-xs text-red-400">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{errorMsg}</span>
                  </p>
                )}
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {errorMsg && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-red-600/40 bg-red-600/10 p-3.5 text-xs text-red-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                    <span className="min-w-0 leading-relaxed break-words">{errorMsg}</span>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="whatsapp-url"
                    className="block text-xs font-semibold text-zinc-300"
                  >
                    WhatsApp Group Invitation Link <span className="text-red-500">*</span>
                  </label>
                  <div className="mt-1.5 flex flex-col gap-2.5 sm:flex-row sm:items-stretch">
                    <input
                      id="whatsapp-url"
                      type="url"
                      required
                      value={urlInput}
                      onChange={(e) => {
                        setUrlInput(e.target.value);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      placeholder="https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv"
                      className={`${inputClass} min-w-0 flex-1 font-mono`}
                    />
                    <button
                      type="button"
                      onClick={handlePasteClipboard}
                      className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 rounded-lg border border-white/12 bg-[#1b1b1e] px-4 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-red-600/60 hover:text-white"
                    >
                      <ClipboardPaste className="h-3.5 w-3.5" />
                      Paste Link
                    </button>
                  </div>
                  {urlPreview && (
                    <p
                      className={`mt-2 flex items-start gap-1.5 text-xs font-medium ${
                        urlPreview.valid ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {urlPreview.valid ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="leading-relaxed break-all">
                        {urlPreview.valid
                          ? `Verified format · ${urlPreview.canonical}`
                          : urlPreview.message}
                      </span>
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="min-w-0">
                    <label
                      htmlFor="group-name"
                      className="block text-xs font-semibold text-zinc-300"
                    >
                      Group Name <span className="font-normal text-zinc-500">(Optional)</span>
                    </label>
                    <input
                      id="group-name"
                      type="text"
                      maxLength={100}
                      value={groupName}
                      onChange={(e) => setGroupName(e.target.value)}
                      placeholder="e.g. Tech Founders Network"
                      className={`${inputClass} mt-1.5`}
                    />
                  </div>

                  <div className="min-w-0">
                    <label
                      htmlFor="group-category"
                      className="block text-xs font-semibold text-zinc-300"
                    >
                      Category <span className="font-normal text-zinc-500">(Optional)</span>
                    </label>
                    <select
                      id="group-category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className={`${inputClass} mt-1.5`}
                    >
                      <option value="">Select category</option>
                      {(statusData?.categories || []).map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="sr-only" aria-hidden="true">
                  <label htmlFor="website-field">Website</label>
                  <input
                    id="website-field"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>

                {challenge?.mode === 'turnstile' && (
                  <div>
                    <p className="mb-2 text-xs font-medium text-zinc-400">Human Verification</p>
                    <div ref={turnstileRef} />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-red-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-60"
                >
                  {submitting ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      <span>Validating &amp; Submitting...</span>
                    </>
                  ) : (
                    <>
                      <span>Submit WhatsApp Group Link</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        </section>

        {/* Stats — only two real numbers from the database */}
        <section className="mt-4 grid grid-cols-2 gap-4" aria-label="Submission statistics">
          <div className="rounded-2xl border border-white/10 bg-[#141416] px-4 py-5 text-center">
            <p className="font-display text-3xl font-extrabold text-red-500 tabular-nums">
              {stats ? stats.submittedToday.toLocaleString() : '—'}
            </p>
            <p className="mt-1 text-xs font-medium text-zinc-400">Submitted Today</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#141416] px-4 py-5 text-center">
            <p className="font-display text-3xl font-extrabold text-white tabular-nums">
              {stats ? stats.totalSubmitted.toLocaleString() : '—'}
            </p>
            <p className="mt-1 text-xs font-medium text-zinc-400">Total Submitted</p>
          </div>
        </section>

        {/* Channel buttons */}
        <section className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="WhatsApp channels">
          <a
            href={MAZARI_CHANNEL_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setGateUnlocked(true)}
            aria-label="Follow Mazari MD Bot Channel"
            className="flex min-h-[52px] items-center justify-between gap-3 rounded-xl bg-red-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-700"
          >
            <span>Mazari MD Bot Channel</span>
            <span className="text-xs font-bold tracking-wide uppercase">Follow Now</span>
          </a>
          <a
            href={BACKUP_CHANNEL_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Join Backup Channel"
            className="flex min-h-[52px] items-center justify-between gap-3 rounded-xl border border-white/15 bg-[#141416] px-4 py-3 text-sm font-semibold text-white transition-colors hover:border-red-600/60"
          >
            <span>Backup Channel</span>
            <span className="text-xs font-bold tracking-wide text-red-500 uppercase">
              Join Now
            </span>
          </a>
        </section>
      </main>

      <footer className="border-t border-white/10 bg-black">
        <div className="mx-auto flex w-full max-w-2xl flex-col items-center justify-between gap-1.5 px-4 py-5 text-center text-xs text-zinc-500 sm:flex-row sm:px-6 sm:text-left">
          <p>© {new Date().getFullYear()} Mazari Link Zone. All rights reserved.</p>
          <p>One link per device every 24 hours.</p>
        </div>
      </footer>
    </div>
  );
}
