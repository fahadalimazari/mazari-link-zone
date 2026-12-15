import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  ChevronDown,
  ClipboardPaste,
  HelpCircle,
  Lock,
  Menu,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { apiFetch } from '../lib/api';
import { getBrowserSignalHash } from '../lib/fingerprint';
import type { ChallengeResponse, PublicStatusResponse } from '../types';
import BrandLogo from './BrandLogo';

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

const WHATSAPP_PREVIEW_REGEX =
  /^https:\/\/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9_-]{18,30})(?:\/)?(?:\?.*)?$/i;

const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

const FAQ_ITEMS = [
  {
    q: 'Do I need to create an account or verify my phone number to submit?',
    a: 'No. Mazari Link Zone is completely login-free for public visitors. Simply paste your WhatsApp group invite link, answer the quick bot check, and submit immediately.',
  },
  {
    q: 'How do I find and copy my WhatsApp Group invite link?',
    a: 'Open your WhatsApp group, tap the group name at the top to open Group Info, tap "Invite via link", and choose "Copy link". Make sure it starts with https://chat.whatsapp.com/ rather than a WhatsApp Channel or wa.me personal link.',
  },
  {
    q: 'Why is there a 24-hour waiting period between submissions?',
    a: 'To prevent automated spam and keep review fast for genuine groups, each device is limited to one WhatsApp group submission every 24 hours. Once the countdown reaches zero, the form unlocks automatically.',
  },
  {
    q: 'What happens after I submit my WhatsApp group link?',
    a: 'Your link receives a unique Reference ID and enters the owner moderation queue right away. Duplicate invite codes are blocked automatically so genuine group links are processed cleanly in order.',
  },
  {
    q: 'Why was my link rejected as a duplicate or invalid URL?',
    a: 'Only official https://chat.whatsapp.com/ group invitation URLs are accepted. Link shorteners, personal wa.me chat links, WhatsApp Channels, and invite codes already submitted are blocked automatically.',
  },
];

