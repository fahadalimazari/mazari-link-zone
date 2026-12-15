import type { D1DatabaseLike } from './types.ts';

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

function sanitizeOffsetModifier(tzOffsetMinutes: number): string {
  const clamped = Math.max(-720, Math.min(840, Math.trunc(tzOffsetMinutes || 0)));
  const shiftMinutes = -clamped;
  return `${shiftMinutes >= 0 ? '+' : ''}${shiftMinutes} minutes`;
}

export function getApprovedAuditCondition(alias: string): string {
  return `(
    ${alias}.action IN ('approved', 'copied_and_approved', 'created_approved')
    OR (
      ${alias}.action = 'admin_created'
      AND json_extract(${alias}.snapshot, '$.status') = 'approved'
    )
  )`;
}

export async function getKpiSummary(
  db: D1DatabaseLike,
  tzOffsetMinutes = 0
): Promise<KpiSummary> {
  const mod = sanitizeOffsetModifier(tzOffsetMinutes);

  const row =
    (await db
      .prepare(
        `
      WITH local_now AS (
        SELECT datetime('now', ?) AS now_dt
      ),
      bounds AS (
        SELECT
          date(now_dt) AS today_date,
          date(now_dt, '-1 day') AS yesterday_date,
          date(now_dt, 'weekday 0', '-6 days') AS week_start_date,
          date(now_dt, 'start of month') AS month_start_date,
          date(now_dt, 'start of month', '-1 month') AS prev_month_start_date,
          date(now_dt, 'start of year') AS year_start_date
        FROM local_now
      )
      SELECT
        SUM(CASE WHEN s.deleted_at IS NULL THEN 1 ELSE 0 END) AS totalSubmissions,
        SUM(CASE WHEN s.deleted_at IS NULL AND date(datetime(s.submitted_at, ?)) = b.today_date THEN 1 ELSE 0 END) AS todaySubmissions,
        SUM(CASE WHEN s.deleted_at IS NULL AND date(datetime(s.submitted_at, ?)) = b.yesterday_date THEN 1 ELSE 0 END) AS yesterdaySubmissions,
        SUM(CASE WHEN s.deleted_at IS NULL AND date(datetime(s.submitted_at, ?)) >= b.week_start_date THEN 1 ELSE 0 END) AS thisWeekSubmissions,
        SUM(CASE WHEN s.deleted_at IS NULL AND date(datetime(s.submitted_at, ?)) >= b.month_start_date THEN 1 ELSE 0 END) AS thisMonthSubmissions,
        SUM(CASE WHEN s.deleted_at IS NULL AND date(datetime(s.submitted_at, ?)) >= b.prev_month_start_date AND date(datetime(s.submitted_at, ?)) < b.month_start_date THEN 1 ELSE 0 END) AS previousMonthSubmissions,
        SUM(CASE WHEN s.deleted_at IS NULL AND date(datetime(s.submitted_at, ?)) >= b.year_start_date THEN 1 ELSE 0 END) AS thisYearSubmissions,
        SUM(CASE WHEN s.deleted_at IS NULL AND s.status = 'pending' AND s.copied_at IS NULL THEN 1 ELSE 0 END) AS pendingSubmissions,
        SUM(CASE WHEN s.deleted_at IS NULL AND s.status = 'approved' THEN 1 ELSE 0 END) AS approvedSubmissions,
        SUM(CASE WHEN s.deleted_at IS NULL AND s.status = 'rejected' THEN 1 ELSE 0 END) AS rejectedSubmissions,
        SUM(CASE WHEN s.deleted_at IS NULL AND s.copied_at IS NOT NULL THEN 1 ELSE 0 END) AS copiedSubmissions,
        SUM(CASE WHEN s.deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS deletedSubmissions
      FROM submissions s
      CROSS JOIN bounds b
    `
      )
      .bind(mod, mod, mod, mod, mod, mod, mod, mod)
      .first<Record<string, number | null>>()) ?? {};

  const totalSubmissions = row.totalSubmissions ?? 0;
  const approvedSubmissions = row.approvedSubmissions ?? 0;
  const rejectedSubmissions = row.rejectedSubmissions ?? 0;
  const decided = approvedSubmissions + rejectedSubmissions;

  return {
    totalSubmissions,
    todaySubmissions: row.todaySubmissions ?? 0,
    yesterdaySubmissions: row.yesterdaySubmissions ?? 0,
    thisWeekSubmissions: row.thisWeekSubmissions ?? 0,
    thisMonthSubmissions: row.thisMonthSubmissions ?? 0,
    previousMonthSubmissions: row.previousMonthSubmissions ?? 0,
    thisYearSubmissions: row.thisYearSubmissions ?? 0,
    pendingSubmissions: row.pendingSubmissions ?? 0,
    approvedSubmissions,
    rejectedSubmissions,
    copiedSubmissions: row.copiedSubmissions ?? 0,
    deletedSubmissions: row.deletedSubmissions ?? 0,
    approvalRate: decided > 0 ? Math.round((approvedSubmissions / decided) * 1000) / 10 : 0,
    rejectionRate: decided > 0 ? Math.round((rejectedSubmissions / decided) * 1000) / 10 : 0,
  };
}

