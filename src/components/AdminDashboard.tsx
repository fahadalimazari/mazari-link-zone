import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Ban,
  BarChart3,
  Bell,
  Check,
  CheckCircle2,
  ClipboardCheck,
  ClipboardPaste,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  History,
  Inbox,
  KeyRound,
  Lock,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  UploadCloud,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { apiFetch, clearAdminAuthToken, setAdminAuthToken } from '../lib/api';
import { playNotificationChime } from '../lib/sound';
import AdminPerformance from './AdminPerformance';
import type {
  AdminDeviceRecord,
  AdminPermissions,
  AdminSubmissionRecord,
  AdminTeamMember,
  AdminUser,
  AnalyticsResponse,
  AuditLogRecord,
} from '../types';
import AdminCharts from './AdminCharts';
import BrandLogo from './BrandLogo';

interface AdminDashboardProps {
  admin: AdminUser;
  onAdminUpdated: (admin: AdminUser) => void;
  onLogout: () => void;
  onBackPublic: () => void;
}

type AdminSection =
  | 'overview'
  | 'upload'
  | 'active'
  | 'copied'
  | 'history'
  | 'devices'
  | 'audit'
  | 'team'
  | 'performance'
  | 'settings';

const ADMIN_SECTIONS: AdminSection[] = [
  'overview',
  'upload',
  'active',
  'copied',
  'history',
  'devices',
  'audit',
  'team',
  'performance',
  'settings',
];

function isSuperAdminPath(pathname: string) {
  return pathname === '/superadmin' || pathname.startsWith('/superadmin/');
}

function getAdminSectionFromPathname(pathname: string, role: AdminUser['role']): AdminSection {
  const section = pathname.split('/')[2] as AdminSection | undefined;
  if (!section || !ADMIN_SECTIONS.includes(section)) return 'overview';
  if (
    (section === 'team' || section === 'performance') &&
    (role !== 'super_admin' || !isSuperAdminPath(pathname))
  ) {
    return 'overview';
  }
  return section;
}

function getAdminIdentity(name: string | null, email: string | null) {
  if (name && email) return `${name} (${email})`;
  return name || email || 'Unknown';
}

const DEFAULT_NEW_ADMIN_PERMS: AdminPermissions = {
  canOpenLinks: false,
  canReview: true,
  canUpload: false,
  canDelete: false,
  canManageDevices: false,
  canExport: false,
  canViewAudit: false,
};

const PERMISSION_OPTIONS: Array<{
  key: keyof AdminPermissions;
  label: string;
  description: string;
  highlight?: boolean;
}> = [
  {
    key: 'canOpenLinks',
    label: 'Open & Copy WhatsApp Links',
    description: 'View full invite URLs, open WhatsApp links, and Copy-to-Approve.',
    highlight: true,
  },
  {
    key: 'canReview',
    label: 'Approve & Reject Links',
    description: 'Manually approve pending links or reject with a reason.',
  },
  {
    key: 'canUpload',
    label: 'Create & Upload Links',
    description: 'Add single links or bulk import WhatsApp links.',
  },
  {
    key: 'canDelete',
    label: 'Soft-Delete Records',
    description: 'Archive submissions out of the active queue.',
  },
  {
    key: 'canManageDevices',
    label: 'Manage Devices & Cooldowns',
    description: 'Reset 24h device cooldowns and block/unblock devices.',
  },
  {
    key: 'canExport',
    label: 'Export CSV & JSON',
    description: 'Download submission records (requires link access).',
  },
  {
    key: 'canViewAudit',
    label: 'View Audit Trail',
    description: 'Inspect permanent activity and security logs.',
  },
];

interface AdminNotification {
  id: string;
  referenceCode: string;
  groupName: string;
  category: string | null;
  canonicalUrl: string;
  arrivedAt: string;
  read: boolean;
}

function AnimatedCounter({ value }: { value: number }) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const start = prevRef.current;
    const end = value;
    if (start === end) return;
    const duration = 350;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(start + (end - start) * eased));
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        prevRef.current = end;
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  return <>{display}</>;
}

function formatExactDateTime(iso: string | null) {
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

function getDeviceCooldownText(device: AdminDeviceRecord) {
  if (!device.last_submitted_at) return 'Ready';
  const lastMs = Date.parse(device.last_submitted_at);
  const resetMs = device.cooldown_reset_at ? Date.parse(device.cooldown_reset_at) : 0;
  if (resetMs >= lastMs) return 'Reset by Admin';
  const remainingMs = lastMs + 24 * 60 * 60 * 1000 - Date.now();
  if (remainingMs <= 0) return 'Ready';
  const hrs = Math.floor(remainingMs / 3600000);
  const mins = Math.floor((remainingMs % 3600000) / 60000);
  return `${hrs}h ${mins}m left`;
}

function StatusCell({ item }: { item: AdminSubmissionRecord }) {
  if (item.status === 'deleted') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
        <Trash2 className="h-3.5 w-3.5" />
        Deleted
      </span>
    );
  }
  if (item.status === 'approved' && item.copied_at) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
        <CheckCircle2 className="h-3.5 w-3.5 text-blue-600" />
        Approved · Copied
      </span>
    );
  }
  if (item.status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
        Approved
      </span>
    );
  }
  if (item.status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700">
        <XCircle className="h-3.5 w-3.5 text-red-600" />
        Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
      <Clock className="h-3.5 w-3.5 text-amber-600" />
      Pending
    </span>
  );
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function formatShareMessage(link: string): string {
  return `🔗 *MAZARI LINK ZONE*

🌐 *LINK:*
${link}

🔗 *SUBMIT YOUR LINK*
https://mazari-link-zone.vercel.app/

⚡ *MAZARI MD BOT*
https://mazari-bot-pair.vercel.app/`;
}

