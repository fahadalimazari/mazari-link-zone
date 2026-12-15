import { useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  AdminPerformanceActivity,
  AdminPerformanceDailyStat,
  AdminPerformanceDetail,
  AdminPerformanceSummary,
} from '../types';

interface PerformanceOverview {
  admins: AdminPerformanceSummary[];
  dailyStats: AdminPerformanceDailyStat[];
}

interface AdminPerformanceProps {
  onLogout: () => void;
}

function formatExactDateTime(value: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getActivityLabel(action: string) {
  const labels: Record<string, string> = {
    approved: 'Manual approval',
    copied_and_approved: 'Copy-to-Approve',
    created_approved: 'Created as approved',
    rejected: 'Rejected',
    admin_created: 'Admin created link',
    deleted: 'Link deleted',
    admin_login: 'Admin login',
    admin_bootstrapped: 'Admin initialized',
    admin_profile_updated: 'Profile updated',
    admin_member_created: 'Admin account created',
    admin_member_updated: 'Admin account updated',
    admin_member_removed: 'Admin account removed',
    cooldown_reset: 'Device cooldown reset',
    device_blocked: 'Device blocked',
    device_unblocked: 'Device unblocked',
  };
  return labels[action] || action.replace(/_/g, ' ');
}

function getActivityTone(action: string) {
  if (action === 'rejected') return 'text-red-700';
  if (['approved', 'copied_and_approved', 'created_approved'].includes(action)) {
    return 'text-emerald-700';
  }
  return 'text-slate-700';
}

function DateFilters({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  onClear,
}: {
  startDate: string;
  endDate: string;
  onStartDateChange: (value: string) => void;
  onEndDateChange: (value: string) => void;
  onClear: () => void;
}) {
  return (
    <div className="glass-panel flex flex-wrap items-end gap-3 rounded-2xl p-4">
      <label className="block text-xs font-medium text-slate-600">
        From
        <input
          type="date"
          value={startDate}
          onChange={(event) => onStartDateChange(event.target.value)}
          className="mt-1 block min-h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800 focus:border-blue-600 focus:bg-white focus:outline-none"
        />
      </label>
      <label className="block text-xs font-medium text-slate-600">
        To
        <input
          type="date"
          value={endDate}
          onChange={(event) => onEndDateChange(event.target.value)}
          className="mt-1 block min-h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800 focus:border-blue-600 focus:bg-white focus:outline-none"
        />
      </label>
      <button
        type="button"
        onClick={onClear}
        className="min-h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
      >
        Clear dates
      </button>
      <p className="text-[11px] text-slate-500">
        Totals are all-time; date filters apply to daily statistics and activity history.
      </p>
    </div>
  );
}

function PerformanceActivityTable({ activities }: { activities: AdminPerformanceActivity[] }) {
  if (activities.length === 0) {
    return (
      <div className="px-6 py-10 text-center text-sm text-slate-500">
        No activity recorded for this date range.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
          <tr>
            <th className="px-4 py-3.5">Date & Time</th>
            <th className="px-4 py-3.5">Action</th>
            <th className="px-4 py-3.5">Link / Reference</th>
            <th className="px-4 py-3.5">Details</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {activities.map((activity) => (
            <tr key={activity.id} className="hover:bg-slate-50/70">
              <td className="whitespace-nowrap px-4 py-4 font-mono text-xs text-slate-600 tabular-nums">
                {formatExactDateTime(activity.created_at)}
              </td>
              <td className={`px-4 py-4 text-xs font-semibold ${getActivityTone(activity.action)}`}>
                {getActivityLabel(activity.action)}
              </td>
              <td className="max-w-sm px-4 py-4">
                {activity.reference_code && (
                  <p className="font-mono text-xs font-semibold text-slate-800">
                    {activity.reference_code}
                  </p>
                )}
                {activity.group_name && (
                  <p className="mt-0.5 text-xs text-slate-700">{activity.group_name}</p>
                )}
                {activity.canonical_url && (
                  <a
                    href={activity.canonical_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-0.5 block break-all font-mono text-[11px] text-blue-700 hover:underline"
                  >
                    {activity.canonical_url}
                  </a>
                )}
                {!activity.reference_code && !activity.group_name && !activity.canonical_url && (
                  <span className="text-xs text-slate-400">—</span>
                )}
              </td>
              <td className="px-4 py-4 text-xs text-slate-600">
                {activity.category && <p>Category: {activity.category}</p>}
                {activity.rejection_reason && (
                  <p className="mt-1 text-red-700">Reason: {activity.rejection_reason}</p>
                )}
                {!activity.category && !activity.rejection_reason && (
                  <span className="text-slate-400">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AdminPerformance({ onLogout }: AdminPerformanceProps) {
  const [overview, setOverview] = useState<PerformanceOverview | null>(null);
  const [selectedAdmin, setSelectedAdmin] = useState<AdminPerformanceSummary | null>(null);
  const [detail, setDetail] = useState<AdminPerformanceDetail | null>(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const timezoneOffsetMinutes = new Date().getTimezoneOffset();

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams();
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      params.set('timezoneOffsetMinutes', String(timezoneOffsetMinutes));
      if (selectedAdmin) params.set('page', String(page));

      const endpoint = selectedAdmin
        ? selectedAdmin.id === null
          ? '/api/admin/performance/unknown'
          : `/api/admin/performance/${selectedAdmin.id}`
        : '/api/admin/performance';
      const query = params.toString();
      try {
        const response = await apiFetch(`${endpoint}${query ? `?${query}` : ''}`);
        if (response.status === 401) {
          onLogout();
          return;
        }
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || 'Unable to load Admin Performance.');
        }
        if (!active) return;
        if (selectedAdmin) {
          setDetail(data as AdminPerformanceDetail);
        } else {
          setOverview(data as PerformanceOverview);
        }
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error ? loadError.message : 'Unable to load Admin Performance.'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [endDate, onLogout, page, selectedAdmin, startDate, timezoneOffsetMinutes]);

  const clearDates = () => {
    setStartDate('');
    setEndDate('');
    setPage(1);
  };

  const openAdmin = (admin: AdminPerformanceSummary) => {
    setSelectedAdmin(admin);
    setDetail(null);
    setPage(1);
  };

  const goBack = () => {
    setSelectedAdmin(null);
    setDetail(null);
    setPage(1);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            {selectedAdmin ? 'Admin Activity Details' : 'Admin Performance'}
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            {selectedAdmin
              ? `${selectedAdmin.displayName} · ${selectedAdmin.email}`
              : 'Compare recorded approval, rejection, and Admin activity across accounts.'}
          </p>
        </div>
        {selectedAdmin && (
          <button
            type="button"
            onClick={goBack}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Admins
          </button>
        )}
      </div>

      <DateFilters
        startDate={startDate}
        endDate={endDate}
        onStartDateChange={(value) => {
          setStartDate(value);
          setPage(1);
        }}
        onEndDateChange={(value) => {
          setEndDate(value);
          setPage(1);
        }}
        onClear={clearDates}
      />

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="glass-panel flex items-center justify-center gap-2 rounded-2xl p-10 text-sm text-slate-500">
          <RefreshCw className="h-4 w-4 animate-spin text-blue-600" />
          Loading Admin Performance...
        </div>
      ) : selectedAdmin ? (
        detail && (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                ['Total Approved', detail.totals.approved, 'text-emerald-700'],
                ['Total Rejected', detail.totals.rejected, 'text-red-700'],
                ['Total Processed', detail.totals.processed, 'text-slate-900'],
                ['Last Activity', formatExactDateTime(detail.totals.lastActivityAt), 'text-slate-700'],
              ].map(([label, value, tone]) => (
                <div key={String(label)} className="glass-panel rounded-2xl p-4">
                  <p className="text-xs font-medium text-slate-500">{label}</p>
                  <p className={`mt-1 break-words text-sm font-semibold ${tone}`}>
                    {typeof value === 'number' ? value.toLocaleString() : value}
                  </p>
                </div>
              ))}
            </div>

            <div className="glass-panel overflow-hidden rounded-2xl">
              <div className="border-b border-slate-200 px-4 py-3.5">
                <h3 className="text-sm font-semibold text-slate-800">Date-wise Decisions</h3>
              </div>
              {detail.dailyStats.length === 0 ? (
                <p className="px-5 py-7 text-center text-xs text-slate-500">
                  No approvals or rejections in this date range.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Date</th>
                        <th className="px-4 py-3">Approved</th>
                        <th className="px-4 py-3">Rejected</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {detail.dailyStats.map((row) => (
                        <tr key={row.activity_date}>
                          <td className="px-4 py-3 font-mono text-xs text-slate-700">
                            {row.activity_date}
                          </td>
                          <td className="px-4 py-3 text-xs font-semibold text-emerald-700">
                            {row.approved_count}
                          </td>
                          <td className="px-4 py-3 text-xs font-semibold text-red-700">
                            {row.rejected_count}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="glass-panel overflow-hidden rounded-2xl">
              <div className="border-b border-slate-200 px-4 py-3.5">
                <h3 className="text-sm font-semibold text-slate-800">Complete Activity History</h3>
              </div>
              <PerformanceActivityTable activities={detail.activities} />
              {detail.totalPages > 1 && (
                <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-500">
                  <span>
                    Page {detail.page} of {detail.totalPages} ({detail.total} activities)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((current) => current - 1)}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40 cursor-pointer"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={page >= detail.totalPages}
                      onClick={() => setPage((current) => current + 1)}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )
      ) : (
        overview && (
          <>
            <div className="glass-panel overflow-hidden rounded-2xl">
              <div className="border-b border-slate-200 px-4 py-3.5">
                <h3 className="text-sm font-semibold text-slate-800">All Admins</h3>
              </div>
              {overview.admins.length === 0 ? (
                <p className="px-5 py-9 text-center text-sm text-slate-500">
                  No Admin accounts are registered.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <tr>
                        <th className="px-4 py-3.5">Admin</th>
                        <th className="px-4 py-3.5">Email</th>
                        <th className="px-4 py-3.5">Approved</th>
                        <th className="px-4 py-3.5">Rejected</th>
                        <th className="px-4 py-3.5">Processed</th>
                        <th className="px-4 py-3.5">Last Activity</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {overview.admins.map((admin, index) => (
                        <tr key={admin.id ?? `unknown-${index}`} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3.5">
                            <button
                              type="button"
                              onClick={() => openAdmin(admin)}
                              className="text-left text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                            >
                              {admin.displayName}
                            </button>
                          </td>
                          <td className="px-4 py-3.5 text-xs text-slate-600">{admin.email}</td>
                          <td className="px-4 py-3.5 text-xs font-semibold text-emerald-700">
                            {admin.approved}
                          </td>
                          <td className="px-4 py-3.5 text-xs font-semibold text-red-700">
                            {admin.rejected}
                          </td>
                          <td className="px-4 py-3.5 text-xs font-semibold text-slate-800">
                            {admin.processed}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 font-mono text-[11px] text-slate-500">
                            {formatExactDateTime(admin.lastActivityAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="glass-panel overflow-hidden rounded-2xl">
              <div className="border-b border-slate-200 px-4 py-3.5">
                <h3 className="text-sm font-semibold text-slate-800">Date-wise Approval & Rejection</h3>
              </div>
              {overview.dailyStats.length === 0 ? (
                <p className="px-5 py-9 text-center text-sm text-slate-500">
                  No approvals or rejections recorded for these dates.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <tr>
                        <th className="px-4 py-3.5">Date</th>
                        <th className="px-4 py-3.5">Admin</th>
                        <th className="px-4 py-3.5">Approved</th>
                        <th className="px-4 py-3.5">Rejected</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {overview.dailyStats.map((row, index) => (
                        <tr key={`${row.admin_id ?? 'unknown'}-${row.activity_date}-${index}`}>
                          <td className="px-4 py-3 font-mono text-xs text-slate-700">
                            {row.activity_date}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-700">
                            {row.admin_name}
                            <span className="ml-1 text-slate-500">({row.admin_email})</span>
                          </td>
                          <td className="px-4 py-3 text-xs font-semibold text-emerald-700">
                            {row.approved_count}
                          </td>
                          <td className="px-4 py-3 text-xs font-semibold text-red-700">
                            {row.rejected_count}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )
      )}
    </div>
  );
}
