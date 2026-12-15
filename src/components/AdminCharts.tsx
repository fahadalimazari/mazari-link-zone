import { useState } from 'react';
import { motion } from 'motion/react';
import type { AnalyticsChartData, TimeSeriesPoint } from '../types';

interface AdminChartsProps {
  analytics: AnalyticsChartData;
  personal?: boolean;
}

type ChartGranularity = 'daily' | 'weekly' | 'monthly' | 'yearly';

export default function AdminCharts({ analytics, personal = false }: AdminChartsProps) {
  const [granularity, setGranularity] = useState<ChartGranularity>('daily');
  const [hoveredPoint, setHoveredPoint] = useState<TimeSeriesPoint | null>(null);

  const series: TimeSeriesPoint[] = analytics[granularity] || [];
  const maxTotal = Math.max(1, ...series.map((p) => p.total));

  const { kpis, categories } = analytics;
  const decided = kpis.approvedSubmissions + kpis.rejectedSubmissions;
  const approvedPct = decided > 0 ? Math.round((kpis.approvedSubmissions / decided) * 100) : 0;
  const rejectedPct = decided > 0 ? 100 - approvedPct : 0;

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      {/* Main Time-Series Bar Chart */}
      <div className="glass-panel rounded-2xl p-5 sm:p-6 xl:col-span-8">
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              {personal ? 'My Activity Trends' : 'Submission Trends'}
            </h3>
            <p className="text-xs text-slate-500">
              {granularity === 'daily' &&
                (personal
                  ? 'Your daily approval and rejection activity (last 30 days)'
                  : 'Daily submission volume (last 30 days)')}
              {granularity === 'weekly' &&
                (personal
                  ? 'Your weekly approval and rejection activity (last 12 weeks)'
                  : 'Weekly submission volume (last 12 weeks)')}
              {granularity === 'monthly' &&
                (personal
                  ? 'Your monthly approval and rejection activity (last 12 months)'
                  : 'Monthly submission volume (last 12 months)')}
              {granularity === 'yearly' &&
                (personal ? 'Your yearly approval and rejection activity' : 'Yearly submission volume')}
            </p>
          </div>

          <div className="grid grid-cols-4 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
            {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setGranularity(tab)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap cursor-pointer ${
                  granularity === tab
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        {/* Legend + Hover Breakdown */}
        <div className="mt-4 flex flex-col gap-2 text-xs sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-slate-700">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
              {personal ? 'Approved by me' : 'Approved'} ({kpis.approvedSubmissions})
            </span>
            {!personal && (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
                Pending ({kpis.pendingSubmissions})
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-red-500" />
              {personal ? 'Rejected by me' : 'Rejected'} ({kpis.rejectedSubmissions})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-blue-500" />
              {personal ? 'Copy-to-Approve' : 'Copied'} ({kpis.copiedSubmissions})
            </span>
          </div>

          <div className="min-h-[20px] font-mono text-[11px] tabular-nums text-slate-700">
            {hoveredPoint ? (
              <span>
                {hoveredPoint.period} · Total {hoveredPoint.total} (A:{hoveredPoint.approved}
                {!personal && ` / P:${hoveredPoint.pending}`} / R:{hoveredPoint.rejected} / C:
                {hoveredPoint.copied})
              </span>
            ) : (
              <span className="text-slate-400">Tap or hover any bar for details</span>
            )}
          </div>
        </div>

        {/* Responsive Bar Chart (zero horizontal overflow) */}
        <div className="mt-5 h-56 w-full overflow-hidden">
          {series.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">
              No chart intervals available.
            </div>
          ) : (
            <div className="flex h-full items-end gap-1 pt-4 sm:gap-1.5">
              {series.map((point, idx) => {
                const totalHeightPct = (point.total / maxTotal) * 100;
                const approvedPctBar = point.total > 0 ? (point.approved / point.total) * 100 : 0;
                const pendingPctBar = point.total > 0 ? (point.pending / point.total) * 100 : 0;
                const rejectedPctBar = point.total > 0 ? (point.rejected / point.total) * 100 : 0;

                const showLabel =
                  series.length <= 12 ||
                  idx === 0 ||
                  idx === series.length - 1 ||
                  idx % Math.ceil(series.length / 6) === 0;

                return (
                  <button
                    type="button"
                    key={point.period}
                    onMouseEnter={() => setHoveredPoint(point)}
                    onMouseLeave={() => setHoveredPoint(null)}
                    onClick={() => setHoveredPoint(point)}
                    className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end focus:outline-none"
                  >
                    <div className="relative flex h-44 w-full items-end justify-center">
                      {point.total > 0 ? (
                        <motion.div
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          transition={{ duration: 0.35, delay: Math.min(idx * 0.015, 0.25) }}
                          style={{
                            height: `${Math.max(10, totalHeightPct)}%`,
                            transformOrigin: 'bottom',
                          }}
                          className="flex w-full max-w-[26px] flex-col-reverse overflow-hidden rounded-t-md border border-slate-200 shadow-xs transition-opacity group-hover:opacity-85"
                        >
                          {approvedPctBar > 0 && (
                            <div
                              style={{ height: `${approvedPctBar}%` }}
                              className="w-full bg-emerald-500"
                            />
                          )}
                          {pendingPctBar > 0 && (
                            <div
                              style={{ height: `${pendingPctBar}%` }}
                              className="w-full bg-amber-500"
                            />
                          )}
                          {rejectedPctBar > 0 && (
                            <div
                              style={{ height: `${rejectedPctBar}%` }}
                              className="w-full bg-red-500"
                            />
                          )}
                        </motion.div>
                      ) : (
                        <div className="h-[2px] w-full max-w-[26px] bg-slate-200" />
                      )}
                    </div>
                    <span className="mt-2 h-4 font-mono text-[9px] text-slate-500 tabular-nums whitespace-nowrap sm:text-[10px]">
                      {showLabel ? point.label : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Approval vs Rejection & Category Breakdown */}
      <div className="flex flex-col gap-5 xl:col-span-4">
        <div className="glass-panel rounded-2xl p-5 sm:p-6">
          <h3 className="text-base font-semibold text-slate-900">Approval vs. Rejection</h3>
          <p className="mt-1 text-xs text-slate-500">
            {personal
              ? 'Your approval and rejection ratio'
              : 'Moderation ratio across all reviewed & copied links'}
          </p>

          <div className="mt-5">
            <div className="flex items-baseline justify-between font-mono tabular-nums">
              <span className="text-2xl font-bold text-emerald-600">{kpis.approvalRate}%</span>
              <span className="text-xs text-slate-500">
                {kpis.approvedSubmissions} approved / {kpis.rejectedSubmissions} rejected
              </span>
            </div>

            <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
              {decided > 0 ? (
                <>
                  <div
                    style={{ width: `${approvedPct}%` }}
                    className="bg-emerald-500 transition-all"
                  />
                  <div
                    style={{ width: `${rejectedPct}%` }}
                    className="bg-red-500 transition-all"
                  />
                </>
              ) : (
                <div className="w-full bg-slate-200" />
              )}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-200 pt-4 text-xs tabular-nums sm:grid-cols-4 xl:grid-cols-2">
              {!personal && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                  <span className="text-amber-800">Pending</span>
                  <p className="mt-0.5 font-mono font-bold text-amber-700">
                    {kpis.pendingSubmissions}
                  </p>
                </div>
              )}
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
                <span className="text-emerald-800">Approved</span>
                <p className="mt-0.5 font-mono font-bold text-emerald-700">
                  {kpis.approvedSubmissions}
                </p>
              </div>
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2">
                <span className="text-blue-800">Copied</span>
                <p className="mt-0.5 font-mono font-bold text-blue-700">
                  {kpis.copiedSubmissions}
                </p>
              </div>
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2">
                <span className="text-red-800">Rejected</span>
                <p className="mt-0.5 font-mono font-bold text-red-700">
                  {kpis.rejectedSubmissions}
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="glass-panel flex-1 rounded-2xl p-5 sm:p-6">
          <h3 className="text-base font-semibold text-slate-900">
            {personal ? 'Categories I Processed' : 'Top Categories'}
          </h3>
          <div className="mt-4 space-y-2.5">
            {categories.length === 0 ? (
              <p className="text-xs text-slate-400">No submissions categorized yet.</p>
            ) : (
              categories.slice(0, 5).map((cat) => (
                <div
                  key={cat.category}
                  className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                >
                  <span className="truncate font-medium text-slate-700">{cat.category}</span>
                  <span className="font-mono font-semibold text-blue-600 tabular-nums">
                    {cat.total}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
