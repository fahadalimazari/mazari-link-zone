export type SubmissionStatus = 'pending' | 'approved' | 'rejected' | 'copied' | 'deleted';

export interface DeviceSubmissionSummary {
  reference_code: string;
  canonical_url: string;
  group_name: string | null;
  category: string | null;
  status: SubmissionStatus;
  rejection_reason: string | null;
  submitted_at: string;
  reviewed_at: string | null;
}

export interface PublicStatusResponse {
  canSubmit: boolean;
  // Anti-spam auto-stop (3 random 30-minute pauses per day). Optional so
  // the frontend still works against an older backend during deploys.
  submissionsPaused?: boolean;
  pauseResumesAt?: string | null;
  pauseRemainingSeconds?: number;
  isBlocked: boolean;
  blockReason: string | null;
  inCooldown: boolean;
  unlocksAt: string | null;
  remainingSeconds: number;
  serverTime: string;
  deviceReference: string;
  categories: string[];
  recentSubmissions: DeviceSubmissionSummary[];
}

export interface PublicStatsResponse {
  submittedToday: number;
  totalSubmitted: number;
}

export interface ChallengeResponse {
  mode: 'turnstile' | 'none';
  siteKey?: string;
}

export interface KpiSummary {
  totalSubmissions: number;
  todaySubmissions: number;
  yesterdaySubmissions: number;
  thisWeekSubmissions: number;
  thisMonthSubmissions: number;
  previousMonthSubmissions: number;
  thisYearSubmissions: number;
  pendingSubmissions: number;
  approvedSubmissions: number;
  rejectedSubmissions: number;
  copiedSubmissions: number;
  deletedSubmissions: number;
  approvalRate: number;
  rejectionRate: number;
}

export interface TimeSeriesPoint {
  label: string;
  period: string;
  total: number;
  approved: number;
  rejected: number;
  copied: number;
  pending: number;
}

export interface CategoryBreakdownItem {
  category: string;
  total: number;
  approved: number;
  rejected: number;
  copied: number;
  pending: number;
}

export interface AnalyticsChartData {
  kpis: KpiSummary;
  daily: TimeSeriesPoint[];
  weekly: TimeSeriesPoint[];
  monthly: TimeSeriesPoint[];
  yearly: TimeSeriesPoint[];
  categories: CategoryBreakdownItem[];
}

export interface GlobalAnalyticsResponse extends AnalyticsChartData {
  scope: 'all';
  personalAnalytics: AnalyticsChartData;
}

export interface PersonalAnalyticsResponse extends AnalyticsChartData {
  scope: 'personal';
}

export type AnalyticsResponse = GlobalAnalyticsResponse | PersonalAnalyticsResponse;

export interface AdminSubmissionRecord {
  id: number;
  reference_code: string;
  device_id: number;
  device_uuid_snapshot: string;
  raw_url: string;
  canonical_url: string;
  invite_code: string;
  group_name: string | null;
  category: string | null;
  status: SubmissionStatus;
  rejection_reason: string | null;
  spam_score: number;
  submitted_at: string;
  reviewed_at: string | null;
  reviewed_by_admin_id: number | null;
  reviewed_by_name: string | null;
  reviewed_by_email: string | null;
  copied_at: string | null;
  copied_by_admin_id: number | null;
  copied_by_name: string | null;
  copied_by_email: string | null;
  deleted_at: string | null;
  device_blocked: number;
}

export interface AdminDeviceRecord {
  id: number;
  device_uuid: string;
  is_blocked: number;
  block_reason: string | null;
  last_submitted_at: string | null;
  cooldown_reset_at: string | null;
  total_submissions: number;
  first_seen_at: string;
  last_seen_at: string;
}

export interface AuditLogRecord {
  id: number;
  submission_id: number | null;
  reference_code: string | null;
  action: string;
  actor_type: string;
  actor_identifier: string;
  snapshot: string;
  created_at: string;
}

export interface AdminPerformanceSummary {
  id: number | null;
  displayName: string;
  email: string;
  approved: number;
  rejected: number;
  processed: number;
  lastActivityAt: string | null;
}

export interface AdminPerformanceDailyStat {
  admin_id: number | null;
  admin_name: string;
  admin_email: string;
  activity_date: string;
  approved_count: number;
  rejected_count: number;
}

export interface AdminPerformanceDayTotal {
  activity_date: string;
  approved_count: number;
  rejected_count: number;
}

export interface AdminPerformanceActivity {
  id: number;
  action: string;
  submission_id: number | null;
  reference_code: string | null;
  actor_admin_id: number | null;
  actor_name: string;
  actor_email: string;
  group_name: string | null;
  category: string | null;
  canonical_url: string | null;
  rejection_reason: string | null;
  created_at: string;
}

export interface AdminPerformanceDetail {
  admin: {
    id: number | null;
    displayName: string;
    email: string;
  };
  totals: {
    approved: number;
    rejected: number;
    processed: number;
    lastActivityAt: string | null;
  };
  dailyStats: AdminPerformanceDayTotal[];
  activities: AdminPerformanceActivity[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  dateRange: {
    startDate: string | null;
    endDate: string | null;
    timezoneOffsetMinutes: number;
  };
}

export type AdminRole = 'super_admin' | 'admin';

export interface AdminPermissions {
  canOpenLinks: boolean;
  canReview: boolean;
  canUpload: boolean;
  canDelete: boolean;
  canManageDevices: boolean;
  canExport: boolean;
  canViewAudit: boolean;
}

export interface AdminUser {
  id?: number;
  adminId?: number;
  email: string;
  displayName: string;
  role: AdminRole;
  permissions: AdminPermissions;
  lastLoginAt?: string | null;
}

export interface AdminTeamMember {
  id: number;
  email: string;
  displayName: string;
  role: AdminRole;
  permissions: AdminPermissions;
  isActive: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}