export default function AdminDashboard({
  admin,
  onAdminUpdated,
  onLogout,
  onBackPublic,
}: AdminDashboardProps) {
  const [isSuperAdminRoute, setIsSuperAdminRoute] = useState(
    () => admin.role === 'super_admin' && isSuperAdminPath(window.location.pathname)
  );
  const isSuperAdmin = admin.role === 'super_admin' && isSuperAdminRoute;
  const [section, setSection] = useState<AdminSection>(() =>
    getAdminSectionFromPathname(window.location.pathname, admin.role)
  );
  const sectionRef = useRef<AdminSection>(section);
  sectionRef.current = section;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [syncStatus, setSyncStatus] = useState<'active' | 'paused' | 'error'>(() =>
    typeof document !== 'undefined' && document.visibilityState === 'hidden' ? 'paused' : 'active'
  );
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifContainerRef = useRef<HTMLDivElement | null>(null);
  const seededInitialNotifsRef = useRef(false);
  const knownSubmissionIdsRef = useRef<Set<number>>(new Set());
  const lastPollAtRef = useRef(0);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [copyBusyId, setCopyBusyId] = useState<number | null>(null);

  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);

  const [submissions, setSubmissions] = useState<AdminSubmissionRecord[]>([]);
  const [submissionsLoading, setSubmissionsLoading] = useState(true);
  const [subTotal, setSubTotal] = useState(0);
  const [subPage, setSubPage] = useState(1);
  const [subTotalPages, setSubTotalPages] = useState(1);
  const [subSearch, setSubSearch] = useState('');
  const [subStatusFilter, setSubStatusFilter] = useState('all');
  const [subCategory, setSubCategory] = useState('all');

  const [devices, setDevices] = useState<AdminDeviceRecord[]>([]);
  const [deviceSearch, setDeviceSearch] = useState('');

  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [expandedAuditId, setExpandedAuditId] = useState<number | null>(null);

  const [rejectTarget, setRejectTarget] = useState<AdminSubmissionRecord | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<AdminSubmissionRecord | null>(null);

  const [profileEmail, setProfileEmail] = useState(admin.email);
  const [profileName, setProfileName] = useState(admin.displayName);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [profileStatus, setProfileStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const [singleUrl, setSingleUrl] = useState('');
  const [singleTitle, setSingleTitle] = useState('');
  const [singleCategory, setSingleCategory] = useState('Homework & Assignments');
  const [singleStatusChoice, setSingleStatusChoice] = useState<'pending' | 'approved'>('pending');
  const [singleBusy, setSingleBusy] = useState(false);

  const [bulkText, setBulkText] = useState('');
  const [bulkCategory, setBulkCategory] = useState('Homework & Assignments');
  const [bulkBusy, setBulkBusy] = useState(false);
  const bulkFileInputRef = useRef<HTMLInputElement | null>(null);

  const [uploadResult, setUploadResult] = useState<{
    created: AdminSubmissionRecord[];
    skipped: Array<{ url: string; reason: string }>;
    error?: string;
  } | null>(null);

  const [teamMembers, setTeamMembers] = useState<AdminTeamMember[]>([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamCreateBusy, setTeamCreateBusy] = useState(false);
  const [teamBusyId, setTeamBusyId] = useState<number | null>(null);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [teamFormName, setTeamFormName] = useState('');
  const [teamFormEmail, setTeamFormEmail] = useState('');
  const [teamFormPassword, setTeamFormPassword] = useState('');
  const [teamFormShowPassword, setTeamFormShowPassword] = useState(false);
  const [teamFormPerms, setTeamFormPerms] = useState<AdminPermissions>(DEFAULT_NEW_ADMIN_PERMS);
  const [resetPwTarget, setResetPwTarget] = useState<AdminTeamMember | null>(null);
  const [resetPwValue, setResetPwValue] = useState('');
  const [resetPwShow, setResetPwShow] = useState(false);
  const [resetPwBusy, setResetPwBusy] = useState(false);
  const [removeAdminTarget, setRemoveAdminTarget] = useState<AdminTeamMember | null>(null);

  const canOpenLinks = isSuperAdmin || Boolean(admin.permissions?.canOpenLinks);
  const canReview = isSuperAdmin || Boolean(admin.permissions?.canReview);
  const canUpload = isSuperAdmin || Boolean(admin.permissions?.canUpload);
  const canDelete = isSuperAdmin || Boolean(admin.permissions?.canDelete);
  const canManageDevices = isSuperAdmin || Boolean(admin.permissions?.canManageDevices);
  const canExport = isSuperAdmin || Boolean(admin.permissions?.canExport);
  const canViewAudit = isSuperAdmin || Boolean(admin.permissions?.canViewAudit);

  const tzOffset = useMemo(() => new Date().getTimezoneOffset(), []);

  useEffect(() => {
    setProfileEmail(admin.email);
    setProfileName(admin.displayName);
  }, [admin]);

  useEffect(() => {
    const syncSectionFromPath = () => {
      const pathname = window.location.pathname;
      const requestedPathSection = pathname.split('/')[2];
      const isCurrentSuperAdminRoute =
        admin.role === 'super_admin' && isSuperAdminPath(pathname);
      const nextSection = getAdminSectionFromPathname(pathname, admin.role);
      if (
        !isCurrentSuperAdminRoute &&
        (isSuperAdminPath(pathname) ||
          requestedPathSection === 'team' ||
          requestedPathSection === 'performance')
      ) {
        window.history.replaceState({}, '', '/admin');
      }
      setIsSuperAdminRoute(isCurrentSuperAdminRoute);
      setSection(nextSection);
      setSubPage(1);
    };

    syncSectionFromPath();
    window.addEventListener('popstate', syncSectionFromPath);
    return () => window.removeEventListener('popstate', syncSectionFromPath);
  }, [admin.role]);

  useEffect(() => {
    if (!notifOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [notifOpen]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 4500);
  }, []);

  const navigateToSection = (nextSection: AdminSection) => {
    if ((nextSection === 'team' || nextSection === 'performance') && !isSuperAdmin) return;
    const currentPath = window.location.pathname;
    const routeBase =
      isSuperAdminPath(currentPath)
        ? '/superadmin'
        : '/admin';
    const nextPath = nextSection === 'overview' ? routeBase : `${routeBase}/${nextSection}`;
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setSection(nextSection);
    setSubPage(1);
  };

  const effectiveStatusParam = useMemo(() => {
    if (section === 'overview' || section === 'active') return 'active';
    if (section === 'copied') return 'copied';
    if (section === 'history') return subStatusFilter;
    return 'active';
  }, [section, subStatusFilter]);

  const fetchAnalytics = useCallback(async () => {
    const params = new URLSearchParams({ tzOffsetMinutes: String(tzOffset) });
    const res = await apiFetch(`/api/admin/analytics?${params.toString()}`);
    if (res.status === 401) {
      onLogout();
      return;
    }
    if (res.ok) {
      setAnalytics((await res.json()) as AnalyticsResponse);
    }
    setAnalyticsLoading(false);
  }, [tzOffset, onLogout]);

  const fetchSubmissions = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setSubmissionsLoading(true);
      }
      const params = new URLSearchParams({
        page: String(subPage),
        limit: '25',
        status: effectiveStatusParam,
        category: subCategory,
      });
      if (subSearch.trim()) params.set('search', subSearch.trim());

      try {
        const res = await apiFetch(`/api/admin/submissions?${params.toString()}`);
        if (res.status === 401) {
          onLogout();
          return;
        }
        if (res.ok) {
          const data = await res.json();
          const items = (data.items || []) as AdminSubmissionRecord[];
          setSubmissions(items);
          setSubTotal(data.total || 0);
          setSubTotalPages(data.totalPages || 1);

          if (!seededInitialNotifsRef.current && effectiveStatusParam === 'active') {
            seededInitialNotifsRef.current = true;
            for (const item of items) {
              knownSubmissionIdsRef.current.add(item.id);
            }
            const pendingNotifs: AdminNotification[] = items
              .filter((item) => item.status === 'pending')
              .slice(0, 12)
              .map((item) => ({
                id: `seed-${item.id}`,
                referenceCode: item.reference_code,
                groupName: item.group_name || 'WhatsApp Group',
                category: item.category,
                canonicalUrl: item.canonical_url,
                arrivedAt: item.submitted_at,
                read: false,
              }));
            if (pendingNotifs.length > 0) {
              setNotifications(pendingNotifs);
            }
          }
        }
      } finally {
        if (!options?.silent) {
          setSubmissionsLoading(false);
        }
      }
    },
    [subPage, effectiveStatusParam, subCategory, subSearch, onLogout]
  );

  const fetchDevices = useCallback(async () => {
    if (!canManageDevices) return;
    const params = new URLSearchParams();
    if (deviceSearch.trim()) params.set('search', deviceSearch.trim());
    const res = await apiFetch(`/api/admin/devices?${params.toString()}`);
    if (res.status === 401) {
      onLogout();
      return;
    }
    if (res.ok) {
      const data = await res.json();
      setDevices(data.devices || []);
    }
  }, [canManageDevices, deviceSearch, onLogout]);

  const fetchAuditLogs = useCallback(async () => {
    if (!canViewAudit) return;
    const params = new URLSearchParams();
    if (auditSearch.trim()) params.set('search', auditSearch.trim());
    const res = await apiFetch(`/api/admin/audit-logs?${params.toString()}`);
    if (res.status === 401) {
      onLogout();
      return;
    }
    if (res.ok) {
      const data = await res.json();
      setAuditLogs(data.items || []);
    }
  }, [canViewAudit, auditSearch, onLogout]);

  const fetchTeamMembers = useCallback(async () => {
    if (!isSuperAdmin) return;
    setTeamLoading(true);
    try {
      const res = await apiFetch('/api/admin/team');
      if (res.status === 401) {
        onLogout();
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as { members?: AdminTeamMember[] };
        setTeamMembers(data.members || []);
      }
    } finally {
      setTeamLoading(false);
    }
  }, [isSuperAdmin, onLogout]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  useEffect(() => {
    if (['overview', 'active', 'copied', 'history'].includes(section)) {
      fetchSubmissions();
    }
  }, [section, fetchSubmissions]);

  useEffect(() => {
    if (section === 'devices' && canManageDevices) fetchDevices();
    if (section === 'audit' && canViewAudit) fetchAuditLogs();
    if (section === 'team' && isSuperAdmin) fetchTeamMembers();
  }, [
    section,
    canManageDevices,
    canViewAudit,
    isSuperAdmin,
    fetchDevices,
    fetchAuditLogs,
    fetchTeamMembers,
  ]);

  const pollForUpdates = useCallback(
    async (force = false) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        setSyncStatus('paused');
        return;
      }

      const now = Date.now();
      if (!force && now - lastPollAtRef.current < 1500) {
        return;
      }
      lastPollAtRef.current = now;

      try {
        const res = await apiFetch('/api/admin/submissions?page=1&limit=25&status=active&category=all');
        if (res.status === 401) {
          onLogout();
          return;
        }
        if (!res.ok) {
          setSyncStatus('error');
          return;
        }

        const data = await res.json();
        const activeItems = (data.items || []) as AdminSubmissionRecord[];
        setSyncStatus('active');

        if (!seededInitialNotifsRef.current) {
          seededInitialNotifsRef.current = true;
          for (const item of activeItems) {
            knownSubmissionIdsRef.current.add(item.id);
          }
          const initialNotifs: AdminNotification[] = activeItems
            .filter((item) => item.status === 'pending')
            .slice(0, 12)
            .map((item) => ({
              id: `seed-${item.id}`,
              referenceCode: item.reference_code,
              groupName: item.group_name || 'WhatsApp Group',
              category: item.category,
              canonicalUrl: item.canonical_url,
              arrivedAt: item.submitted_at,
              read: false,
            }));
          if (initialNotifs.length > 0) {
            setNotifications(initialNotifs);
          }
        } else {
          const newlyArrived = activeItems.filter(
            (item) => !knownSubmissionIdsRef.current.has(item.id)
          );
          for (const item of activeItems) {
            knownSubmissionIdsRef.current.add(item.id);
          }

          if (newlyArrived.length > 0) {
            if (soundEnabledRef.current) {
              playNotificationChime();
            }
            const first = newlyArrived[0];
            showToast(
              newlyArrived.length === 1
                ? `New WhatsApp link arrived (${first.reference_code})`
                : `${newlyArrived.length} new WhatsApp links arrived`
            );

            setNotifications((prev) => {
              const incoming: AdminNotification[] = newlyArrived.map((sub) => ({
                id: `poll-${sub.id}-${Date.now()}`,
                referenceCode: sub.reference_code,
                groupName: sub.group_name || 'WhatsApp Group',
                category: sub.category,
                canonicalUrl: sub.canonical_url,
                arrivedAt: sub.submitted_at,
                read: false,
              }));
              const incomingCodes = new Set(incoming.map((n) => n.referenceCode));
              return [...incoming, ...prev.filter((n) => !incomingCodes.has(n.referenceCode))].slice(
                0,
                25
              );
            });
          }
        }

        await fetchAnalytics();
        if (['overview', 'active', 'copied', 'history'].includes(sectionRef.current)) {
          await fetchSubmissions({ silent: true });
        } else if (sectionRef.current === 'devices' && canManageDevices) {
          await fetchDevices();
        }
      } catch {
        setSyncStatus('error');
      }
    },
    [fetchAnalytics, fetchSubmissions, fetchDevices, canManageDevices, onLogout, showToast]
  );

  // Visibility-aware smart HTTP polling every 8s while tab is active (Workers-compatible)
  useEffect(() => {
    let pollTimer: number | null = null;

    const stopPolling = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startPolling = () => {
      stopPolling();
      if (document.visibilityState === 'hidden') {
        setSyncStatus('paused');
        return;
      }
      setSyncStatus('active');
      pollTimer = window.setInterval(() => {
        void pollForUpdates(false);
      }, 8000);
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'hidden') {
        stopPolling();
        setSyncStatus('paused');
      } else {
        startPolling();
        void pollForUpdates(false);
      }
    };

    startPolling();
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [pollForUpdates]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  // Special Copy -> Auto-Approve + Auto-Remove from Active Queue
  const handleCopyLink = async (item: AdminSubmissionRecord) => {
    if (!canOpenLinks) {
      showToast('Link access is disabled for your account by the Super Admin.');
      return;
    }
    const alreadyCopied = Boolean(item.copied_at);
    const copiedOk = await copyTextToClipboard(formatShareMessage(item.canonical_url));
    if (!copiedOk) {
      showToast('Clipboard copy failed. Please allow clipboard permission.');
      return;
    }

    setCopiedId(item.id);
    window.setTimeout(() => setCopiedId((c) => (c === item.id ? null : c)), 1500);

    if (alreadyCopied) {
      showToast(`Link re-copied (${item.reference_code})`);
      return;
    }

    setCopyBusyId(item.id);
    try {
      const res = await apiFetch(`/api/admin/submissions/${item.id}/copy`, {
        method: 'POST',
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      if (res.ok) {
        const resData = (await res.json()) as { submission?: AdminSubmissionRecord };
        if (section === 'active' || section === 'overview') {
          setSubmissions((prev) => prev.filter((s) => s.id !== item.id));
        }
        setUploadResult((prev) =>
          prev
            ? {
                ...prev,
                created: prev.created.map((c) =>
                  c.id === item.id
                    ? resData.submission || { ...c, status: 'approved', copied_at: new Date().toISOString() }
                    : c
                ),
              }
            : null
        );
        setNotifications((prev) =>
          prev.map((n) =>
            n.referenceCode === item.reference_code ? { ...n, read: true } : n
          )
        );
        showToast(`Copied, Approved & moved ${item.reference_code} to Copied History`);
        await fetchAnalytics();
        if (section !== 'active' && section !== 'overview') {
          await fetchSubmissions();
        }
      } else {
        const data = await res.json();
        showToast(data.error || 'Could not update copied status.');
      }
    } finally {
      setCopyBusyId(null);
    }
  };

  const handleApprove = async (item: AdminSubmissionRecord) => {
    const res = await apiFetch(`/api/admin/submissions/${item.id}/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    });
    if (res.status === 401) {
      onLogout();
      return;
    }
    if (res.ok) {
      setNotifications((prev) =>
        prev.map((n) =>
          n.referenceCode === item.reference_code ? { ...n, read: true } : n
        )
      );
      showToast(`Approved ${item.reference_code}`);
      fetchAnalytics();
      fetchSubmissions();
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    const res = await apiFetch(`/api/admin/submissions/${rejectTarget.id}/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'rejected',
        rejectionReason: rejectionReason.trim(),
      }),
    });
    if (res.status === 401) {
      onLogout();
      return;
    }
    if (res.ok) {
      setNotifications((prev) =>
        prev.map((n) =>
          n.referenceCode === rejectTarget.reference_code ? { ...n, read: true } : n
        )
      );
      showToast(`Rejected ${rejectTarget.reference_code}`);
      setRejectTarget(null);
      setRejectionReason('');
      fetchAnalytics();
      fetchSubmissions();
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const res = await apiFetch(`/api/admin/submissions/${deleteTarget.id}`, {
      method: 'DELETE',
    });
    if (res.status === 401) {
      onLogout();
      return;
    }
    if (res.ok) {
      setSubmissions((prev) => prev.filter((s) => s.id !== deleteTarget.id));
      showToast(`Removed ${deleteTarget.reference_code} (preserved in history)`);
      setDeleteTarget(null);
      fetchAnalytics();
      fetchSubmissions();
    }
  };

  const handleExport = async (format: 'csv' | 'json') => {
    const params = new URLSearchParams({
      format,
      status: effectiveStatusParam,
      category: subCategory,
    });
    if (subSearch.trim()) params.set('search', subSearch.trim());
    try {
      const res = await apiFetch(`/api/admin/submissions/export?${params.toString()}`);
      if (res.status === 401) {
        onLogout();
        return;
      }
      if (!res.ok) {
        showToast('Export failed. Please try again.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mazari-submissions-history.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      showToast('Export failed due to a network error.');
    }
  };

  const handleResetCooldown = async (deviceId: number) => {
    const res = await apiFetch(`/api/admin/devices/${deviceId}/reset-cooldown`, {
      method: 'POST',
    });
    if (res.status === 401) {
      onLogout();
      return;
    }
    if (res.ok) {
      showToast('Device 24-hour cooldown cleared.');
      fetchDevices();
    }
  };

  const handleToggleBlock = async (device: AdminDeviceRecord) => {
    const res = await apiFetch(`/api/admin/devices/${device.id}/block`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blocked: device.is_blocked !== 1 }),
    });
    if (res.status === 401) {
      onLogout();
      return;
    }
    if (res.ok) {
      showToast(device.is_blocked ? 'Device unblocked.' : 'Device blocked.');
      fetchDevices();
    }
  };

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileStatus(null);
    if (newPassword && newPassword !== confirmPassword) {
      setProfileStatus({ type: 'err', text: 'New passwords do not match.' });
      return;
    }

    const res = await apiFetch('/api/admin/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentPassword,
        newEmail: profileEmail.trim(),
        displayName: profileName.trim(),
        newPassword: newPassword || undefined,
      }),
    });
    if (res.status === 401) {
      clearAdminAuthToken();
      onLogout();
      return;
    }
    const data = await res.json();
    if (!res.ok) {
      setProfileStatus({ type: 'err', text: data.error || 'Could not update settings.' });
      return;
    }
    if (data.token) {
      setAdminAuthToken(data.token);
    }
    if (data.admin) {
      onAdminUpdated(data.admin);
    }
    setProfileStatus({ type: 'ok', text: 'Owner email and security settings saved.' });
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
  };

  const handleSignOut = async () => {
    await apiFetch('/api/admin/logout', { method: 'POST' });
    clearAdminAuthToken();
    onLogout();
  };

  const handlePasteSingleUrl = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setSingleUrl(text.trim());
        showToast('Link pasted from clipboard');
      }
    } catch {
      showToast('Clipboard paste blocked. Press Ctrl+V / long-press to paste.');
    }
  };

  const handleCreateSingleLink = async (copyImmediately: boolean) => {
    if (!singleUrl.trim()) {
      setUploadResult({
        created: [],
        skipped: [],
        error: 'Please enter a WhatsApp group link first.',
      });
      return;
    }

    setSingleBusy(true);
    setUploadResult(null);
    try {
      const res = await apiFetch('/api/admin/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          links: [
            {
              url: singleUrl.trim(),
              groupName: singleTitle.trim(),
              category: singleCategory,
            },
          ],
          initialStatus: copyImmediately ? 'approved' : singleStatusChoice,
        }),
      });
      if (res.status === 401) {
        clearAdminAuthToken();
        onLogout();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setUploadResult({ created: [], skipped: [], error: data.error || 'Upload failed.' });
        return;
      }
      const created = (data.created || []) as AdminSubmissionRecord[];
      const skipped = (data.skipped || []) as Array<{ url: string; reason: string }>;

      if (created.length > 0) {
        setSingleUrl('');
        setSingleTitle('');
        if (copyImmediately) {
          await handleCopyLink(created[0]);
        } else {
          showToast(`Created ${created[0].reference_code} in Active Queue`);
          fetchAnalytics();
          fetchSubmissions({ silent: true });
        }
      } else if (skipped.length > 0) {
        showToast(skipped[0].reason);
      }
      setUploadResult({ created, skipped });
    } catch {
      setUploadResult({
        created: [],
        skipped: [],
        error: 'Network error while uploading link.',
      });
    } finally {
      setSingleBusy(false);
    }
  };

  const parseBulkInputLines = (raw: string) => {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const items: Array<{ url: string; groupName: string; category: string }> = [];

    for (const line of lines) {
      if (line.includes('|')) {
        const [titlePart, urlPart] = line.split('|', 2).map((s) => s.trim());
        if (urlPart && urlPart.startsWith('http')) {
          items.push({ url: urlPart, groupName: titlePart || '', category: bulkCategory });
          continue;
        }
      }
      const urlMatches = line.match(/https:\/\/chat\.whatsapp\.com\/[^\s,;]+/gi);
      if (urlMatches && urlMatches.length > 0) {
        for (const matched of urlMatches) {
          items.push({ url: matched, groupName: '', category: bulkCategory });
        }
      } else {
        items.push({ url: line, groupName: '', category: bulkCategory });
      }
    }
    return items.slice(0, 50);
  };

  const handleBulkFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setBulkText((prev) => (prev.trim() ? `${prev.trim()}\n${text.trim()}` : text.trim()));
    e.target.value = '';
    showToast(`Loaded links from ${file.name}`);
  };

  const handleCreateBulkLinks = async (e: React.FormEvent) => {
    e.preventDefault();
    const links = parseBulkInputLines(bulkText);
    if (links.length === 0) {
      setUploadResult({
        created: [],
        skipped: [],
        error: 'Paste at least one WhatsApp group link (up to 50 per batch).',
      });
      return;
    }

    setBulkBusy(true);
    setUploadResult(null);
    try {
      const res = await apiFetch('/api/admin/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          links,
          initialStatus: 'pending',
        }),
      });
      if (res.status === 401) {
        clearAdminAuthToken();
        onLogout();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setUploadResult({ created: [], skipped: [], error: data.error || 'Bulk upload failed.' });
        return;
      }
      const created = (data.created || []) as AdminSubmissionRecord[];
      const skipped = (data.skipped || []) as Array<{ url: string; reason: string }>;
      setUploadResult({ created, skipped });
      if (created.length > 0) {
        setBulkText('');
        showToast(`Uploaded ${created.length} new link${created.length === 1 ? '' : 's'}!`);
        fetchAnalytics();
        fetchSubmissions({ silent: true });
      }
    } catch {
      setUploadResult({
        created: [],
        skipped: [],
        error: 'Network error during bulk upload.',
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleCopyBatchUrls = async (items: AdminSubmissionRecord[]) => {
    if (!canOpenLinks || items.length === 0) return;
    const joined = items.map((i) => i.canonical_url).join('\n');
    const ok = await copyTextToClipboard(joined);
    if (ok) {
      showToast(`Copied ${items.length} link${items.length === 1 ? '' : 's'} to clipboard`);
    } else {
      showToast('Clipboard copy failed. Please allow clipboard permission.');
    }
  };

  const handleCreateSubAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeamError(null);
    setTeamCreateBusy(true);
    try {
      const res = await apiFetch('/api/admin/team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: teamFormName.trim(),
          email: teamFormEmail.trim(),
          password: teamFormPassword,
          permissions: teamFormPerms,
          isActive: true,
        }),
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setTeamError(data.error || 'Could not create admin account.');
        return;
      }
      if (data.member) {
        setTeamMembers((prev) => [...prev, data.member as AdminTeamMember]);
      } else {
        await fetchTeamMembers();
      }
      setTeamFormName('');
      setTeamFormEmail('');
      setTeamFormPassword('');
      setTeamFormPerms(DEFAULT_NEW_ADMIN_PERMS);
      showToast('New Admin added successfully.');
    } catch {
      setTeamError('Network error while creating admin.');
    } finally {
      setTeamCreateBusy(false);
    }
  };

  const handleToggleMemberPermission = async (
    member: AdminTeamMember,
    permKey: keyof AdminPermissions
  ) => {
    if (member.role === 'super_admin') return;
    const nextPermissions: AdminPermissions = {
      ...member.permissions,
      [permKey]: !member.permissions[permKey],
    };
    setTeamBusyId(member.id);
    try {
      const res = await apiFetch(`/api/admin/team/${member.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permissions: nextPermissions }),
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Could not update permission.');
        return;
      }
      setTeamMembers((prev) =>
        prev.map((m) => (m.id === member.id ? (data.member as AdminTeamMember) : m))
      );
      showToast(
        `${member.displayName}: ${nextPermissions[permKey] ? 'Enabled' : 'Disabled'} ${
          PERMISSION_OPTIONS.find((p) => p.key === permKey)?.label || permKey
        }`
      );
    } finally {
      setTeamBusyId(null);
    }
  };

  const handleToggleMemberActive = async (member: AdminTeamMember) => {
    if (member.role === 'super_admin') return;
    setTeamBusyId(member.id);
    try {
      const res = await apiFetch(`/api/admin/team/${member.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !member.isActive }),
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Could not update status.');
        return;
      }
      setTeamMembers((prev) =>
        prev.map((m) => (m.id === member.id ? (data.member as AdminTeamMember) : m))
      );
      showToast(`${member.displayName} ${!member.isActive ? 'activated' : 'disabled'}.`);
    } finally {
      setTeamBusyId(null);
    }
  };

  const handleResetMemberPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPwTarget) return;
    setResetPwBusy(true);
    try {
      const res = await apiFetch(`/api/admin/team/${resetPwTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: resetPwValue }),
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Could not reset password.');
        return;
      }
      showToast(`Password updated for ${resetPwTarget.displayName}.`);
      setResetPwTarget(null);
      setResetPwValue('');
      setResetPwShow(false);
    } finally {
      setResetPwBusy(false);
    }
  };

  const handleConfirmRemoveMember = async () => {
    if (!removeAdminTarget) return;
    setTeamBusyId(removeAdminTarget.id);
    try {
      const res = await apiFetch(`/api/admin/team/${removeAdminTarget.id}`, {
        method: 'DELETE',
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Could not remove admin.');
        return;
      }
      setTeamMembers((prev) => prev.filter((m) => m.id !== removeAdminTarget.id));
      showToast(`Removed admin ${removeAdminTarget.displayName}.`);
      setRemoveAdminTarget(null);
    } finally {
      setTeamBusyId(null);
    }
  };

  const globalAnalytics = analytics?.scope === 'all' ? analytics : null;
  const personalAnalytics =
    analytics?.scope === 'personal' ? analytics : globalAnalytics?.personalAnalytics ?? null;
  const displayedAnalytics = isSuperAdmin ? globalAnalytics : personalAnalytics;
  const kpis = displayedAnalytics?.kpis;

  const navItems: { id: AdminSection; label: string; icon: typeof BarChart3 }[] = useMemo(() => {
    const items: { id: AdminSection; label: string; icon: typeof BarChart3 }[] = [
      { id: 'overview', label: 'Overview & Analytics', icon: BarChart3 },
    ];
    if (canUpload) {
      items.push({ id: 'upload', label: 'Create & Upload', icon: UploadCloud });
    }
    items.push(
      { id: 'active', label: 'Active Queue', icon: Inbox },
      { id: 'copied', label: 'Copied History', icon: ClipboardCheck },
      { id: 'history', label: 'Complete History', icon: History }
    );
    if (canManageDevices) {
      items.push({ id: 'devices', label: 'Devices & Cooldowns', icon: Smartphone });
    }
    if (canViewAudit) {
      items.push({ id: 'audit', label: 'Audit Trail', icon: ShieldAlert });
    }
    if (isSuperAdmin) {
      items.push({ id: 'team', label: 'Team & Permissions', icon: Users });
      items.push({ id: 'performance', label: 'Admin Performance', icon: Activity });
    }
    items.push({ id: 'settings', label: 'Account Settings', icon: KeyRound });
    return items;
  }, [canUpload, canManageDevices, canViewAudit, isSuperAdmin]);

  const kpiCards = kpis
    ? [
        {
          label: 'Total Submissions',
          value: kpis.totalSubmissions,
          tone: 'text-slate-900',
          accent: 'border-t-slate-400',
        },
        {
          label: "Today's Submissions",
          value: kpis.todaySubmissions,
          tone: 'text-blue-600',
          accent: 'border-t-blue-600',
        },
        {
          label: "Yesterday's Submissions",
          value: kpis.yesterdaySubmissions,
          tone: 'text-indigo-600',
          accent: 'border-t-indigo-500',
        },
        {
          label: 'This Week',
          value: kpis.thisWeekSubmissions,
          tone: 'text-slate-800',
          accent: 'border-t-slate-300',
        },
        {
          label: 'This Month',
          value: kpis.thisMonthSubmissions,
          tone: 'text-slate-800',
          accent: 'border-t-slate-300',
        },
        {
          label: 'Previous Month',
          value: kpis.previousMonthSubmissions,
          tone: 'text-slate-600',
          accent: 'border-t-slate-300',
        },
        {
          label: 'This Year',
          value: kpis.thisYearSubmissions,
          tone: 'text-slate-900',
          accent: 'border-t-slate-400',
        },
        {
          label: 'Pending Queue',
          value: kpis.pendingSubmissions,
          tone: 'text-amber-600',
          accent: 'border-t-amber-500',
        },
        {
          label: 'Approved Links',
          value: kpis.approvedSubmissions,
          tone: 'text-emerald-600',
          accent: 'border-t-emerald-500',
        },
        {
          label: 'Copied Links',
          value: kpis.copiedSubmissions,
          tone: 'text-blue-600',
          accent: 'border-t-blue-500',
        },
        {
          label: 'Rejected Links',
          value: kpis.rejectedSubmissions,
          tone: 'text-red-600',
          accent: 'border-t-red-500',
        },
      ]
    : [];
  const personalActivityCards = personalAnalytics
    ? [
        {
          label: 'Links Approved by Me',
          value: personalAnalytics.kpis.approvedSubmissions,
          tone: 'text-emerald-600',
          accent: 'border-t-emerald-500',
        },
        {
          label: 'Links Rejected by Me',
          value: personalAnalytics.kpis.rejectedSubmissions,
          tone: 'text-red-600',
          accent: 'border-t-red-500',
        },
      ]
    : [];

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#F1F5FA] text-slate-900 flex">
      {/* STATIC, FIXED, SCROLLBAR-FREE DESKTOP SIDEBAR */}
      <aside
        className={`no-scrollbar hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:h-screen flex-col justify-between overflow-hidden border-r border-slate-200 bg-white p-3.5 transition-all duration-200 ${
          sidebarCollapsed ? 'lg:w-20' : 'lg:w-64'
        }`}
      >
        <div className="min-h-0">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3.5">
            <BrandLogo
              compact={sidebarCollapsed}
              subtitle={sidebarCollapsed ? undefined : isSuperAdmin ? 'Super Admin' : 'Admin Console'}
              size="sm"
            />
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-600 hover:border-blue-300 hover:text-blue-700 transition-colors cursor-pointer"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          </div>

          <nav className="mt-4 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  onClick={() => {
                    navigateToSection(item.id);
                  }}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                    sidebarCollapsed ? 'justify-center' : ''
                  } ${
                    active
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2.5 border-t border-slate-200 pt-3">
          {!sidebarCollapsed && (
            <div className="glass-panel-subtle rounded-xl px-3 py-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate font-semibold text-slate-900">{admin.displayName}</p>
                <span
                  className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                    isSuperAdmin
                      ? 'border-blue-200 bg-blue-50 text-blue-700'
                      : 'border-slate-200 bg-slate-100 text-slate-600'
                  }`}
                >
                  {isSuperAdmin ? 'Super Admin' : 'Admin'}
                </span>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-slate-500">{admin.email}</p>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            {!sidebarCollapsed && (
              <button
                type="button"
                onClick={onBackPublic}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 transition-colors cursor-pointer"
              >
                View Public Portal
              </button>
            )}
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign Out"
              className={`flex w-full items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 transition-colors cursor-pointer ${
                sidebarCollapsed ? 'justify-center' : ''
              }`}
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              {!sidebarCollapsed && <span>Sign Out</span>}
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile & Tablet Slide-In Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
          >
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="no-scrollbar flex h-full w-72 max-w-[85vw] flex-col justify-between overflow-y-auto border-r border-slate-200 bg-white p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div>
                <div className="flex items-center justify-between border-b border-slate-200 pb-4">
                  <BrandLogo
                    subtitle={isSuperAdmin ? 'Super Admin' : 'Admin Console'}
                    size="sm"
                  />
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    aria-label="Close sidebar"
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <nav className="mt-5 space-y-1.5">
                  {navItems.map((item) => {
                    const Icon = item.icon;
                    const active = section === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          navigateToSection(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </nav>
              </div>
              <div className="space-y-2 border-t border-slate-200 pt-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate font-semibold text-slate-900">{admin.displayName}</p>
                    <span className="shrink-0 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                      {isSuperAdmin ? 'Super Admin' : 'Admin'}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-slate-500">{admin.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onBackPublic();
                  }}
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                >
                  View Public Portal
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="flex min-h-[40px] w-full items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Content Area (Offset cleanly to the right of the static desktop sidebar) */}
      <div
        className={`relative z-10 flex min-w-0 flex-1 flex-col transition-all duration-200 ${
          sidebarCollapsed ? 'lg:pl-20' : 'lg:pl-64'
        }`}
      >
        {/* Top Header with Live Notification Bell */}
        <header
          className={`fixed inset-x-0 top-0 z-30 flex h-[65px] items-center justify-between gap-2 border-b border-slate-200 bg-white/85 px-3 py-3 backdrop-blur-md sm:px-6 lg:px-8 ${
            sidebarCollapsed ? 'lg:left-20' : 'lg:left-64'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open admin menu"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-300 lg:hidden cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="truncate text-sm font-semibold text-slate-900 sm:text-base">
              {navItems.find((i) => i.id === section)?.label}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
            {canUpload && section !== 'upload' && (
              <button
                type="button"
                onClick={() => navigateToSection('upload')}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 transition-colors whitespace-nowrap cursor-pointer"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Upload Link</span>
                <span className="sm:hidden">Upload</span>
              </button>
            )}

            <div className="glass-panel-subtle hidden items-center gap-2 rounded-xl px-3 py-1.5 text-xs text-slate-700 md:flex">
              <Activity
                className={`h-3.5 w-3.5 ${
                  syncStatus === 'active'
                    ? 'text-emerald-600'
                    : syncStatus === 'paused'
                      ? 'text-slate-400'
                      : 'text-amber-600'
                }`}
              />
              <span>
                {syncStatus === 'active'
                  ? 'Auto-Sync Active'
                  : syncStatus === 'paused'
                    ? 'Sync Paused'
                    : 'Sync Retry'}
              </span>
            </div>

            {/* Notification Bell Dropdown */}
            <div ref={notifContainerRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label="Incoming submissions notifications"
                className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700 transition-colors cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-blue-600 px-1 font-mono text-[10px] font-bold text-white shadow">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {notifOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.16 }}
                    className="glass-panel fixed right-3 top-14 z-50 w-[calc(100vw-1.5rem)] max-w-sm overflow-hidden rounded-2xl shadow-2xl sm:absolute sm:right-0 sm:top-11 sm:w-88"
                  >
                    <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
                      <div>
                        <p className="text-xs font-semibold text-slate-900">
                          Incoming Link Alerts
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {unreadCount} unread notification{unreadCount === 1 ? '' : 's'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 text-[11px]">
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setNotifications((prev) =>
                                prev.map((n) => ({ ...n, read: true }))
                              )
                            }
                            className="font-medium text-emerald-600 hover:text-emerald-700 cursor-pointer"
                          >
                            Mark read
                          </button>
                        )}
                        {notifications.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setNotifications([])}
                            className="font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 bg-white">
                      {notifications.length === 0 ? (
                        <div className="px-4 py-8 text-center text-xs text-slate-500">
                          No new submission alerts right now.
                        </div>
                      ) : (
                        notifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              setNotifications((prev) =>
                                prev.map((item) =>
                                  item.id === n.id ? { ...item, read: true } : item
                                )
                              );
                              setNotifOpen(false);
                              navigateToSection('active');
                            }}
                            className={`flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors hover:bg-slate-50 cursor-pointer ${
                              !n.read ? 'bg-blue-50/70' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[11px] font-semibold text-blue-600">
                                {n.referenceCode}
                              </span>
                              <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                                {formatExactDateTime(n.arrivedAt)}
                              </span>
                            </div>
                            <p className="truncate text-xs font-medium text-slate-900">
                              {n.groupName}
                              {n.category ? (
                                <span className="ml-1.5 text-slate-500">· {n.category}</span>
                              ) : null}
                            </p>
                            <p className="truncate font-mono text-[11px] text-slate-500">
                              {canOpenLinks ? n.canonicalUrl : 'Link URL hidden (restricted)'}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              title={soundEnabled ? 'Mute arrival chime' : 'Enable arrival chime'}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700 transition-colors cursor-pointer"
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                void pollForUpdates(true);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 transition-colors whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sync</span>
            </button>
          </div>
        </header>
        <div className="h-[65px] shrink-0" aria-hidden="true" />

        {/* Live Toast Notification */}
        <AnimatePresence>
          {toastMsg && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="glass-panel fixed right-3 top-16 z-50 flex max-w-[calc(100vw-1.5rem)] items-center gap-3 rounded-xl border-blue-300 px-4 py-3 text-xs font-medium text-slate-900 shadow-xl"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-600" />
              <span className="break-words">{toastMsg}</span>
            </motion.div>
          )}
        </AnimatePresence>

        <main className="flex-1 space-y-5 p-3.5 sm:p-6 lg:p-8">
          {/* OVERVIEW & ANALYTICS */}
          {section === 'overview' && (
            <div className="space-y-6">
              {analyticsLoading ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                  {Array.from({ length: isSuperAdmin ? 11 : 2 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="glass-panel h-20 animate-pulse rounded-2xl"
                    />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                  {(isSuperAdmin ? kpiCards : personalActivityCards).map((card, idx) => (
                    <motion.div
                      key={card.label}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25, delay: Math.min(idx * 0.03, 0.25) }}
                      className={`glass-panel rounded-2xl border-t-2 p-4 ${card.accent}`}
                    >
                      <p className="text-[11px] font-medium text-slate-500 sm:text-xs">
                        {card.label}
                      </p>
                      <p className={`mt-2 font-mono text-2xl font-bold tabular-nums ${card.tone}`}>
                        <AnimatedCounter value={card.value} />
                      </p>
                    </motion.div>
                  ))}
                </div>
              )}

              {displayedAnalytics && (
                <AdminCharts analytics={displayedAnalytics} personal={!isSuperAdmin} />
              )}

              {/* Active Queue Quick Preview */}
              <div className="glass-panel overflow-hidden rounded-2xl">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-6">
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-slate-900">
                      Active Queue (Auto-Removes on Copy)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Clicking Copy copies the link, approves it for the user, and moves it to Copied
                      History.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canOpenLinks && submissions.length > 0 && (
                      <button
                        type="button"
                        disabled={copyBusyId === submissions[0].id}
                        onClick={() => handleCopyLink(submissions[0])}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy Next Link
                      </button>
                    )}
                    {canUpload && (
                      <button
                        type="button"
                        onClick={() => navigateToSection('upload')}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 cursor-pointer"
                      >
                        <PlusCircle className="h-3.5 w-3.5" />
                        Upload Links
                      </button>
                    )}
                    {canExport && canOpenLinks && (
                      <button
                        type="button"
                        onClick={() => handleExport('csv')}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        CSV
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => navigateToSection('active')}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                    >
                      Open Queue →
                    </button>
                  </div>
                </div>

                {submissionsLoading ? (
                  <div className="space-y-3 p-5">
                    <div className="h-12 animate-pulse rounded-xl bg-slate-200" />
                    <div className="h-12 animate-pulse rounded-xl bg-slate-200" />
                  </div>
                ) : submissions.length === 0 ? (
                  <div className="px-6 py-12 text-center text-sm text-slate-500">
                    Active queue is clear. New links submitted on the public site appear here
                    automatically.
                  </div>
                ) : (
                  <>
                    {/* Mobile & Tablet Stacked Cards */}
                    <div className="divide-y divide-slate-200 md:hidden">
                      {submissions.slice(0, 6).map((item) => (
                        <div key={item.id} className="space-y-3 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold text-blue-600">
                              {item.reference_code}
                            </span>
                            <StatusCell item={item} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 break-words">
                              {item.group_name || 'WhatsApp Group'}
                              {item.category ? (
                                <span className="ml-2 text-xs font-normal text-slate-500">
                                  · {item.category}
                                </span>
                              ) : null}
                            </p>
                            {canOpenLinks ? (
                              <p className="mt-1 break-all font-mono text-xs text-slate-600">
                                {item.canonical_url}
                              </p>
                            ) : (
                              <p className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-500">
                                <Lock className="h-3 w-3 text-slate-400" />
                                Link opening restricted by Super Admin
                              </p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                              {formatExactDateTime(item.submitted_at)}
                            </span>
                            {canOpenLinks ? (
                              <div className="flex items-center gap-2">
                                <a
                                  href={item.canonical_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label="Open WhatsApp link"
                                  className="rounded-xl border border-slate-200 bg-slate-50 p-2 text-slate-700 hover:text-slate-900"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                                <button
                                  type="button"
                                  disabled={copyBusyId === item.id}
                                  onClick={() => handleCopyLink(item)}
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                                >
                                  {copiedId === item.id ? (
                                    <Check className="h-3.5 w-3.5" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                  Copy & Approve
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] font-medium text-slate-400">
                                Restricted
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Desktop Aligned Table */}
                    <div className="hidden md:block">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                          <tr>
                            <th className="px-5 py-3">Reference</th>
                            <th className="px-5 py-3">WhatsApp Group</th>
                            <th className="px-5 py-3">Submitted At</th>
                            <th className="px-5 py-3">Status</th>
                            <th className="px-5 py-3 text-right">Quick Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          <AnimatePresence initial={false}>
                            {submissions.slice(0, 6).map((item) => (
                              <motion.tr
                                key={item.id}
                                layout
                                initial={{ opacity: 0, y: -6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, x: 24 }}
                                transition={{ duration: 0.2 }}
                                className="hover:bg-slate-50/70"
                              >
                                <td className="px-5 py-3.5 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                                  {item.reference_code}
                                </td>
                                <td className="px-5 py-3.5 max-w-xs">
                                  <p className="font-medium text-slate-900">
                                    {item.group_name || 'WhatsApp Group'}
                                    {item.category ? (
                                      <span className="ml-2 text-xs font-normal text-slate-500">
                                        · {item.category}
                                      </span>
                                    ) : null}
                                  </p>
                                  {canOpenLinks ? (
                                    <p className="break-all font-mono text-xs text-slate-500">
                                      {item.canonical_url}
                                    </p>
                                  ) : (
                                    <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-slate-400">
                                      <Lock className="h-3 w-3" />
                                      Link hidden (permission required)
                                    </p>
                                  )}
                                </td>
                                <td className="px-5 py-3.5 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                                  {formatExactDateTime(item.submitted_at)}
                                </td>
                                <td className="px-5 py-3.5 whitespace-nowrap">
                                  <StatusCell item={item} />
                                </td>
                                <td className="px-5 py-3.5 text-right whitespace-nowrap">
                                  {canOpenLinks ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      <a
                                        href={item.canonical_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        title="Open link"
                                        className="rounded-xl border border-slate-200 bg-slate-50 p-2 text-slate-600 hover:text-slate-900"
                                      >
                                        <ExternalLink className="h-3.5 w-3.5" />
                                      </a>
                                      <button
                                        type="button"
                                        disabled={copyBusyId === item.id}
                                        onClick={() => handleCopyLink(item)}
                                        className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                                      >
                                        {copiedId === item.id ? (
                                          <Check className="h-3.5 w-3.5" />
                                        ) : (
                                          <Copy className="h-3.5 w-3.5" />
                                        )}
                                        Copy & Approve
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                                      <Lock className="h-3 w-3" />
                                      Restricted
                                    </span>
                                  )}
                                </td>
                              </motion.tr>
                            ))}
                          </AnimatePresence>
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* CREATE & BULK UPLOAD LINKS + QUICK COPY */}
          {section === 'upload' && canUpload && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                {/* Single Link Upload & Instant Copy */}
                <div className="glass-panel rounded-2xl p-5 sm:p-6">
                  <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        Quick Upload Single Link
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Add a WhatsApp group or homework invite link and copy it immediately.
                      </p>
                    </div>
                    <PlusCircle className="h-5 w-5 shrink-0 text-blue-600" />
                  </div>

                  <div className="mt-5 space-y-4">
                    <div>
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="dash-single-url"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          WhatsApp Invite URL <span className="text-red-600">*</span>
                        </label>
                        <button
                          type="button"
                          onClick={handlePasteSingleUrl}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                        >
                          <ClipboardPaste className="h-3 w-3" />
                          Paste
                        </button>
                      </div>
                      <input
                        id="dash-single-url"
                        type="url"
                        value={singleUrl}
                        onChange={(e) => setSingleUrl(e.target.value)}
                        placeholder="https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv"
                        className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="dash-single-title"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          Group / Homework Title
                        </label>
                        <input
                          id="dash-single-title"
                          type="text"
                          maxLength={100}
                          value={singleTitle}
                          onChange={(e) => setSingleTitle(e.target.value)}
                          placeholder="e.g. Math Homework Group"
                          className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="dash-single-cat"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          Category
                        </label>
                        <select
                          id="dash-single-cat"
                          value={singleCategory}
                          onChange={(e) => setSingleCategory(e.target.value)}
                          className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                        >
                          <option value="Homework & Assignments">Homework & Assignments</option>
                          <option value="Education & Study">Education & Study</option>
                          <option value="Business & Trade">Business & Trade</option>
                          <option value="Technology & AI">Technology & AI</option>
                          <option value="Gaming & Esports">Gaming & Esports</option>
                          <option value="Jobs & Careers">Jobs & Careers</option>
                          <option value="Crypto & Finance">Crypto & Finance</option>
                          <option value="News & Updates">News & Updates</option>
                          <option value="Community & Social">Community & Social</option>
                          <option value="Sports & Fitness">Sports & Fitness</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <span className="block text-xs font-semibold text-slate-700">
                        Queue Placement
                      </span>
                      <div className="mt-1.5 grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setSingleStatusChoice('pending')}
                          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                            singleStatusChoice === 'pending'
                              ? 'border-blue-600 bg-blue-50 text-blue-700'
                              : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          Active Queue (Ready to Copy)
                        </button>
                        <button
                          type="button"
                          onClick={() => setSingleStatusChoice('approved')}
                          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                            singleStatusChoice === 'approved'
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          Pre-Approved
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        disabled={singleBusy}
                        onClick={() => void handleCreateSingleLink(false)}
                        className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:border-blue-300 hover:text-blue-700 disabled:opacity-50 cursor-pointer"
                      >
                        <UploadCloud className="h-4 w-4" />
                        Create & Save
                      </button>
                      {canOpenLinks && (
                        <button
                          type="button"
                          disabled={singleBusy}
                          onClick={() => void handleCreateSingleLink(true)}
                          className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                        >
                          <Copy className="h-4 w-4" />
                          Create & Copy Now
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Bulk Multi-Link / File Upload */}
                <form
                  onSubmit={handleCreateBulkLinks}
                  className="glass-panel rounded-2xl p-5 sm:p-6 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
                      <div>
                        <h2 className="text-base font-bold text-slate-900">
                          Bulk Upload Links (Up to 50)
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Paste one link per line (or &ldquo;Title | https://chat.whatsapp.com/...&rdquo;) or import a .txt/.csv file.
                        </p>
                      </div>
                      <UploadCloud className="h-5 w-5 shrink-0 text-emerald-600" />
                    </div>

                    <div className="mt-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor="dash-bulk-cat"
                          className="text-xs font-semibold text-slate-700"
                        >
                          Default Category
                        </label>
                        <input
                          ref={bulkFileInputRef}
                          type="file"
                          accept=".txt,.csv,text/plain,text/csv"
                          onChange={handleBulkFileSelected}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => bulkFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                        >
                          <FileUp className="h-3.5 w-3.5" />
                          Load .txt / .csv File
                        </button>
                      </div>

                      <select
                        id="dash-bulk-cat"
                        value={bulkCategory}
                        onChange={(e) => setBulkCategory(e.target.value)}
                        className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                      >
                        <option value="Homework & Assignments">Homework & Assignments</option>
                        <option value="Education & Study">Education & Study</option>
                        <option value="Business & Trade">Business & Trade</option>
                        <option value="Technology & AI">Technology & AI</option>
                        <option value="Gaming & Esports">Gaming & Esports</option>
                        <option value="Jobs & Careers">Jobs & Careers</option>
                        <option value="Crypto & Finance">Crypto & Finance</option>
                        <option value="News & Updates">News & Updates</option>
                        <option value="Community & Social">Community & Social</option>
                        <option value="Sports & Fitness">Sports & Fitness</option>
                        <option value="Other">Other</option>
                      </select>

                      <div>
                        <textarea
                          rows={6}
                          value={bulkText}
                          onChange={(e) => setBulkText(e.target.value)}
                          placeholder={`Physics Homework | https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv\nhttps://chat.whatsapp.com/ZxYwVuTsRqPoNmLkJiHgFe`}
                          className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-[11px] text-slate-500">
                      Duplicates are skipped automatically.
                    </span>
                    <button
                      type="submit"
                      disabled={bulkBusy}
                      className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      <UploadCloud className="h-4 w-4" />
                      {bulkBusy ? 'Uploading...' : 'Upload All Links'}
                    </button>
                  </div>
                </form>
              </div>

              {/* Upload Results & Instant Quick Copy */}
              {uploadResult && (
                <div className="glass-panel overflow-hidden rounded-2xl">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Upload Results ({uploadResult.created.length} created
                        {uploadResult.skipped.length > 0
                          ? `, ${uploadResult.skipped.length} skipped`
                          : ''}
                        )
                      </h3>
                      {uploadResult.error && (
                        <p className="mt-1 text-xs font-medium text-red-600">
                          {uploadResult.error}
                        </p>
                      )}
                    </div>
                    {uploadResult.created.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        {canOpenLinks && (
                          <button
                            type="button"
                            onClick={() => void handleCopyBatchUrls(uploadResult.created)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            Copy All ({uploadResult.created.length})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => navigateToSection('active')}
                          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                        >
                          View Active Queue →
                        </button>
                      </div>
                    )}
                  </div>

                  {uploadResult.created.length > 0 && (
                    <div className="divide-y divide-slate-200">
                      {uploadResult.created.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50/70"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-blue-600">
                                {item.reference_code}
                              </span>
                              <span className="text-xs font-semibold text-slate-900">
                                {item.group_name || 'WhatsApp Group'}
                              </span>
                              {item.category && (
                                <span className="text-[11px] text-slate-500">
                                  · {item.category}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 break-all font-mono text-xs text-slate-600">
                              {canOpenLinks ? item.canonical_url : 'Link hidden by Super Admin'}
                            </p>
                          </div>
                          {canOpenLinks && (
                            <div className="flex items-center gap-2">
                              <a
                                href={item.canonical_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="rounded-xl border border-slate-200 bg-slate-50 p-2 text-slate-600 hover:text-slate-900"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                              <button
                                type="button"
                                disabled={copyBusyId === item.id}
                                onClick={() => void handleCopyLink(item)}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                              >
                                {copiedId === item.id ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                {item.copied_at ? 'Re-Copy' : 'Copy & Approve'}
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {uploadResult.skipped.length > 0 && (
                    <div className="border-t border-slate-200 bg-amber-50/60 px-5 py-3.5">
                      <p className="text-xs font-semibold text-amber-900">Skipped Items:</p>
                      <ul className="mt-1.5 space-y-1 text-xs text-amber-800">
                        {uploadResult.skipped.map((sk, idx) => (
                          <li key={idx} className="break-all font-mono">
                            {sk.url} — <span className="font-sans">{sk.reason}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ACTIVE QUEUE / COPIED HISTORY / COMPLETE HISTORY */}
          {(section === 'active' || section === 'copied' || section === 'history') && (
            <div className="space-y-4">
              <div className="glass-panel flex flex-col gap-3 rounded-2xl p-4 lg:flex-row lg:flex-wrap lg:items-center">
                <div className="relative min-w-0 flex-1">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={subSearch}
                    onChange={(e) => {
                      setSubSearch(e.target.value);
                      setSubPage(1);
                    }}
                    placeholder="Search reference ID, URL, group name, or device..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center">
                  {section === 'history' && (
                    <select
                      value={subStatusFilter}
                      onChange={(e) => {
                        setSubStatusFilter(e.target.value);
                        setSubPage(1);
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none lg:w-auto"
                    >
                      <option value="all">Complete History (All)</option>
                      <option value="pending">Pending Only</option>
                      <option value="approved">Approved Only</option>
                      <option value="copied">Copied Only</option>
                      <option value="rejected">Rejected Only</option>
                      <option value="deleted">Soft-Deleted Only</option>
                    </select>
                  )}

                  <select
                    value={subCategory}
                    onChange={(e) => {
                      setSubCategory(e.target.value);
                      setSubPage(1);
                    }}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none lg:w-auto"
                  >
                    <option value="all">All Categories</option>
                    <option value="Homework & Assignments">Homework & Assignments</option>
                    <option value="Education & Study">Education & Study</option>
                    <option value="Business & Trade">Business & Trade</option>
                    <option value="Technology & AI">Technology & AI</option>
                    <option value="Gaming & Esports">Gaming & Esports</option>
                    <option value="Jobs & Careers">Jobs & Careers</option>
                    <option value="Crypto & Finance">Crypto & Finance</option>
                    <option value="News & Updates">News & Updates</option>
                    <option value="Community & Social">Community & Social</option>
                    <option value="Sports & Fitness">Sports & Fitness</option>
                    <option value="Other">Other</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canOpenLinks && section === 'active' && submissions.length > 0 && (
                    <button
                      type="button"
                      disabled={copyBusyId === submissions[0].id}
                      onClick={() => void handleCopyLink(submissions[0])}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors sm:flex-none cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy Next
                    </button>
                  )}
                  {canOpenLinks && submissions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleCopyBatchUrls(submissions)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors sm:flex-none cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy All ({submissions.length})
                    </button>
                  )}
                  {canExport && canOpenLinks && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleExport('csv')}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 transition-colors sm:flex-none cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Export CSV
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExport('json')}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 transition-colors sm:flex-none cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Export JSON
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="glass-panel overflow-hidden rounded-2xl">
                {submissionsLoading ? (
                  <div className="space-y-3 p-5">
                    <div className="h-12 animate-pulse rounded-xl bg-slate-200" />
                    <div className="h-12 animate-pulse rounded-xl bg-slate-200" />
                    <div className="h-12 animate-pulse rounded-xl bg-slate-200" />
                  </div>
                ) : submissions.length === 0 ? (
                  <div className="px-6 py-14 text-center text-sm text-slate-500">
                    {section === 'active'
                      ? 'No active links waiting in the queue.'
                      : section === 'copied'
                        ? 'No links have been copied yet.'
                        : 'No matching submission records found.'}
                  </div>
                ) : (
                  <>
                    {/* Mobile & Tablet Stacked Cards */}
                    <div className="divide-y divide-slate-200 md:hidden">
                      {submissions.map((item) => (
                        <div key={item.id} className="space-y-3 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold text-blue-600">
                              {item.reference_code}
                            </span>
                            <StatusCell item={item} />
                          </div>

                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 break-words">
                              {item.group_name || 'Untitled Group'}
                              {item.category ? (
                                <span className="ml-2 text-xs font-normal text-slate-500">
                                  · {item.category}
                                </span>
                              ) : null}
                            </p>
                            {canOpenLinks ? (
                              <p className="mt-1 break-all font-mono text-xs text-slate-600">
                                {item.canonical_url}
                              </p>
                            ) : (
                              <p className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-500">
                                <Lock className="h-3 w-3 text-slate-400" />
                                Link opening restricted by Super Admin
                              </p>
                            )}
                            {item.spam_score > 0 && (
                              <p className="mt-1 text-[11px] font-medium text-amber-700">
                                Risk score: {item.spam_score}/100
                              </p>
                            )}
                          </div>

                          <div className="space-y-1 text-[11px] text-slate-500 font-mono tabular-nums">
                            <p>Submitted: {formatExactDateTime(item.submitted_at)}</p>
                            {item.copied_at ? (
                              <p className="text-blue-700">
                                Copied: {formatExactDateTime(item.copied_at)}
                              </p>
                            ) : (
                              <p>Device: {item.device_uuid_snapshot.slice(0, 12)}...</p>
                            )}
                            {(item.reviewed_at ||
                              item.status === 'approved' ||
                              item.status === 'rejected') && (
                              <p className="font-sans text-[11px] text-slate-600">
                                {item.status === 'approved'
                                  ? 'Approved'
                                  : item.status === 'rejected'
                                    ? 'Rejected'
                                    : 'Reviewed'}{' '}
                                by:{' '}
                                {getAdminIdentity(
                                  item.reviewed_by_name,
                                  item.reviewed_by_email
                                )}
                              </p>
                            )}
                            {item.copied_at && (
                              <p className="font-sans text-[11px] text-blue-700">
                                Copied by:{' '}
                                {getAdminIdentity(item.copied_by_name, item.copied_by_email)}
                              </p>
                            )}
                            {item.rejection_reason && (
                              <p className="font-sans text-xs text-red-700 break-words">
                                Reason: {item.rejection_reason}
                              </p>
                            )}
                            {item.deleted_at && (
                              <p className="text-slate-400">
                                Deleted: {formatExactDateTime(item.deleted_at)}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {canOpenLinks && (
                              <>
                                <a
                                  href={item.canonical_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:text-slate-900"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                  Open
                                </a>
                                <button
                                  type="button"
                                  disabled={copyBusyId === item.id}
                                  onClick={() => handleCopyLink(item)}
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                                >
                                  {copiedId === item.id ? (
                                    <Check className="h-3.5 w-3.5" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                  {item.copied_at ? 'Re-Copy' : 'Copy'}
                                </button>
                              </>
                            )}
                            {item.status !== 'deleted' && (
                              <>
                                {canReview && item.status !== 'approved' && (
                                  <button
                                    type="button"
                                    onClick={() => handleApprove(item)}
                                    className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                                  >
                                    Approve
                                  </button>
                                )}
                                {canReview && item.status !== 'rejected' && !item.copied_at && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRejectTarget(item);
                                      setRejectionReason('');
                                    }}
                                    className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                                  >
                                    Reject
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => setDeleteTarget(item)}
                                    aria-label="Delete submission"
                                    className="rounded-xl border border-slate-200 bg-slate-50 p-2 text-slate-600 hover:border-red-300 hover:text-red-600 cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                            {!canOpenLinks && !canReview && !canDelete && (
                              <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                                <Lock className="h-3 w-3" />
                                View only
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Desktop Aligned Table */}
                    <div className="hidden md:block">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                          <tr>
                            <th className="px-4 py-3.5">Submission ID</th>
                            <th className="px-4 py-3.5">WhatsApp Link & Metadata</th>
                            <th className="px-4 py-3.5">Submitted At</th>
                            <th className="px-4 py-3.5">
                              {section === 'copied' ? 'Copied Date & Time' : 'Device ID'}
                            </th>
                            <th className="px-4 py-3.5">Status & Details</th>
                            <th className="px-4 py-3.5 text-right">Controls</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          <AnimatePresence initial={false}>
                            {submissions.map((item) => (
                              <motion.tr
                                key={item.id}
                                layout
                                initial={{ opacity: 0, y: -4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, x: 28 }}
                                transition={{ duration: 0.2 }}
                                className="hover:bg-slate-50/70"
                              >
                                <td className="px-4 py-4 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                                  {item.reference_code}
                                </td>
                                <td className="px-4 py-4 max-w-xs">
                                  <p className="font-medium text-slate-900">
                                    {item.group_name || 'Untitled Group'}
                                    {item.category ? (
                                      <span className="ml-2 text-xs font-normal text-slate-500">
                                        · {item.category}
                                      </span>
                                    ) : null}
                                  </p>
                                  {canOpenLinks ? (
                                    <p className="mt-0.5 break-all font-mono text-xs text-slate-500">
                                      {item.canonical_url}
                                    </p>
                                  ) : (
                                    <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-slate-400">
                                      <Lock className="h-3 w-3" />
                                      Link hidden by Super Admin
                                    </p>
                                  )}
                                  {item.spam_score > 0 && (
                                    <p className="mt-1 text-[11px] text-amber-700">
                                      Risk score: {item.spam_score}/100
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-4 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                                  {formatExactDateTime(item.submitted_at)}
                                </td>
                                <td className="px-4 py-4 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                                  {section === 'copied'
                                    ? formatExactDateTime(item.copied_at)
                                    : `${item.device_uuid_snapshot.slice(0, 12)}...`}
                                </td>
                                <td className="px-4 py-4">
                                  <StatusCell item={item} />
                                  {item.copied_at && section !== 'copied' && (
                                    <p className="mt-1 font-mono text-[11px] text-blue-700 tabular-nums">
                                      Copied: {formatExactDateTime(item.copied_at)}
                                    </p>
                                  )}
                                  {item.reviewed_at && !item.copied_at && (
                                    <p className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">
                                      Reviewed: {formatExactDateTime(item.reviewed_at)}
                                    </p>
                                  )}
                                  {(item.reviewed_at ||
                                    item.status === 'approved' ||
                                    item.status === 'rejected') && (
                                    <p className="mt-1 text-[11px] text-slate-600">
                                      {item.status === 'approved'
                                        ? 'Approved'
                                        : item.status === 'rejected'
                                          ? 'Rejected'
                                          : 'Reviewed'}{' '}
                                      by:{' '}
                                      {getAdminIdentity(
                                        item.reviewed_by_name,
                                        item.reviewed_by_email
                                      )}
                                    </p>
                                  )}
                                  {item.copied_at && (
                                    <p className="mt-1 text-[11px] text-blue-700">
                                      Copied by:{' '}
                                      {getAdminIdentity(
                                        item.copied_by_name,
                                        item.copied_by_email
                                      )}
                                    </p>
                                  )}
                                  {item.rejection_reason && (
                                    <p className="mt-0.5 text-xs text-red-700">
                                      Reason: {item.rejection_reason}
                                    </p>
                                  )}
                                  {item.deleted_at && (
                                    <p className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                                      Deleted: {formatExactDateTime(item.deleted_at)}
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-4 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    {canOpenLinks && (
                                      <>
                                        <a
                                          href={item.canonical_url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          title="Open WhatsApp link"
                                          className="rounded-xl border border-slate-200 bg-slate-50 p-1.5 text-slate-600 hover:text-slate-900"
                                        >
                                          <ExternalLink className="h-3.5 w-3.5" />
                                        </a>
                                        <button
                                          type="button"
                                          disabled={copyBusyId === item.id}
                                          onClick={() => handleCopyLink(item)}
                                          title={
                                            item.copied_at
                                              ? 'Re-copy link to clipboard'
                                              : 'Copy link, mark Approved & remove from active queue'
                                          }
                                          className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                                        >
                                          {copiedId === item.id ? (
                                            <Check className="h-3.5 w-3.5" />
                                          ) : (
                                            <Copy className="h-3.5 w-3.5" />
                                          )}
                                          {item.copied_at ? 'Re-Copy' : 'Copy'}
                                        </button>
                                      </>
                                    )}
                                    {item.status !== 'deleted' && (
                                      <>
                                        {canReview && item.status !== 'approved' && (
                                          <button
                                            type="button"
                                            onClick={() => handleApprove(item)}
                                            className="rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                                          >
                                            Approve
                                          </button>
                                        )}
                                        {canReview && item.status !== 'rejected' && !item.copied_at && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setRejectTarget(item);
                                              setRejectionReason('');
                                            }}
                                            className="rounded-xl border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 cursor-pointer"
                                          >
                                            Reject
                                          </button>
                                        )}
                                        {canDelete && (
                                          <button
                                            type="button"
                                            onClick={() => setDeleteTarget(item)}
                                            title="Soft-delete (preserves audit history)"
                                            className="rounded-xl border border-slate-200 bg-slate-50 p-1.5 text-slate-500 hover:border-red-300 hover:text-red-600 cursor-pointer"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>
                                        )}
                                      </>
                                    )}
                                    {!canOpenLinks && !canReview && !canDelete && (
                                      <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                                        <Lock className="h-3 w-3" />
                                        Restricted
                                      </span>
                                    )}
                                  </div>
                                </td>
                              </motion.tr>
                            ))}
                          </AnimatePresence>
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 text-xs text-slate-500 sm:px-5">
                  <span className="font-mono tabular-nums">
                    Page {subPage} of {subTotalPages} ({subTotal} records)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={subPage <= 1}
                      onClick={() => setSubPage((p) => Math.max(1, p - 1))}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-slate-700 disabled:opacity-40 hover:text-slate-900 cursor-pointer"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={subPage >= subTotalPages}
                      onClick={() => setSubPage((p) => Math.min(subTotalPages, p + 1))}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-slate-700 disabled:opacity-40 hover:text-slate-900 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* DEVICES & 24H COOLDOWNS */}
          {section === 'devices' && canManageDevices && (
            <div className="space-y-4">
              <div className="glass-panel flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative min-w-0 flex-1">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={deviceSearch}
                    onChange={(e) => setDeviceSearch(e.target.value)}
                    placeholder="Search device UUID..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={fetchDevices}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                >
                  Refresh Devices
                </button>
              </div>

              <div className="glass-panel overflow-hidden rounded-2xl">
                {devices.length === 0 ? (
                  <div className="px-6 py-12 text-center text-sm text-slate-500">
                    No devices recorded yet.
                  </div>
                ) : (
                  <>
                    {/* Mobile & Tablet Stacked Cards */}
                    <div className="divide-y divide-slate-200 md:hidden">
                      {devices.map((dev) => (
                        <div key={dev.id} className="space-y-3 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="break-all font-mono text-xs font-semibold text-slate-900">
                              {dev.device_uuid}
                            </span>
                            {dev.is_blocked ? (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">
                                <Ban className="h-3 w-3" />
                                Blocked
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" />
                                Allowed
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="glass-panel-subtle rounded-xl p-2.5">
                              <span className="text-slate-500">Total Links</span>
                              <p className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                                {dev.total_submissions}
                              </p>
                            </div>
                            <div className="glass-panel-subtle rounded-xl p-2.5">
                              <span className="text-slate-500">24h Cooldown</span>
                              <p className="mt-0.5 font-mono font-semibold text-amber-700">
                                {getDeviceCooldownText(dev)}
                              </p>
                            </div>
                          </div>
                          <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                            Last Submitted: {formatExactDateTime(dev.last_submitted_at)}
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleResetCooldown(dev.id)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Reset 24h
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleBlock(dev)}
                              className={`rounded-xl border px-3 py-2 text-xs font-semibold cursor-pointer ${
                                dev.is_blocked
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-red-200 bg-red-50 text-red-700'
                              }`}
                            >
                              {dev.is_blocked ? 'Unblock' : 'Block'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Desktop Aligned Table */}
                    <div className="hidden md:block">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                          <tr>
                            <th className="px-5 py-3.5">Device UUID</th>
                            <th className="px-5 py-3.5">Total Links</th>
                            <th className="px-5 py-3.5">Last Submitted</th>
                            <th className="px-5 py-3.5">24h Cooldown</th>
                            <th className="px-5 py-3.5">Access</th>
                            <th className="px-5 py-3.5 text-right">Controls</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {devices.map((dev) => (
                            <tr key={dev.id} className="hover:bg-slate-50/70">
                              <td className="px-5 py-4 break-all font-mono text-xs text-slate-800">
                                {dev.device_uuid}
                              </td>
                              <td className="px-5 py-4 font-mono text-xs text-slate-900 tabular-nums">
                                {dev.total_submissions}
                              </td>
                              <td className="px-5 py-4 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                                {formatExactDateTime(dev.last_submitted_at)}
                              </td>
                              <td className="px-5 py-4 font-mono text-xs text-amber-700 whitespace-nowrap">
                                {getDeviceCooldownText(dev)}
                              </td>
                              <td className="px-5 py-4 text-xs">
                                {dev.is_blocked ? (
                                  <span className="inline-flex items-center gap-1.5 font-medium text-red-600">
                                    <Ban className="h-3.5 w-3.5" />
                                    Blocked
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600">
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Allowed
                                  </span>
                                )}
                              </td>
                              <td className="px-5 py-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleResetCooldown(dev.id)}
                                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    Reset 24h
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleBlock(dev)}
                                    className={`rounded-xl border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                                      dev.is_blocked
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                        : 'border-red-200 bg-red-50 text-red-700'
                                    }`}
                                  >
                                    {dev.is_blocked ? 'Unblock' : 'Block'}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* IMMUTABLE AUDIT TRAIL */}
          {section === 'audit' && canViewAudit && (
            <div className="space-y-4">
              <div className="glass-panel flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative min-w-0 flex-1">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="Search audit action, reference code, actor, or snapshot..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={fetchAuditLogs}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                >
                  Refresh Logs
                </button>
              </div>

              <div className="glass-panel overflow-hidden rounded-2xl">
                {auditLogs.length === 0 ? (
                  <div className="px-6 py-12 text-center text-sm text-slate-500">
                    No audit log entries recorded yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="p-4 hover:bg-slate-50/70">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-blue-600">
                              {log.action}
                            </span>
                            {log.reference_code && (
                              <span className="font-mono text-slate-800">
                                · {log.reference_code}
                              </span>
                            )}
                            <span className="break-all text-slate-500">
                              · by {log.actor_type} ({log.actor_identifier})
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-mono text-slate-500 tabular-nums">
                              {formatExactDateTime(log.created_at)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedAuditId((curr) => (curr === log.id ? null : log.id))
                              }
                              className="text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
                            >
                              {expandedAuditId === log.id ? 'Hide Snapshot' : 'View Snapshot'}
                            </button>
                          </div>
                        </div>
                        {expandedAuditId === log.id && (
                          <pre className="mt-3 whitespace-pre-wrap break-all rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800">
                            {(() => {
                              try {
                                return JSON.stringify(JSON.parse(log.snapshot), null, 2);
                              } catch {
                                return log.snapshot;
                              }
                            })()}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'performance' && isSuperAdmin && (
            <AdminPerformance onLogout={onLogout} />
          )}

          {/* TEAM & PERMISSIONS MANAGEMENT (SUPER ADMIN ONLY) */}
          {section === 'team' && isSuperAdmin && (
            <div className="space-y-6">
              {/* Summary Bar */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="glass-panel rounded-2xl border-t-2 border-t-blue-600 p-4">
                  <p className="text-xs font-medium text-slate-500">Total Team Accounts</p>
                  <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {teamMembers.length}
                  </p>
                </div>
                <div className="glass-panel rounded-2xl border-t-2 border-t-emerald-500 p-4">
                  <p className="text-xs font-medium text-slate-500">Active Admins</p>
                  <p className="mt-1.5 font-mono text-2xl font-bold text-emerald-600 tabular-nums">
                    {teamMembers.filter((m) => m.isActive).length}
                  </p>
                </div>
                <div className="glass-panel rounded-2xl border-t-2 border-t-indigo-500 p-4">
                  <p className="text-xs font-medium text-slate-500">Allowed to Open Links</p>
                  <p className="mt-1.5 font-mono text-2xl font-bold text-blue-600 tabular-nums">
                    {teamMembers.filter((m) => m.isActive && m.permissions.canOpenLinks).length}
                  </p>
                </div>
              </div>

              {/* Add New Sub-Admin Form */}
              <form onSubmit={handleCreateSubAdmin} className="glass-panel rounded-2xl p-5 sm:p-6">
                <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Add New Admin & Assign Permissions
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Create an admin account under your Super Admin control and decide whether they
                      can open WhatsApp links or manage queues.
                    </p>
                  </div>
                  <UserPlus className="h-5 w-5 shrink-0 text-blue-600" />
                </div>

                {teamError && (
                  <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                    {teamError}
                  </div>
                )}

                <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div>
                    <label
                      htmlFor="team-name"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Admin Name
                    </label>
                    <input
                      id="team-name"
                      type="text"
                      required
                      minLength={2}
                      value={teamFormName}
                      onChange={(e) => setTeamFormName(e.target.value)}
                      placeholder="e.g. Ali Moderator"
                      className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="team-email"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Admin Email
                    </label>
                    <input
                      id="team-email"
                      type="email"
                      required
                      value={teamFormEmail}
                      onChange={(e) => setTeamFormEmail(e.target.value)}
                      placeholder="moderator@gmail.com"
                      className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="team-password"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Password <span className="font-normal text-slate-400">(min 8 chars)</span>
                    </label>
                    <div className="relative mt-1.5">
                      <input
                        id="team-password"
                        type={teamFormShowPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={teamFormPassword}
                        onChange={(e) => setTeamFormPassword(e.target.value)}
                        placeholder="Create strong password"
                        className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 pr-10 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setTeamFormShowPassword((s) => !s)}
                        aria-label={teamFormShowPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {teamFormShowPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="mt-5">
                  <p className="text-xs font-semibold text-slate-700">Permissions</p>
                  <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {PERMISSION_OPTIONS.map((opt) => {
                      const enabled = teamFormPerms[opt.key];
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() =>
                            setTeamFormPerms((prev) => ({
                              ...prev,
                              [opt.key]: !prev[opt.key],
                            }))
                          }
                          className={`flex items-start justify-between gap-3 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                            enabled
                              ? opt.highlight
                                ? 'border-blue-600 bg-blue-50/80'
                                : 'border-emerald-500 bg-emerald-50/60'
                              : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900">{opt.label}</p>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
                              {opt.description}
                            </p>
                          </div>
                          <span
                            className={`mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                              enabled
                                ? opt.highlight
                                  ? 'bg-blue-600 justify-end'
                                  : 'bg-emerald-600 justify-end'
                                : 'bg-slate-300 justify-start'
                            }`}
                          >
                            <span className="h-4 w-4 rounded-full bg-white shadow-xs" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-5 flex justify-end">
                  <button
                    type="submit"
                    disabled={teamCreateBusy}
                    className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <UserPlus className="h-4 w-4" />
                    {teamCreateBusy ? 'Adding Admin...' : 'Add Admin Account'}
                  </button>
                </div>
              </form>

              {/* Team Members List & Live Permission Matrix */}
              <div className="glass-panel overflow-hidden rounded-2xl">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Admin Directory & Link Access Controls
                    </h3>
                    <p className="text-xs text-slate-500">
                      Toggle &ldquo;Open &amp; Copy WhatsApp Links&rdquo; or any permission live at
                      any time. Changes take effect immediately.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void fetchTeamMembers()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh Team
                  </button>
                </div>

                {teamLoading ? (
                  <div className="space-y-3 p-5">
                    <div className="h-20 animate-pulse rounded-xl bg-slate-200" />
                    <div className="h-20 animate-pulse rounded-xl bg-slate-200" />
                  </div>
                ) : teamMembers.length === 0 ? (
                  <div className="px-6 py-10 text-center text-sm text-slate-500">
                    No admin accounts found.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {teamMembers.map((member) => {
                      const memberIsSuper = member.role === 'super_admin';
                      const busy = teamBusyId === member.id;
                      return (
                        <div key={member.id} className="space-y-4 p-5">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <h4 className="text-sm font-bold text-slate-900">
                                  {member.displayName}
                                </h4>
                                {memberIsSuper ? (
                                  <span className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                                    <ShieldCheck className="h-3 w-3" />
                                    Super Admin · Full Control
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                    Sub-Admin
                                  </span>
                                )}
                                {member.isActive ? (
                                  <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                    <CheckCircle2 className="h-3 w-3" />
                                    Active
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                                    <Ban className="h-3 w-3" />
                                    Disabled
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 font-mono text-xs text-slate-600">
                                {member.email}
                              </p>
                              <p className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                                Created: {formatExactDateTime(member.createdAt)} · Last Login:{' '}
                                {formatExactDateTime(member.lastLoginAt)}
                              </p>
                            </div>

                            {!memberIsSuper && (
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleToggleMemberActive(member)}
                                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 cursor-pointer ${
                                    member.isActive
                                      ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                      : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                  }`}
                                >
                                  {member.isActive ? 'Disable Access' : 'Activate'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setResetPwTarget(member);
                                    setResetPwValue('');
                                    setResetPwShow(false);
                                  }}
                                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                                >
                                  Reset Password
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setRemoveAdminTarget(member)}
                                  className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Remove
                                </button>
                              </div>
                            )}
                          </div>

                          {!memberIsSuper && (
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                              {PERMISSION_OPTIONS.map((opt) => {
                                const allowed = member.permissions[opt.key];
                                return (
                                  <button
                                    key={opt.key}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleToggleMemberPermission(member, opt.key)}
                                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors disabled:opacity-50 cursor-pointer ${
                                      allowed
                                        ? opt.highlight
                                          ? 'border-blue-300 bg-blue-50 text-blue-900'
                                          : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                                        : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100'
                                    }`}
                                  >
                                    <span className="truncate font-semibold">{opt.label}</span>
                                    <span
                                      className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                        allowed
                                          ? opt.highlight
                                            ? 'bg-blue-600 text-white'
                                            : 'bg-emerald-600 text-white'
                                          : 'bg-slate-200 text-slate-600'
                                      }`}
                                    >
                                      {allowed ? 'ON' : 'OFF'}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ACCOUNT SETTINGS (EMAIL + PASSWORD) */}
          {section === 'settings' && (
            <div className="glass-panel max-w-lg rounded-2xl p-5 sm:p-6">
              <h2 className="text-lg font-semibold text-slate-900">
                {isSuperAdmin ? 'Super Admin Account Settings' : 'Admin Account Settings'}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Update your account email, display name, or password. Current password is required
                to save changes.
              </p>

              {profileStatus && (
                <div
                  className={`mt-4 rounded-xl border p-3 text-xs ${
                    profileStatus.type === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-red-200 bg-red-50 text-red-800'
                  }`}
                >
                  {profileStatus.text}
                </div>
              )}

              <form onSubmit={handleProfileSave} className="mt-5 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Account Email
                  </label>
                  <input
                    type="email"
                    required
                    value={profileEmail}
                    onChange={(e) => setProfileEmail(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Display Name</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Current Password <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="border-t border-slate-200 pt-4">
                  <label className="block text-xs font-semibold text-slate-700">
                    New Password <span className="font-normal text-slate-400">(Optional, min 8 chars)</span>
                  </label>
                  <input
                    type="password"
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Leave blank to keep current password"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                  />
                </div>
                {newPassword && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Confirm New Password
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                )}
                <button
                  type="submit"
                  className="w-full rounded-xl bg-blue-600 px-4 py-3 text-xs font-semibold text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700 transition-all sm:w-auto cursor-pointer"
                >
                  Save Account Settings
                </button>
              </form>
            </div>
          )}
        </main>
      </div>

      {/* Reject Reason Modal */}
      <AnimatePresence>
        {rejectTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onSubmit={handleConfirmReject}
              className="glass-panel w-full max-w-md rounded-2xl p-6 shadow-2xl"
            >
              <h3 className="text-base font-semibold text-slate-900">
                Reject Submission {rejectTarget.reference_code}
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Provide a clear rejection reason for the permanent submission history.
              </p>
              <textarea
                rows={3}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="e.g. Expired invite link, spam group, or prohibited topic"
                className="mt-4 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
                >
                  Confirm Rejection
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Soft-Delete Confirmation Modal */}
      <AnimatePresence>
        {deleteTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="glass-panel w-full max-w-md rounded-2xl p-6 shadow-2xl"
            >
              <h3 className="text-base font-semibold text-slate-900">
                Archive & Remove {deleteTarget.reference_code}?
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                This removes the link from the active queue while permanently preserving its full
                record and deletion event in the audit history.
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
                >
                  Delete Submission
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Reset Sub-Admin Password Modal */}
      <AnimatePresence>
        {resetPwTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onSubmit={handleResetMemberPassword}
              className="glass-panel w-full max-w-md rounded-2xl p-6 shadow-2xl"
            >
              <h3 className="text-base font-semibold text-slate-900">
                Reset Password for {resetPwTarget.displayName}
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Set a new password (min 8 chars). Their active sessions will be signed out
                immediately.
              </p>
              <div className="relative mt-4">
                <input
                  type={resetPwShow ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={resetPwValue}
                  onChange={(e) => setResetPwValue(e.target.value)}
                  placeholder="Enter new password"
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 pr-10 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setResetPwShow((s) => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {resetPwShow ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetPwTarget(null)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetPwBusy}
                  className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  {resetPwBusy ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Remove Sub-Admin Confirmation Modal */}
      <AnimatePresence>
        {removeAdminTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="glass-panel w-full max-w-md rounded-2xl p-6 shadow-2xl"
            >
              <h3 className="text-base font-semibold text-slate-900">
                Remove Admin {removeAdminTarget.displayName}?
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                This will permanently delete the admin account ({removeAdminTarget.email}) and
                revoke all dashboard and link permissions immediately.
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRemoveAdminTarget(null)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={teamBusyId === removeAdminTarget.id}
                  onClick={() => void handleConfirmRemoveMember()}
                  className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                >
                  Remove Admin
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
