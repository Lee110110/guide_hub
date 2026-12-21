// 统计域（用户维度）：口径统一，今日/近7日/累计（北京时间切天）。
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

function userMetrics(db: DB, userId: string | null, from: number, to: number) {
  const u = userId === null ? null : userId;
  const scanVisitors = (
    db
      .prepare(
        'SELECT COUNT(DISTINCT visitor_id) AS n FROM scan_events WHERE ts >= ? AND ts < ?' +
          (u !== null ? ' AND user_id = ?' : ' AND 1=1')
      )
      .get(...(u !== null ? [from, to, u] : [from, to])) as any
  ).n;

  let platformScanVisitors = scanVisitors;
  if (u === null) {
    platformScanVisitors = (
      db
        .prepare(
          `SELECT IFNULL(SUM(n), 0) AS n FROM (
             SELECT COUNT(DISTINCT visitor_id) AS n FROM scan_events WHERE ts >= ? AND ts < ? GROUP BY user_id
           )`
        )
        .get(from, to) as any
    ).n;
  }

  const newBindings = (
    db
      .prepare(
        'SELECT COUNT(*) AS n FROM bindings WHERE bound_at >= ? AND bound_at < ?' +
          (u !== null ? ' AND inviter_user_id = ?' : '')
      )
      .get(...(u !== null ? [from, to, u] : [from, to])) as any
  ).n;

  const registrations = (
    db
      .prepare(
        'SELECT COUNT(DISTINCT user_id) AS n FROM registration_events WHERE ts >= ? AND ts < ?' +
          (u !== null ? ' AND inviter_user_id = ?' : '')
      )
      .get(...(u !== null ? [from, to, u] : [from, to])) as any
  ).n;

  const pay = db
    .prepare(
      `SELECT COUNT(*) AS cnt, IFNULL(SUM(paid_fen), 0) AS fen FROM order_snapshots WHERE paid_at >= ? AND paid_at < ?` +
        (u !== null ? ' AND user_id IN (SELECT user_id FROM bindings WHERE inviter_user_id = ?)' : '')
    )
    .get(...(u !== null ? [from, to, u] : [from, to])) as any;
  const valid = db
    .prepare(
      `SELECT COUNT(*) AS cnt, IFNULL(SUM(paid_fen), 0) AS fen FROM order_snapshots
       WHERE paid_at >= ? AND paid_at < ? AND valid_deal = 1` +
        (u !== null ? ' AND user_id IN (SELECT user_id FROM bindings WHERE inviter_user_id = ?)' : '')
    )
    .get(...(u !== null ? [from, to, u] : [from, to])) as any;
  const refunds = db
    .prepare(
      `SELECT COUNT(*) AS cnt, IFNULL(SUM(refund_fen), 0) AS fen FROM after_sales
       WHERE status = 'completed' AND resolved_at >= ? AND resolved_at < ?`
    )
    .get(from, to) as any;
  const listened = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM order_snapshots WHERE paid_at >= ? AND paid_at < ? AND listening_started = 1`
    )
    .get(from, to) as any;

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

function pools(db: DB, userId: string | null) {
  const row = userId
    ? (db.prepare('SELECT * FROM user_balances WHERE user_id = ?').get(userId) as any)
    : (db
        .prepare(
          `SELECT IFNULL(SUM(pending_settle_fen),0) AS pending_settle_fen,
                  IFNULL(SUM(sharing_fen),0) AS sharing_fen,
                  IFNULL(SUM(shared_fen),0) AS shared_fen,
                  IFNULL(SUM(frozen_fen),0) AS frozen_fen,
                  IFNULL(SUM(pending_deduct_fen),0) AS pending_deduct_fen,
                  IFNULL(SUM(revoked_fen),0) AS revoked_fen
           FROM user_balances`
        )
        .get() as any);
  const commissionCounts = db
    .prepare(
      `SELECT status, COUNT(*) AS cnt, IFNULL(SUM(amount_fen),0) AS fen FROM commissions
       ${userId ? 'WHERE beneficiary_user_id = ?' : ''} GROUP BY status`
    )
    .all(...(userId ? [userId] : []));
  return { balances: row, commissionCounts };
}

export function userStats(db: DB, userId: string, input: RangeInput) {
  const r = resolveRange(input);
  return { range: r.label, from: r.from, to: r.to, ...userMetrics(db, userId, r.from, r.to), ...pools(db, userId) };
}

export function overview(db: DB, input: RangeInput) {
  const r = resolveRange(input);
  const activeUsers = (
    db
      .prepare('SELECT COUNT(DISTINCT user_id) AS n FROM scan_events WHERE ts >= ? AND ts < ?')
      .get(r.from, r.to) as any
  ).n;
  const feedbacks = (
    db.prepare("SELECT COUNT(*) AS n FROM feedbacks WHERE status = 'open'").get() as any
  ).n;
  return {
    range: r.label,
    from: r.from,
    to: r.to,
    ...userMetrics(db, null, r.from, r.to),
    activeUsers,
    openFeedbacks: feedbacks,
    ...pools(db, null),
  };
}

/** 后台按用户列表统计（口径与导游端一致） */
export function perUserTable(db: DB, input: RangeInput) {
  const r = resolveRange(input);
  const users = db.prepare('SELECT * FROM users ORDER BY user_id LIMIT 500').all() as any[];
  return users.map((u) => {
    const m = userMetrics(db, u.user_id, r.from, r.to);
    const p = pools(db, u.user_id);
    return {
      userId: u.user_id,
      name: u.name,
      openid: u.openid,
      inviteCode: u.invite_code,
      materialCode: u.material_code,
      tier: u.distributor_tier,
      roleName: u.role_name,
      cooperationStatus: u.cooperation_status ?? 'active',
      accountUsername: (
        db.prepare('SELECT username FROM workbench_accounts WHERE user_id = ?').get(u.user_id) as any
      )?.username ?? null,
      // 下线人数：扫邀请码绑定的二级分佣用户（永久绑定）
      downlineCount: (
        db.prepare(
          "SELECT COUNT(*) AS n FROM bindings WHERE inviter_user_id = ? AND binding_type = 'distributor'"
        ).get(u.user_id) as any
      ).n,
      // 锁客人数：扫物料码建立锁客关系的普通买家（受锁客期约束）
      buyerCount: (
        db.prepare(
          "SELECT COUNT(*) AS n FROM bindings WHERE inviter_user_id = ? AND binding_type = 'buyer'"
        ).get(u.user_id) as any
      ).n,
      inviteeCount: (
        db.prepare('SELECT COUNT(*) AS n FROM bindings WHERE inviter_user_id = ?').get(u.user_id) as any
      ).n,
      ...m,
      balances: p.balances,
      commissionCounts: p.commissionCounts,
    };
  });
}

/** 每日扫码访客趋势 */
export function dailyVisitors(db: DB, days = 14): any[] {
  const now = new Date();
  const start = dayStartTs(dayKey(now.getTime())) - (days - 1) * 86_400_000;
  const rows = db
    .prepare(
      `SELECT user_id, visitor_id, CAST((ts + 28800000) / 86400000 AS INTEGER) AS d FROM scan_events WHERE ts >= ?`
    )
    .all(start) as any[];
  const seen = new Set<string>();
  const byDay = new Map<number, Set<string>>();
  for (const row of rows) {
    const key = `${row.user_id}:${row.visitor_id}:${row.d}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!byDay.has(row.d)) byDay.set(row.d, new Set());
    byDay.get(row.d)!.add(`${row.user_id}:${row.visitor_id}`);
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
