// 统计域：口径统一（与导游端一致），今日/近7日/累计，后台支持自选日期。
// 扫码访客：同一导游同一访客日内去重，累计按可识别访客去重（按导游分别去重后汇总）。
import type { DB } from '../db.js';
import { dayKey, dayStartTs, lastNDaysRange } from '../config.js';

export interface RangeInput {
  range?: 'today' | 'last7' | 'total' | 'custom';
  from?: number;
  to?: number;
}

export function resolveRange(input: RangeInput, now = new Date()): { from: number; to: number; label: string } {
  const range = input.range ?? 'today';
  if (range === 'custom') {
    return { from: input.from ?? 0, to: input.to ?? Number.MAX_SAFE_INTEGER, label: 'custom' };
  }
  if (range === 'total') return { from: 0, to: Number.MAX_SAFE_INTEGER, label: 'total' };
  if (range === 'last7') {
    const r = lastNDaysRange(now, 7);
    return { from: r.from, to: r.to, label: 'last7' };
  }
  const todayStart = dayStartTs(dayKey(now.getTime()));
  return { from: todayStart, to: todayStart + 86_400_000, label: 'today' };
}

function guideMetrics(db: DB, guideId: number | null, from: number, to: number) {
  const g = guideId === null ? null : guideId;
  const scanVisitors = (
    db
      .prepare(
        'SELECT COUNT(DISTINCT visitor_id) AS n FROM scan_events WHERE ts >= ? AND ts < ?' +
          (g !== null ? ' AND guide_id = ?' : ' AND 1=1')
      )
      .get(...(g !== null ? [from, to, g] : [from, to])) as any
  ).n;

  // 全平台口径 = 各导游分别去重后求和（同一访客扫两位导游算两位）
  let platformScanVisitors = scanVisitors;
  if (g === null) {
    platformScanVisitors = (
      db
        .prepare(
          `SELECT IFNULL(SUM(n), 0) AS n FROM (
             SELECT COUNT(DISTINCT visitor_id) AS n FROM scan_events WHERE ts >= ? AND ts < ? GROUP BY guide_id
           )`
        )
        .get(from, to) as any
    ).n;
  }

  const newBindings = (
    db
      .prepare(
        'SELECT COUNT(*) AS n FROM bindings WHERE bound_at >= ? AND bound_at < ?' +
          (g !== null ? ' AND guide_id = ?' : '')
      )
      .get(...(g !== null ? [from, to, g] : [from, to])) as any
  ).n;

  // 新增注册：与扫码、绑定分开的去重用户数（registration_events.user_id 唯一，天然无重复）
  const registrations = (
    db
      .prepare(
        'SELECT COUNT(DISTINCT user_id) AS n FROM registration_events WHERE ts >= ? AND ts < ?' +
          (g !== null ? ' AND guide_id = ?' : '')
      )
      .get(...(g !== null ? [from, to, g] : [from, to])) as any
  ).n;

  const pay = db
    .prepare(
      `SELECT COUNT(*) AS cnt, IFNULL(SUM(paid_fen), 0) AS fen FROM order_snapshots WHERE paid_at >= ? AND paid_at < ?` +
        (g !== null ? ' AND guide_id = ?' : '')
    )
    .get(...(g !== null ? [from, to, g] : [from, to])) as any;
  const valid = db
    .prepare(
      `SELECT COUNT(*) AS cnt, IFNULL(SUM(paid_fen), 0) AS fen FROM order_snapshots
       WHERE paid_at >= ? AND paid_at < ? AND valid_deal = 1` +
        (g !== null ? ' AND guide_id = ?' : '')
    )
    .get(...(g !== null ? [from, to, g] : [from, to])) as any;
  const refunds = db
    .prepare(
      `SELECT COUNT(*) AS cnt, IFNULL(SUM(refund_fen), 0) AS fen FROM after_sales
       WHERE status = 'completed' AND resolved_at >= ? AND resolved_at < ?` +
        (g !== null ? ' AND guide_id = ?' : '')
    )
    .get(...(g !== null ? [from, to, g] : [from, to])) as any;
  const listened = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM order_snapshots WHERE paid_at >= ? AND paid_at < ? AND listening_started = 1` +
        (g !== null ? ' AND guide_id = ?' : '')
    )
    .get(...(g !== null ? [from, to, g] : [from, to])) as any;

  return {
    scanVisitors: platformScanVisitors,
    newBindings,
    registrations,
    payCount: pay.cnt,
    payFen: pay.fen,
    validDealCount: valid.cnt,
    validDealFen: valid.fen,
    refundCount: refunds.cnt,
    refundFen: refunds.fen,
    listeningCount: listened.cnt,
  };
}

function pools(db: DB, guideId: number | null) {
  const row = guideId
    ? (db.prepare('SELECT * FROM guide_balances WHERE guide_id = ?').get(guideId) as any)
    : (db
        .prepare(
          `SELECT IFNULL(SUM(pending_settle_fen),0) AS pending_settle_fen,
                  IFNULL(SUM(withdrawable_fen),0) AS withdrawable_fen,
                  IFNULL(SUM(frozen_fen),0) AS frozen_fen,
                  IFNULL(SUM(pending_deduct_fen),0) AS pending_deduct_fen,
                  IFNULL(SUM(occupied_fen),0) AS occupied_fen,
                  IFNULL(SUM(paid_out_fen),0) AS paid_out_fen,
                  IFNULL(SUM(revoked_fen),0) AS revoked_fen
           FROM guide_balances`
        )
        .get() as any);
  const commissionCounts = db
    .prepare(
      `SELECT status, COUNT(*) AS cnt, IFNULL(SUM(amount_fen),0) AS fen FROM commissions
       ${guideId ? 'WHERE guide_id = ?' : ''} GROUP BY status`
    )
    .all(...(guideId ? [guideId] : []));
  return { balances: row, commissionCounts };
}

export function guideStats(db: DB, guideId: number, input: RangeInput) {
  const r = resolveRange(input);
  return { range: r.label, from: r.from, to: r.to, ...guideMetrics(db, guideId, r.from, r.to), ...pools(db, guideId) };
}

export function overview(db: DB, input: RangeInput) {
  const r = resolveRange(input);
  const activeGuides = (
    db
      .prepare(
        'SELECT COUNT(DISTINCT guide_id) AS n FROM scan_events WHERE ts >= ? AND ts < ?'
      )
      .get(r.from, r.to) as any
  ).n;
  const feedbacks = (
    db.prepare("SELECT COUNT(*) AS n FROM feedbacks WHERE status = 'open'").get() as any
  ).n;
  return {
    range: r.label,
    from: r.from,
    to: r.to,
    ...guideMetrics(db, null, r.from, r.to),
    activeGuides,
    openFeedbacks: feedbacks,
    ...pools(db, null),
  };
}

/** 后台按导游列表统计（数据口径与导游端一致） */
export function perGuideTable(db: DB, input: RangeInput) {
  const r = resolveRange(input);
  const guides = db.prepare('SELECT * FROM guides ORDER BY id').all() as any[];
  return guides.map((g) => {
    const m = guideMetrics(db, g.id, r.from, r.to);
    const p = pools(db, g.id);
    return {
      guideId: g.id,
      guideNo: g.guide_no,
      guideName: g.display_name,
      status: g.status,
      ...m,
      balances: p.balances,
    };
  });
}

/** 每日扫码访客趋势（后台概览） */
export function dailyVisitors(db: DB, days = 14): any[] {
  const now = new Date();
  const start = dayStartTs(dayKey(now.getTime())) - (days - 1) * 86_400_000;
  const rows = db
    .prepare(
      `SELECT guide_id, visitor_id, CAST((ts + 28800000) / 86400000 AS INTEGER) AS d FROM scan_events WHERE ts >= ?`
    )
    .all(start) as any[];
  const seen = new Set<string>();
  const byDay = new Map<number, Set<string>>();
  for (const row of rows) {
    const key = `${row.guide_id}:${row.visitor_id}:${row.d}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!byDay.has(row.d)) byDay.set(row.d, new Set());
    byDay.get(row.d)!.add(`${row.guide_id}:${row.visitor_id}`);
  }
  const out: any[] = [];
  for (let i = 0; i < days; i++) {
    const dayStart = start + i * 86_400_000;
    const d = Math.floor((dayStart + 28800000) / 86400000);
    out.push({
      day: new Date(dayStart + 28800000).toISOString().slice(0, 10),
      visitors: byDay.get(d)?.size ?? 0,
    });
  }
  return out;
}