export async function getAnalyticsSeries(
  db: D1DatabaseLike,
  params: {
    tzOffsetMinutes?: number;
    startDate?: string;
    endDate?: string;
  }
): Promise<{
  daily: TimeSeriesPoint[];
  weekly: TimeSeriesPoint[];
  monthly: TimeSeriesPoint[];
  yearly: TimeSeriesPoint[];
  categories: CategoryBreakdownItem[];
}> {
  const mod = sanitizeOffsetModifier(params.tzOffsetMinutes ?? 0);

  const hasCustomRange =
    Boolean(params.startDate && /^\d{4}-\d{2}-\d{2}$/.test(params.startDate)) &&
    Boolean(params.endDate && /^\d{4}-\d{2}-\d{2}$/.test(params.endDate));

  const dailyQuery = hasCustomRange
    ? db
        .prepare(
          `
          WITH RECURSIVE days(d) AS (
            SELECT date(?)
            UNION ALL
            SELECT date(d, '+1 day') FROM days WHERE d < date(?)
          )
          SELECT
            days.d AS period,
            strftime('%m/%d', days.d) AS label,
            COUNT(s.id) AS total,
            COALESCE(SUM(CASE WHEN s.status = 'approved' THEN 1 ELSE 0 END), 0) AS approved,
            COALESCE(SUM(CASE WHEN s.status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
            COALESCE(SUM(CASE WHEN s.copied_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS copied,
            COALESCE(SUM(CASE WHEN s.status = 'pending' AND s.copied_at IS NULL THEN 1 ELSE 0 END), 0) AS pending
          FROM days
          LEFT JOIN submissions s
            ON date(datetime(s.submitted_at, ?)) = days.d
            AND s.deleted_at IS NULL
          GROUP BY days.d
          ORDER BY days.d ASC
          LIMIT 90
        `
        )
        .bind(params.startDate!, params.endDate!, mod)
    : db
        .prepare(
          `
          WITH RECURSIVE days(d) AS (
            SELECT date('now', ?, '-29 days')
            UNION ALL
            SELECT date(d, '+1 day') FROM days WHERE d < date('now', ?)
          )
          SELECT
            days.d AS period,
            strftime('%m/%d', days.d) AS label,
            COUNT(s.id) AS total,
            COALESCE(SUM(CASE WHEN s.status = 'approved' THEN 1 ELSE 0 END), 0) AS approved,
            COALESCE(SUM(CASE WHEN s.status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
            COALESCE(SUM(CASE WHEN s.copied_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS copied,
            COALESCE(SUM(CASE WHEN s.status = 'pending' AND s.copied_at IS NULL THEN 1 ELSE 0 END), 0) AS pending
          FROM days
          LEFT JOIN submissions s
            ON date(datetime(s.submitted_at, ?)) = days.d
            AND s.deleted_at IS NULL
          GROUP BY days.d
          ORDER BY days.d ASC
        `
        )
        .bind(mod, mod, mod);

  const weeklyQuery = db
    .prepare(
      `
      WITH RECURSIVE weeks(w_start) AS (
        SELECT date('now', ?, 'weekday 0', '-6 days', '-77 days')
        UNION ALL
        SELECT date(w_start, '+7 days') FROM weeks WHERE w_start < date('now', ?, 'weekday 0', '-6 days')
      )
      SELECT
        weeks.w_start AS period,
        strftime('%m/%d', weeks.w_start) AS label,
        COUNT(s.id) AS total,
        COALESCE(SUM(CASE WHEN s.status = 'approved' THEN 1 ELSE 0 END), 0) AS approved,
        COALESCE(SUM(CASE WHEN s.status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
        COALESCE(SUM(CASE WHEN s.copied_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS copied,
        COALESCE(SUM(CASE WHEN s.status = 'pending' AND s.copied_at IS NULL THEN 1 ELSE 0 END), 0) AS pending
      FROM weeks
      LEFT JOIN submissions s
        ON date(datetime(s.submitted_at, ?)) >= weeks.w_start
        AND date(datetime(s.submitted_at, ?)) < date(weeks.w_start, '+7 days')
        AND s.deleted_at IS NULL
      GROUP BY weeks.w_start
      ORDER BY weeks.w_start ASC
    `
    )
    .bind(mod, mod, mod, mod);

  const monthlyQuery = db
    .prepare(
      `
      WITH RECURSIVE months(m_start) AS (
        SELECT date('now', ?, 'start of month', '-11 months')
        UNION ALL
        SELECT date(m_start, '+1 month') FROM months WHERE m_start < date('now', ?, 'start of month')
      )
      SELECT
        strftime('%Y-%m', months.m_start) AS period,
        strftime('%b %y', months.m_start) AS label,
        COUNT(s.id) AS total,
        COALESCE(SUM(CASE WHEN s.status = 'approved' THEN 1 ELSE 0 END), 0) AS approved,
        COALESCE(SUM(CASE WHEN s.status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
        COALESCE(SUM(CASE WHEN s.copied_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS copied,
        COALESCE(SUM(CASE WHEN s.status = 'pending' AND s.copied_at IS NULL THEN 1 ELSE 0 END), 0) AS pending
      FROM months
      LEFT JOIN submissions s
        ON strftime('%Y-%m', datetime(s.submitted_at, ?)) = strftime('%Y-%m', months.m_start)
        AND s.deleted_at IS NULL
      GROUP BY months.m_start
      ORDER BY months.m_start ASC
    `
    )
    .bind(mod, mod, mod);

  const yearlyQuery = db
    .prepare(
      `
      WITH RECURSIVE years(y_num) AS (
        SELECT COALESCE(MIN(CAST(strftime('%Y', datetime(submitted_at, ?)) AS INTEGER)), CAST(strftime('%Y', datetime('now', ?)) AS INTEGER))
        FROM submissions
        WHERE deleted_at IS NULL
        UNION ALL
        SELECT y_num + 1 FROM years WHERE y_num < CAST(strftime('%Y', datetime('now', ?)) AS INTEGER)
      )
      SELECT
        CAST(years.y_num AS TEXT) AS period,
        CAST(years.y_num AS TEXT) AS label,
        COUNT(s.id) AS total,
        COALESCE(SUM(CASE WHEN s.status = 'approved' THEN 1 ELSE 0 END), 0) AS approved,
        COALESCE(SUM(CASE WHEN s.status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
        COALESCE(SUM(CASE WHEN s.copied_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS copied,
        COALESCE(SUM(CASE WHEN s.status = 'pending' AND s.copied_at IS NULL THEN 1 ELSE 0 END), 0) AS pending
      FROM years
      LEFT JOIN submissions s
        ON CAST(strftime('%Y', datetime(s.submitted_at, ?)) AS INTEGER) = years.y_num
        AND s.deleted_at IS NULL
      GROUP BY years.y_num
      ORDER BY years.y_num ASC
    `
    )
    .bind(mod, mod, mod, mod);

  const categoriesQuery = db.prepare(
    `
      SELECT
        COALESCE(NULLIF(TRIM(category), ''), 'Uncategorized') AS category,
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END), 0) AS approved,
        COALESCE(SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
        COALESCE(SUM(CASE WHEN copied_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS copied,
        COALESCE(SUM(CASE WHEN status = 'pending' AND copied_at IS NULL THEN 1 ELSE 0 END), 0) AS pending
      FROM submissions
      WHERE deleted_at IS NULL
      GROUP BY COALESCE(NULLIF(TRIM(category), ''), 'Uncategorized')
      ORDER BY total DESC
    `
  );

  const [dailyRes, weeklyRes, monthlyRes, yearlyRes, categoriesRes] = await Promise.all([
    dailyQuery.all<TimeSeriesPoint>(),
    weeklyQuery.all<TimeSeriesPoint>(),
    monthlyQuery.all<TimeSeriesPoint>(),
    yearlyQuery.all<TimeSeriesPoint>(),
    categoriesQuery.all<CategoryBreakdownItem>(),
  ]);

  return {
    daily: dailyRes.results,
    weekly: weeklyRes.results,
    monthly: monthlyRes.results,
    yearly: yearlyRes.results,
    categories: categoriesRes.results,
  };
}