const SUPPORT_STEPS = {
  en: {
    mobile: [
      {
        step: '01',
        title: 'Open Group Info',
        detail: 'Open your WhatsApp group and tap the group title at the top of the screen.',
      },
      {
        step: '02',
        title: 'Tap Invite via link',
        detail:
          'Scroll down below the participant list and select "Invite via link" (admin permission required).',
      },
      {
        step: '03',
        title: 'Copy & Paste Link',
        detail: 'Tap "Copy link", return here, and tap "Paste Link" inside the submission form.',
      },
    ],
    desktop: [
      {
        step: '01',
        title: 'Open Group Info',
        detail: 'Select your WhatsApp group in WhatsApp Desktop or Web and click the group header.',
      },
      {
        step: '02',
        title: 'Select Invite to group via link',
        detail: 'In the right-hand Group Info panel, click "Invite to group via link".',
      },
      {
        step: '03',
        title: 'Copy & Submit',
        detail:
          'Click "Copy link", paste it into the URL box beside this guide, and complete the quick check.',
      },
    ],
  },
  ur: {
    mobile: [
      {
        step: '01',
        title: 'گروپ انفو کھولیں',
        detail: 'واٹس ایپ میں اپنا گروپ کھولیں اور اوپر گروپ کے نام پر ٹیپ کریں۔',
      },
      {
        step: '02',
        title: 'Invite via link منتخب کریں',
        detail: 'نیچے اسکرول کر کے "Invite via link" پر ٹیپ کریں (گروپ ایڈمن ہونا ضروری ہے)۔',
      },
      {
        step: '03',
        title: 'لنک کاپی کر کے پیسٹ کریں',
        detail: '"Copy link" دبائیں، اس صفحے پر آئیں اور فارم میں "Paste Link" بٹن پر کلک کریں۔',
      },
    ],
    desktop: [
      {
        step: '01',
        title: 'گروپ کی تفصیلات کھولیں',
        detail: 'واٹس ایپ ویب یا ڈیسک ٹاپ میں اپنا گروپ کھول کر اوپر گروپ کے نام پر کلک کریں۔',
      },
      {
        step: '02',
        title: 'گروپ لنک حاصل کریں',
        detail: 'دائیں جانب پینل میں "Invite to group via link" پر کلک کریں۔',
      },
      {
        step: '03',
        title: 'کاپی اور جمع کروائیں',
        detail: '"Copy link" پر کلک کر کے فارم کے باکس میں پیسٹ کریں اور سادہ تصدیق مکمل کریں۔',
      },
    ],
  },
} as const;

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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [guideLang, setGuideLang] = useState<'en' | 'ur'>('en');
  const [guideDevice, setGuideDevice] = useState<'mobile' | 'desktop'>('mobile');

  const [statusData, setStatusData] = useState<PublicStatusResponse | null>(null);
  const [challenge, setChallenge] = useState<ChallengeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [fpHash, setFpHash] = useState('');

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

  const loadStatus = useCallback(async (signalHash: string) => {
    try {
      const qs = signalHash ? `?fp=${encodeURIComponent(signalHash)}` : '';
      const res = await apiFetch(`/api/submissions/status${qs}`);
      if (res.ok) {
        const data = (await res.json()) as PublicStatusResponse;
        setStatusData(data);
        setRemainingSeconds(data.remainingSeconds || 0);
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
      await Promise.all([loadStatus(hash), loadChallenge()]);
    })();
    return () => {
      active = false;
    };
  }, [loadStatus, loadChallenge]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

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

  useEffect(() => {
    if (challenge?.mode !== 'turnstile' || !challenge.siteKey || !turnstileRef.current) return;

    const renderWidget = () => {
      if (!window.turnstile || !turnstileRef.current) return;
      if (turnstileWidgetId.current) {
        window.turnstile.remove(turnstileWidgetId.current);
      }
      turnstileWidgetId.current = window.turnstile.render(turnstileRef.current, {
        sitekey: challenge.siteKey!,
        theme: 'light',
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
  }, [challenge]);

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
        if (data.inCooldown && data.unlocksAt) {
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
      await loadStatus(fpHash);
    } catch {
      setErrorMsg('Network error while submitting your link. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const countdown = formatCountdown(remainingSeconds);
  const currentSupportSteps = SUPPORT_STEPS[guideLang][guideDevice];

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#F1F5FA] pt-[69px] text-slate-900 flex flex-col">
      {/* Strict 3-Zone Top Navigation Header */}
      <header className="fixed inset-x-0 top-0 z-40 h-[69px] border-b border-slate-200/90 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-full w-full max-w-7xl items-center justify-between gap-8 px-4 py-3 sm:px-6 lg:px-8">
          {/* Zone 1: Clean single-line Brand Mark */}
          <a href="/" className="shrink-0">
            <BrandLogo />
          </a>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a
              href="#submit"
              className="hover:text-blue-600 transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              Submit Link
            </a>
            <a
              href="#support"
              className="hover:text-blue-600 transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              Support Guide
            </a>
            <a
              href="#rules"
              className="hover:text-blue-600 transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              Rules
            </a>
            <a
              href="#faq"
              className="hover:text-blue-600 transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              FAQ
            </a>
          </nav>

          {/* Zone 3: Single primary CTA + mobile drawer toggle */}
          <div className="flex items-center gap-3 shrink-0">
            <motion.a
              href="#submit"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.98 }}
              className="hidden lg:inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700 transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              Submit Group
              <ArrowRight className="h-3.5 w-3.5" />
            </motion.a>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:text-slate-900 transition-colors lg:hidden cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile & Tablet Slide-In Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
          >
            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
              className="ml-auto flex h-full w-72 max-w-[85vw] flex-col justify-between border-l border-slate-200 bg-white p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div>
                <div className="flex items-center justify-between border-b border-slate-200 pb-4">
                  <BrandLogo size="sm" />
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    aria-label="Close navigation menu"
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <nav className="mt-5 flex flex-col gap-1 text-sm font-medium">
                  {[
                    { label: 'Submit WhatsApp Link', target: 'submit' },
                    { label: 'Support & Step Guide', target: 'support' },
                    { label: 'How Moderation Works', target: 'highlights' },
                    { label: 'Submission Rules', target: 'rules' },
                    { label: 'FAQ', target: 'faq' },
                  ].map((item) => (
                    <button
                      key={item.target}
                      type="button"
                      onClick={() => scrollToSection(item.target)}
                      className="flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 py-2 text-left text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
                    >
                      <span>{item.label}</span>
                      <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                    </button>
                  ))}
                </nav>
              </div>

              <button
                type="button"
                onClick={() => scrollToSection('submit')}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
              >
                Submit Group Link
                <ArrowRight className="h-4 w-4" />
              </button>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      <main className="flex-1 w-full">
        {/* SECTION 1: TOP DIRECT SUBMISSION DESK + BILINGUAL SUPPORT */}
        <section className="relative overflow-hidden border-b border-slate-200">
          {/* Animated Daylight Architectural Atmosphere */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden bg-gradient-to-br from-[#EAF0FB] via-[#F1F5FA] to-[#E9F2EE]">
            <img
              src="/src/assets/images/hero_community_desk_1797104006537.jpg"
              alt="Person submitting a WhatsApp group link on a smartphone"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover opacity-[0.06]"
            />
            <motion.div
              aria-hidden="true"
              animate={{ x: [0, 32, 0], y: [0, -20, 0], scale: [1, 1.07, 1] }}
              transition={{ duration: 15, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute -left-24 -top-24 h-96 w-96 rounded-full bg-blue-400/18 blur-3xl"
            />
            <motion.div
              aria-hidden="true"
              animate={{ x: [0, -28, 0], y: [0, 22, 0], scale: [1, 1.05, 1] }}
              transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute -bottom-24 right-0 h-96 w-96 rounded-full bg-emerald-400/14 blur-3xl"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-[#F1F5FA]/35 via-[#F1F5FA]/70 to-[#F1F5FA]" />
          </div>

          <div className="relative mx-auto w-full max-w-7xl px-4 pt-6 pb-10 sm:px-6 sm:pt-8 sm:pb-12 lg:px-8 lg:pt-10 lg:pb-14">
            {/* Compact Top Intro — Keeps Submission Box Above the Fold */}
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
              className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold tracking-wide text-blue-700">
                  Mazari Link Zone <span aria-hidden="true">·</span> Direct WhatsApp Group Moderation
                </p>
                <h1
                  className="mt-1.5 font-display font-bold tracking-tight text-slate-900"
                  style={{
                    fontSize: 'clamp(1.75rem, 3.1vw, 2.5rem)',
                    lineHeight: 1.12,
                    textWrap: 'balance',
                  }}
                >
                  Submit Your WhatsApp Group Link
                </h1>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
                  No sign-up required. Paste your official{' '}
                  <span className="font-mono font-medium text-slate-800">chat.whatsapp.com</span>{' '}
                  invite URL below for instant moderation review.
                </p>
              </div>

              <motion.a
                href="#support"
                whileTap={{ scale: 0.97 }}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-2 self-start rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 shadow-xs hover:border-blue-300 hover:text-blue-700 transition-colors lg:hidden"
              >
                <HelpCircle className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                <span>How to Copy Link (EN / اردو)</span>
              </motion.a>
            </motion.div>

            {/* Primary Workspace Grid: Submission Form First on Mobile & Top-Right on Desktop */}
            <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start lg:gap-10">
              {/* Main Submission Form / Cooldown / Blocked */}
              <motion.div
                id="submit"
                initial={{ opacity: 0, y: 18, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.5, delay: 0.08, ease: EASE_OUT_EXPO }}
                className="order-1 min-w-0 scroll-mt-20 lg:order-2 lg:col-span-7"
              >
                <div className="surface-card rounded-2xl p-5 sm:p-8">
                  {loading ? (
                    <div className="space-y-4 py-8">
                      <div className="h-5 w-48 animate-pulse rounded bg-slate-200" />
                      <div className="h-11 w-full animate-pulse rounded-lg bg-slate-200" />
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="h-11 animate-pulse rounded-lg bg-slate-200" />
                        <div className="h-11 animate-pulse rounded-lg bg-slate-200" />
                      </div>
                      <div className="h-12 w-full animate-pulse rounded-lg bg-slate-200" />
                    </div>
                  ) : statusData?.isBlocked ? (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.97 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ duration: 0.25 }}
                      className="flex min-h-[260px] flex-col items-center justify-center text-center"
                    >
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-red-200 bg-red-50 text-red-600">
                        <Ban className="h-6 w-6" />
                      </div>
                      <h2 className="mt-4 text-xl font-semibold text-slate-900">
                        Device Restricted
                      </h2>
                      <p className="mt-2 max-w-sm text-sm text-slate-600">
                        {statusData.blockReason ||
                          'This device has been blocked from submitting links due to policy violations.'}
                      </p>
                    </motion.div>
                  ) : statusData?.inCooldown ? (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
                      className="space-y-6"
                    >
                      <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-5">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-amber-700">
                            24-Hour Limit Active
                          </p>
                          <h2 className="mt-1 text-xl font-bold text-slate-900">
                            Cooldown Timer Running
                          </h2>
                        </div>
                        <motion.div
                          animate={{ scale: [1, 1.05, 1] }}
                          transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-600"
                        >
                          <Lock className="h-5 w-5" />
                        </motion.div>
                      </div>

                      {successInfo && (
                        <motion.div
                          initial={{ opacity: 0, y: -6, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
                          className="rounded-xl border border-emerald-200 bg-emerald-50 p-4"
                        >
                          <div className="flex items-start gap-3">
                            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold text-emerald-900">
                                Link Submitted Successfully
                              </p>
                              <p className="mt-1 text-xs text-emerald-800">
                                Reference ID:{' '}
                                <span className="font-mono font-bold text-slate-900">
                                  {successInfo.referenceCode}
                                </span>
                              </p>
                              <p className="mt-0.5 break-all font-mono text-xs text-emerald-700">
                                {successInfo.canonicalUrl}
                              </p>
                            </div>
                          </div>
                        </motion.div>
                      )}

                      <div className="py-2 text-center">
                        <p className="text-xs font-medium text-slate-500">
                          Next Submission Unlocks In
                        </p>
                        <div className="mt-4 grid grid-cols-3 divide-x divide-slate-200 rounded-xl border border-slate-200 bg-slate-50 sm:mx-auto sm:max-w-xs font-mono tabular-nums">
                          <div className="px-2 py-3.5">
                            <span className="block text-2xl font-bold text-slate-900 sm:text-3xl">
                              {countdown.hours}
                            </span>
                            <span className="mt-0.5 block text-[11px] text-slate-500">Hours</span>
                          </div>
                          <div className="px-2 py-3.5">
                            <span className="block text-2xl font-bold text-slate-900 sm:text-3xl">
                              {countdown.minutes}
                            </span>
                            <span className="mt-0.5 block text-[11px] text-slate-500">Minutes</span>
                          </div>
                          <div className="px-2 py-3.5">
                            <span className="block text-2xl font-bold text-blue-600 sm:text-3xl">
                              {countdown.seconds}
                            </span>
                            <span className="mt-0.5 block text-[11px] text-blue-700">Seconds</span>
                          </div>
                        </div>
                        <p className="mt-4 text-xs text-slate-500">
                          Unlocks at{' '}
                          <span className="font-mono font-medium text-slate-800 tabular-nums">
                            {formatDateTime(statusData.unlocksAt)}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 text-xs text-slate-500">
                        <span>
                          Device ID:{' '}
                          <span className="font-mono font-medium text-slate-700">
                            {statusData.deviceReference}
                          </span>
                        </span>
                        <span className="font-medium text-slate-600">
                          1 link allowed per 24 hours
                        </span>
                      </div>
                    </motion.div>
                  ) : (
                    <form onSubmit={handleSubmit} className="space-y-5">
                      <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-4">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-blue-600">
                            Direct Submission Form
                          </p>
                          <h2 className="mt-0.5 text-lg font-bold text-slate-900 sm:text-xl">
                            Paste Your Group Invite URL
                          </h2>
                        </div>
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-blue-100 bg-blue-50 text-blue-600">
                          <ShieldCheck className="h-5 w-5" />
                        </div>
                      </div>

                      <AnimatePresence mode="wait">
                        {errorMsg && (
                          <motion.div
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.18 }}
                            className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-800"
                          >
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                            <span className="min-w-0 break-words leading-relaxed">{errorMsg}</span>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      <div>
                        <label
                          htmlFor="whatsapp-url"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          WhatsApp Group Invitation Link <span className="text-red-600">*</span>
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
                            className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none transition-colors"
                          />
                          <motion.button
                            type="button"
                            whileHover={{ y: -1 }}
                            whileTap={{ scale: 0.97 }}
                            onClick={handlePasteClipboard}
                            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <ClipboardPaste className="h-3.5 w-3.5" />
                            Paste Link
                          </motion.button>
                        </div>
                        <AnimatePresence mode="wait">
                          {urlPreview && (
                            <motion.div
                              key={urlPreview.valid ? 'valid' : urlPreview.message}
                              initial={{ opacity: 0, y: -4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0 }}
                              transition={{ duration: 0.16 }}
                              className={`mt-2 flex items-start gap-1.5 text-xs font-medium ${
                                urlPreview.valid ? 'text-emerald-700' : 'text-red-600'
                              }`}
                            >
                              {urlPreview.valid ? (
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                              ) : (
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                              )}
                              <span className="break-all leading-relaxed">
                                {urlPreview.valid
                                  ? `Verified format · ${urlPreview.canonical}`
                                  : urlPreview.message}
                              </span>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="min-w-0">
                          <label
                            htmlFor="group-name"
                            className="block text-xs font-semibold text-slate-700"
                          >
                            Group Name <span className="font-normal text-slate-400">(Optional)</span>
                          </label>
                          <input
                            id="group-name"
                            type="text"
                            maxLength={100}
                            value={groupName}
                            onChange={(e) => setGroupName(e.target.value)}
                            placeholder="e.g. Tech Founders Network"
                            className="mt-1.5 min-h-[44px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none transition-colors"
                          />
                        </div>

                        <div className="min-w-0">
                          <label
                            htmlFor="group-category"
                            className="block text-xs font-semibold text-slate-700"
                          >
                            Category <span className="font-normal text-slate-400">(Optional)</span>
                          </label>
                          <select
                            id="group-category"
                            value={category}
                            onChange={(e) => setCategory(e.target.value)}
                            className="mt-1.5 min-h-[44px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none transition-colors"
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
                        <div className="border-t border-slate-200 pt-4">
                          <p className="mb-2 text-xs font-medium text-slate-600">
                            Human Verification
                          </p>
                          <div ref={turnstileRef} />
                        </div>
                      )}

                      <motion.button
                        type="submit"
                        disabled={submitting}
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.985 }}
                        className="group flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700 disabled:opacity-60 transition-colors duration-150 cursor-pointer"
                      >
                        {submitting ? (
                          <>
                            <RefreshCw className="h-4 w-4 animate-spin" />
                            <span>Validating & Submitting...</span>
                          </>
                        ) : (
                          <>
                            <span>Submit WhatsApp Group Link</span>
                            <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                          </>
                        )}
                      </motion.button>
                    </form>
                  )}
                </div>
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <a
                    href="https://whatsapp.com/channel/0029VbEkCO9KLaHi1qysbw3c"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Join Backup Channel"
                    className="inline-flex min-h-12 items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:border-blue-300 hover:text-blue-700"
                  >
                    <span>Backup Channel</span>
                    <span className="text-blue-600">Join Now</span>
                  </a>
                  <a
                    href="https://whatsapp.com/channel/0029Vb6GUj8BPzjOWNfnhm1B"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Follow Mazari MD Bot Channel"
                    className="inline-flex min-h-12 items-center justify-between gap-3 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700"
                  >
                    <span>Mazari MD Bot Channel</span>
                    <span>Follow Now</span>
                  </a>
                </div>
              </motion.div>

              {/* Visitor Support & Bilingual Step-by-Step Guide (Left on Desktop, Below Form on Mobile) */}
              <motion.div
                id="support"
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.14, ease: EASE_OUT_EXPO }}
                className="order-2 min-w-0 scroll-mt-20 lg:order-1 lg:col-span-5"
              >
                <div className="surface-card overflow-hidden rounded-2xl">
                  <div className="border-b border-slate-200 p-5 sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-blue-600">Visitor Support Guide</p>
                        <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-900">
                          How to Copy Your Group Link
                        </h2>
                      </div>

                      {/* Bilingual Language Toggle */}
                      <div
                        role="group"
                        aria-label="Guide language"
                        className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-1"
                      >
                        <button
                          type="button"
                          onClick={() => setGuideLang('en')}
                          className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            guideLang === 'en'
                              ? 'bg-blue-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          English
                        </button>
                        <button
                          type="button"
                          onClick={() => setGuideLang('ur')}
                          className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            guideLang === 'ur'
                              ? 'bg-blue-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          اردو رہنمائی
                        </button>
                      </div>
                    </div>

                    {/* Device Toggle */}
                    <div className="mt-4 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setGuideDevice('mobile')}
                        className={`inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          guideDevice === 'mobile'
                            ? 'border-blue-200 bg-blue-50 text-blue-800'
                            : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Smartphone className="h-3.5 w-3.5 shrink-0" />
                        <span>{guideLang === 'ur' ? 'موبائل ایپ' : 'Phone App'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setGuideDevice('desktop')}
                        className={`inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          guideDevice === 'desktop'
                            ? 'border-blue-200 bg-blue-50 text-blue-800'
                            : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Monitor className="h-3.5 w-3.5 shrink-0" />
                        <span>{guideLang === 'ur' ? 'کمپیوٹر / ویب' : 'Desktop / Web'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Animated Step-by-Step Hairline List */}
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={`${guideLang}-${guideDevice}`}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                      dir={guideLang === 'ur' ? 'rtl' : 'ltr'}
                      className="divide-y divide-slate-200"
                    >
                      {currentSupportSteps.map((item, idx) => (
                        <motion.div
                          key={item.step}
                          initial={{ opacity: 0, x: guideLang === 'ur' ? 8 : -8 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ duration: 0.22, delay: idx * 0.05, ease: EASE_OUT_EXPO }}
                          className="flex gap-3.5 p-5 sm:px-6"
                        >
                          <span className="font-mono text-xs font-bold text-blue-600 tabular-nums pt-0.5 shrink-0">
                            {item.step}
                          </span>
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold text-slate-900">{item.title}</h3>
                            <p className="mt-1 text-xs leading-relaxed text-slate-600">
                              {item.detail}
                            </p>
                          </div>
                        </motion.div>
                      ))}
                    </motion.div>
                  </AnimatePresence>

                  {/* Accepted vs Blocked Guidance */}
                  <div
                    dir={guideLang === 'ur' ? 'rtl' : 'ltr'}
                    className="border-t border-slate-200 bg-slate-50 p-5 text-xs sm:px-6 space-y-2.5"
                  >
                    <p className="font-semibold text-slate-800">
                      {guideLang === 'ur'
                        ? 'کس قسم کا لنک قبول کیا جاتا ہے؟'
                        : 'Which link formats are accepted?'}
                    </p>
                    <div className="flex items-start gap-2 text-emerald-700">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <span className="text-slate-700">
                        {guideLang === 'ur' ? 'صرف گروپ لنک: ' : 'Official Group Invite: '}
                        <span dir="ltr" className="font-mono font-semibold text-slate-900">
                          https://chat.whatsapp.com/...
                        </span>
                      </span>
                    </div>
                    <div className="flex items-start gap-2 text-red-600">
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="text-slate-600">
                        {guideLang === 'ur'
                          ? 'چینل لنکس، ذاتی wa.me نمبر یا شارٹ لنکس قبول نہیں کیے جاتے۔'
                          : 'WhatsApp Channels, personal wa.me links, and link shorteners are blocked.'}
                      </span>
                    </div>
                  </div>
                </div>
              </motion.div>
            </div>
          </div>
        </section>

        {/* SECTION 2: MODERATION HIGHLIGHTS & EDITORIAL SHOWCASE */}
        <section id="highlights" className="border-b border-slate-200 scroll-mt-20">
          <div className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8 lg:py-20">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-stretch lg:gap-10">
              <div className="min-w-0 lg:col-span-7 flex flex-col justify-between">
                <div className="surface-card grid grid-cols-1 divide-y divide-slate-200 rounded-2xl h-full overflow-hidden">
                  {[
                    {
                      num: '01 · Zero Login Barrier',
                      tone: 'text-emerald-600',
                      title: 'Submit without an account',
                      desc: 'Works directly on mobile and desktop browsers with no passwords or OTP codes.',
                    },
                    {
                      num: '02 · 24-Hour Fair Queue',
                      tone: 'text-blue-600',
                      title: 'One link per device daily',
                      desc: 'Server-enforced cooldown keeps the moderation queue responsive and spam-free.',
                    },
                    {
                      num: '03 · Instant Reference Receipt',
                      tone: 'text-indigo-600',
                      title: 'Clean, direct moderation queue',
                      desc: 'Every valid WhatsApp group invite receives a unique Reference ID and enters review immediately.',
                    },
                  ].map((item, idx) => (
                    <motion.div
                      key={item.num}
                      initial={{ opacity: 0, y: 12 }}
                      whileInView={{ opacity: 1, y: 0 }}
                      viewport={{ once: true, amount: 0.25 }}
                      transition={{ duration: 0.35, delay: idx * 0.08, ease: EASE_OUT_EXPO }}
                      whileHover={{ x: 4 }}
                      className="p-5 sm:p-6 transition-colors hover:bg-slate-50/70"
                    >
                      <p className={`font-mono text-xs font-semibold ${item.tone}`}>{item.num}</p>
                      <p className="mt-1.5 text-base font-semibold text-slate-900">{item.title}</p>
                      <p className="mt-1 text-sm leading-relaxed text-slate-600">{item.desc}</p>
                    </motion.div>
                  ))}
                </div>
              </div>

              <motion.div
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
                className="min-w-0 lg:col-span-5"
              >
                <div className="group surface-card relative h-full min-h-[260px] overflow-hidden rounded-2xl bg-slate-900">
                  <img
                    src="/src/assets/images/workflow_moderation_desk_1797104008871.jpg"
                    alt="Community moderator reviewing group links at a workspace desk"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-900/30 to-transparent" />
                  <div className="absolute inset-x-0 bottom-0 p-5 sm:p-6">
                    <p className="text-xs font-medium text-blue-200">
                      Human Moderation <span aria-hidden="true">·</span> Zero Duplicates
                    </p>
                    <p className="mt-1 text-sm font-semibold text-white">
                      Every link is checked, sanitized, and queued cleanly for the owner.
                    </p>
                  </div>
                </div>
              </motion.div>
            </div>
          </div>
        </section>

        {/* SECTION 3: PLATFORM RULES & MODERATION ARCHITECTURE */}
        <section id="rules" className="border-b border-slate-200 bg-white/60 scroll-mt-20">
          <div className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8 lg:py-20">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-stretch lg:gap-12">
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.18 }}
                transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
                className="min-w-0 lg:col-span-6"
              >
                <p className="text-xs font-semibold text-blue-600">Fair-Use Policy & Trust</p>
                <h2
                  className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
                  style={{ textWrap: 'balance' }}
                >
                  Built for Clean, Reliable Group Moderation
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-slate-600">
                  Instead of messy open forms flooded with broken or repeated links, Mazari Link
                  Zone enforces strict server checks on every submission so genuine communities get
                  reviewed quickly.
                </p>

                <div className="mt-8 divide-y divide-slate-200 border-y border-slate-200">
                  {[
                    {
                      num: '01. 24-Hour Device Cooldown',
                      tone: 'text-blue-600',
                      title: 'One Submission Per Device Daily',
                      desc: 'Refreshing or reopening your browser keeps the exact remaining countdown until your next slot opens.',
                    },
                    {
                      num: '02. Official Group Links Only',
                      tone: 'text-emerald-600',
                      title: 'Automatic Verification & Duplicate Guard',
                      desc: 'Only official chat.whatsapp.com group invite codes are accepted. Tracking query strings are stripped and duplicate invite codes are blocked automatically.',
                    },
                    {
                      num: '03. Permanent Review Queue',
                      tone: 'text-indigo-600',
                      title: 'Instant Reference ID & Sanitized Intake',
                      desc: 'Every valid submission receives a unique Reference ID and enters the owner queue immediately.',
                    },
                  ].map((rule, idx) => (
                    <motion.div
                      key={rule.num}
                      initial={{ opacity: 0, x: -10 }}
                      whileInView={{ opacity: 1, x: 0 }}
                      viewport={{ once: true, amount: 0.3 }}
                      transition={{ duration: 0.35, delay: idx * 0.08, ease: EASE_OUT_EXPO }}
                      className="py-5"
                    >
                      <p className={`font-mono text-xs font-semibold ${rule.tone}`}>{rule.num}</p>
                      <h3 className="mt-1.5 text-base font-semibold text-slate-900">
                        {rule.title}
                      </h3>
                      <p className="mt-1 text-sm leading-relaxed text-slate-600">{rule.desc}</p>
                    </motion.div>
                  ))}
                </div>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.45, delay: 0.1, ease: EASE_OUT_EXPO }}
                className="min-w-0 lg:col-span-6"
              >
                <div className="group surface-card relative h-full min-h-[300px] overflow-hidden rounded-2xl bg-slate-900">
                  <img
                    src="/src/assets/images/security_trust_studio_1797104008064.jpg"
                    alt="Precision-milled dark steel architectural security blocks"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-900/30 to-transparent" />
                  <div className="absolute inset-x-0 bottom-0 p-6">
                    <p className="text-xs font-medium text-blue-200">
                      Signed Device Tokens <span aria-hidden="true">·</span> Edge Rate Limiting
                    </p>
                    <p className="mt-1 text-sm font-semibold text-white">
                      Zero login friction for visitors, strict spam defense underneath.
                    </p>
                  </div>
                </div>
              </motion.div>
            </div>
          </div>
        </section>

        {/* SECTION 4: FREQUENTLY ASKED QUESTIONS */}
        <section id="faq" className="border-b border-slate-200 scroll-mt-20">
          <div className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8 lg:py-20">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.4, ease: EASE_OUT_EXPO }}
              className="text-center"
            >
              <p className="text-xs font-semibold text-blue-600">Help & Answers</p>
              <h2
                className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
                style={{ textWrap: 'balance' }}
              >
                Frequently Asked Questions
              </h2>
              <p className="mt-2 text-sm text-slate-600">
                Everything you need to know about copying and submitting your WhatsApp group link.
              </p>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.15 }}
              transition={{ duration: 0.45, delay: 0.08, ease: EASE_OUT_EXPO }}
              className="surface-card mt-8 divide-y divide-slate-200 overflow-hidden rounded-2xl"
            >
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaqIdx === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className="flex min-h-[56px] w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <span className="min-w-0">{item.q}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ${
                          isOpen ? 'rotate-180 text-blue-600' : ''
                        }`}
                      />
                    </button>
                    <AnimatePresence initial={false}>
                      {isOpen && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                          className="overflow-hidden"
                        >
                          <p className="border-t border-slate-200 bg-slate-50 px-5 py-4 text-sm leading-relaxed text-slate-600">
                            {item.a}
                          </p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </motion.div>
          </div>
        </section>
      </main>

      {/* QUIET EDITORIAL FOOTER */}
      <footer className="bg-white">
        <div className="mx-auto w-full max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-8 border-b border-slate-200 pb-8 md:flex-row md:items-center">
            <div>
              <BrandLogo subtitle="WhatsApp Group Link Intake Platform" />
              <p className="mt-3 max-w-sm text-xs leading-relaxed text-slate-500">
                Direct, login-free WhatsApp group invitation submissions with server-enforced
                24-hour cooldowns and owner moderation.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-6 text-xs font-medium text-slate-600">
              <a href="#submit" className="hover:text-blue-600 transition-colors whitespace-nowrap">
                Submit Link
              </a>
              <a href="#support" className="hover:text-blue-600 transition-colors whitespace-nowrap">
                Support Guide
              </a>
              <a href="#rules" className="hover:text-blue-600 transition-colors whitespace-nowrap">
                Rules
              </a>
              <a href="#faq" className="hover:text-blue-600 transition-colors whitespace-nowrap">
                FAQ
              </a>
            </div>
          </div>

          <div className="mt-6 flex flex-col items-center justify-between gap-2 text-center text-xs text-slate-500 sm:flex-row sm:text-left">
            <p>© {new Date().getFullYear()} Mazari Link Zone. All rights reserved.</p>
            <p>Verified WhatsApp Group Moderation</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