export interface AdminActivityAnalytics {
  kpis: KpiSummary;
  daily: TimeSeriesPoint[];
  weekly: TimeSeriesPoint[];
  monthly: TimeSeriesPoint[];
  yearly: TimeSeriesPoint[];
  categories: CategoryBreakdownItem[];
}

export async function getAdminActivityAnalytics(
  db: D1DatabaseLike,
  adminId: number,
  tzOffsetMinutes = 0
): Promise<AdminActivityAnalytics> {
  const mod = sanitizeOffsetModifier(tzOffsetMinutes);
  const approvedCondition = getApprovedAuditCondition('l');
  const processedCondition = `(${approvedCondition} OR l.action = 'rejected')`;
  const kpiRow = await db
    .prepare(
      `
      WITH local_now AS (
        SELECT datetime('now', ?) AS now_dt
      ),
      bounds AS (
        SELECT
          date(now_dt) AS today_date,
          date(now_dt, '-1 day') AS yesterday_date,
          date(now_dt, 'weekday 0', '-6 days') AS week_start_date,
          date(now_dt, 'start of month') AS month_start_date,
          date(now_dt, 'start of month', '-1 month') AS prev_month_start_date,
          date(now_dt, 'start of year') AS year_start_date
        FROM local_now
      )
      SELECT
        COUNT(l.id) AS totalSubmissions,
        COALESCE(SUM(CASE WHEN date(datetime(l.created_at, ?)) = b.today_date THEN 1 ELSE 0 END), 0) AS todaySubmissions,
        COALESCE(SUM(CASE WHEN date(datetime(l.created_at, ?)) = b.yesterday_date THEN 1 ELSE 0 END), 0) AS yesterdaySubmissions,
        COALESCE(SUM(CASE WHEN date(datetime(l.created_at, ?)) >= b.week_start_date THEN 1 ELSE 0 END), 0) AS thisWeekSubmissions,
        COALESCE(SUM(CASE WHEN date(datetime(l.created_at, ?)) >= b.month_start_date THEN 1 ELSE 0 END), 0) AS thisMonthSubmissions,
        COALESCE(SUM(CASE WHEN date(datetime(l.created_at, ?)) >= b.prev_month_start_date
          AND date(datetime(l.created_at, ?)) < b.month_start_date THEN 1 ELSE 0 END), 0) AS previousMonthSubmissions,
        COALESCE(SUM(CASE WHEN date(datetime(l.created_at, ?)) >= b.year_start_date THEN 1 ELSE 0 END), 0) AS thisYearSubmissions,
        0 AS pendingSubmissions,
        COALESCE(SUM(CASE WHEN ${approvedCondition} THEN 1 ELSE 0 END), 0) AS approvedSubmissions,
        COALESCE(SUM(CASE WHEN l.action = 'rejected' THEN 1 ELSE 0 END), 0) AS rejectedSubmissions,
        COALESCE(SUM(CASE WHEN l.action = 'copied_and_approved' THEN 1 ELSE 0 END), 0) AS copiedSubmissions,
        0 AS deletedSubmissions
      FROM audit_logs l
      CROSS JOIN bounds b
      WHERE l.actor_type = 'admin' AND l.actor_admin_id = ? AND ${processedCondition}
    `
    )
    .bind(mod, mod, mod, mod, mod, mod, mod, mod, adminId)
    .first<Record<string, number | null>>();

  const approvedSubmissions = Number(kpiRow?.approvedSubmissions ?? 0);
  const rejectedSubmissions = Number(kpiRow?.rejectedSubmissions ?? 0);
  const decided = approvedSubmissions + rejectedSubmissions;
  const kpis: KpiSummary = {
    totalSubmissions: Number(kpiRow?.totalSubmissions ?? 0),
    todaySubmissions: Number(kpiRow?.todaySubmissions ?? 0),
    yesterdaySubmissions: Number(kpiRow?.yesterdaySubmissions ?? 0),
    thisWeekSubmissions: Number(kpiRow?.thisWeekSubmissions ?? 0),
    thisMonthSubmissions: Number(kpiRow?.thisMonthSubmissions ?? 0),
    previousMonthSubmissions: Number(kpiRow?.previousMonthSubmissions ?? 0),
    thisYearSubmissions: Number(kpiRow?.thisYearSubmissions ?? 0),
    pendingSubmissions: 0,
    approvedSubmissions,
    rejectedSubmissions,
    copiedSubmissions: Number(kpiRow?.copiedSubmissions ?? 0),
    deletedSubmissions: 0,
    approvalRate: decided > 0 ? Math.round((approvedSubmissions / decided) * 1000) / 10 : 0,
    rejectionRate: decided > 0 ? Math.round((rejectedSubmissions / decided) * 1000) / 10 : 0,
  };

  const dailyQuery = db
    .prepare(
      `
      WITH RECURSIVE days(d) AS (
        SELECT date('now', ?, '-29 days')
        UNION ALL
        SELECT date(d, '+1 day') FROM days WHERE d < date('now', ?)
      )
      SELECT
        days.d AS period,
        strftime('%m/%d', days.d) AS label,
        COUNT(l.id) AS total,
        COALESCE(SUM(CASE WHEN ${approvedCondition} THEN 1 ELSE 0 END), 0) AS approved,
        COALESCE(SUM(CASE WHEN l.action = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
        COALESCE(SUM(CASE WHEN l.action = 'copied_and_approved' THEN 1 ELSE 0 END), 0) AS copied,
        0 AS pending
      FROM days
      LEFT JOIN audit_logs l
        ON date(datetime(l.created_at, ?)) = days.d
        AND l.actor_type = 'admin'
        AND l.actor_admin_id = ?
        AND ${processedCondition}
      GROUP BY days.d
      ORDER BY days.d ASC
    `
    )
    .bind(mod, mod, mod, adminId);

  const weeklyQuery = db
    .prepare(
      `
      WITH RECURSIVE weeks(w_start) AS (
        SELECT date('now', ?, 'weekday 0', '-6 days', '-77 days')
        UNION ALL
        SELECT date(w_start, '+7 days') FROM weeks
        WHERE w_start < date('now', ?, 'weekday 0', '-6 days')
      )
      SELECT
        weeks.w_start AS period,
        strftime('%m/%d', weeks.w_start) AS label,
        COUNT(l.id) AS total,
        COALESCE(SUM(CASE WHEN ${approvedCondition} THEN 1 ELSE 0 END), 0) AS approved,
        COALESCE(SUM(CASE WHEN l.action = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
        COALESCE(SUM(CASE WHEN l.action = 'copied_and_approved' THEN 1 ELSE 0 END), 0) AS copied,
        0 AS pending
      FROM weeks
      LEFT JOIN audit_logs l
        ON date(datetime(l.created_at, ?)) >= weeks.w_start
        AND date(datetime(l.created_at, ?)) < date(weeks.w_start, '+7 days')
        AND l.actor_type = 'admin'
        AND l.actor_admin_id = ?
        AND ${processedCondition}
      GROUP BY weeks.w_start
      ORDER BY weeks.w_start ASC
    `
    )
    .bind(mod, mod, mod, mod, adminId);

  const monthlyQuery = db
    .prepare(
      `
      WITH RECURSIVE months(m_start) AS (
        SELECT date('now', ?, 'start of month', '-11 months')
        UNION ALL
        SELECT date(m_start, '+1 month') FROM months
        WHERE m_start < date('now', ?, 'start of month')
      )
      SELECT
        strftime('%Y-%m', months.m_start) AS period,
        strftime('%b %y', months.m_start) AS label,
        COUNT(l.id) AS total,
        COALESCE(SUM(CASE WHEN ${approvedCondition} THEN 1 ELSE 0 END), 0) AS approved,
        COALESCE(SUM(CASE WHEN l.action = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
        COALESCE(SUM(CASE WHEN l.action = 'copied_and_approved' THEN 1 ELSE 0 END), 0) AS copied,
        0 AS pending
      FROM months
      LEFT JOIN audit_logs l
        ON strftime('%Y-%m', datetime(l.created_at, ?)) = strftime('%Y-%m', months.m_start)
        AND l.actor_type = 'admin'
        AND l.actor_admin_id = ?
        AND ${processedCondition}
      GROUP BY months.m_start
      ORDER BY months.m_start ASC
    `
    )
    .bind(mod, mod, mod, adminId);

  const yearlyQuery = db
    .prepare(
      `
      WITH RECURSIVE years(y_num) AS (
        SELECT COALESCE(
          MIN(CAST(strftime('%Y', datetime(l.created_at, ?)) AS INTEGER)),
          CAST(strftime('%Y', datetime('now', ?)) AS INTEGER)
        )
        FROM audit_logs l
        WHERE l.actor_type = 'admin'
          AND l.actor_admin_id = ?
          AND ${processedCondition}
        UNION ALL
        SELECT y_num + 1 FROM years
        WHERE y_num < CAST(strftime('%Y', datetime('now', ?)) AS INTEGER)
      )
      SELECT
        CAST(years.y_num AS TEXT) AS period,
        CAST(years.y_num AS TEXT) AS label,
        COUNT(l.id) AS total,
        COALESCE(SUM(CASE WHEN ${approvedCondition} THEN 1 ELSE 0 END), 0) AS approved,
        COALESCE(SUM(CASE WHEN l.action = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
        COALESCE(SUM(CASE WHEN l.action = 'copied_and_approved' THEN 1 ELSE 0 END), 0) AS copied,
        0 AS pending
      FROM years
      LEFT JOIN audit_logs l
        ON CAST(strftime('%Y', datetime(l.created_at, ?)) AS INTEGER) = years.y_num
        AND l.actor_type = 'admin'
        AND l.actor_admin_id = ?
        AND ${processedCondition}
      GROUP BY years.y_num
      ORDER BY years.y_num ASC
    `
    )
    .bind(mod, mod, adminId, mod, mod, adminId);

  const categoryExpression =
    "COALESCE(NULLIF(TRIM(COALESCE(s.category, json_extract(l.snapshot, '$.category'))), ''), 'Uncategorized')";
  const categoriesQuery = db
    .prepare(
      `
      SELECT
        ${categoryExpression} AS category,
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN ${approvedCondition} THEN 1 ELSE 0 END), 0) AS approved,
        COALESCE(SUM(CASE WHEN l.action = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
        COALESCE(SUM(CASE WHEN l.action = 'copied_and_approved' THEN 1 ELSE 0 END), 0) AS copied,
        0 AS pending
      FROM audit_logs l
      LEFT JOIN submissions s ON s.id = l.submission_id
      WHERE l.actor_type = 'admin' AND l.actor_admin_id = ? AND ${processedCondition}
      GROUP BY ${categoryExpression}
      ORDER BY total DESC
    `
    )
    .bind(adminId);

  const [dailyRes, weeklyRes, monthlyRes, yearlyRes, categoriesRes] = await Promise.all([
    dailyQuery.all<TimeSeriesPoint>(),
    weeklyQuery.all<TimeSeriesPoint>(),
    monthlyQuery.all<TimeSeriesPoint>(),
    yearlyQuery.all<TimeSeriesPoint>(),
    categoriesQuery.all<CategoryBreakdownItem>(),
  ]);

  return {
    kpis,
    daily: dailyRes.results,
    weekly: weeklyRes.results,
    monthly: monthlyRes.results,
    yearly: yearlyRes.results,
    categories: categoriesRes.results,
  };
}
