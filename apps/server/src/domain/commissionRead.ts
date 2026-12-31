// 佣金只读查询：供运营后台（听着游管理后台）定时拉取收支概览所需数据（服务端对服务端，X-Api-Key）。
// 本模块只读不写，不改变任何佣金状态。
import type { DB } from '../db.js';
import type { CommissionRow } from './commissions.js';

export type SnapshotStatus =
  | 'NONE'
  | 'PENDING'
  | 'SETTLING'
  | 'SETTLED'
  | 'FAILED'
  | 'FROZEN'
  | 'REVOKED'
  | 'OFFSET';

const ITEM_STATUS_MAP: Record<CommissionRow['status'], SnapshotStatus> = {
  pending_settle: 'PENDING',
  sharing: 'SETTLING',
  shared: 'SETTLED',
  share_failed: 'FAILED',
  frozen: 'FROZEN',
  revoked: 'REVOKED',
  pending_deduct: 'OFFSET',
};

export function mapItemStatus(s: CommissionRow['status']): SnapshotStatus {
  return ITEM_STATUS_MAP[s] ?? 'PENDING';
}

/** 订单级佣金状态（多条 L1/L2 合并）：以最需要关注的未终结状态为准 */
export function deriveOrderStatus(items: CommissionRow[]): SnapshotStatus {
  if (!items.length) return 'NONE';
  const mapped = items.map(i => mapItemStatus(i.status));
  if (mapped.every(s => s === 'REVOKED')) return 'REVOKED';
  if (mapped.includes('OFFSET')) return 'OFFSET';
  if (mapped.includes('FAILED')) return 'FAILED';
  if (mapped.includes('FROZEN')) return 'FROZEN';
  if (mapped.includes('SETTLING')) return 'SETTLING';
  if (mapped.includes('PENDING')) return 'PENDING';
  return 'SETTLED';
}

function itemView(c: CommissionRow & { beneficiary_role?: string | null }) {
  return {
    commissionNo: c.commission_no,
    level: c.level,
    beneficiaryUserId: c.beneficiary_user_id,
    beneficiaryRole: c.beneficiary_role ?? '',
    baseFen: c.base_fen,
    levelBps: c.level_bps,
    amountFen: c.amount_fen,
    status: mapItemStatus(c.status),
    rawStatus: c.status,
    frozenReason: c.frozen_reason || '',
    updatedAt: c.updated_at,
  };
}

function orderView(orderRow: any | undefined, orderNo: string, items: CommissionRow[]) {
  if (!orderRow) {
    return {
      orderNo,
      order: null,
      status: 'NONE' as SnapshotStatus,
      commissionTotalFen: 0,
      commissionPaidFen: 0,
      items: [],
    };
  }
  // 应付佣金：不含已撤销（退款成功撤销的佣金不构成支出）；已付：仅已分账
  const commissionTotalFen = items.filter(i => i.status !== 'revoked').reduce((s, i) => s + i.amount_fen, 0);
  const commissionPaidFen = items.filter(i => i.status === 'shared').reduce((s, i) => s + i.amount_fen, 0);
  return {
    orderNo: orderRow.order_no,
    order: {
      orderNo: orderRow.order_no,
      userId: orderRow.user_id,
      orderType: orderRow.order_type,
      goodsName: orderRow.goods_name,
      scenicName: orderRow.scenic_name,
      paidFen: orderRow.paid_fen,
      channel: orderRow.channel,
      transactionId: orderRow.transaction_id ?? '',
      validDeal: !!orderRow.valid_deal,
      refundFen: orderRow.refund_fen,
      noCommissionReason: orderRow.no_commission_reason || '',
      paidAt: orderRow.paid_at,
    },
    status: deriveOrderStatus(items),
    commissionTotalFen,
    commissionPaidFen,
    items: items.map(itemView),
  };
}

/** 单笔订单佣金视图（GET /api/integration/commissions?orderNo=） */
export function getOrderCommission(db: DB, orderNo: string) {
  const orderRow = db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(orderNo) as any;
  const items = db
    .prepare('SELECT * FROM commissions WHERE order_no = ? ORDER BY level')
    .all(orderNo) as CommissionRow[];
  return orderView(orderRow, orderNo, items);
}

export interface SummaryInput {
  from?: number;
  to?: number;
  orderNos?: string[];
  page?: number;
  pageSize?: number;
}

/** 区间 / 指定订单 佣金汇总（GET /api/integration/commissions/summary） */
export function getCommissionSummary(db: DB, input: SummaryInput) {
  const orderNos = (input.orderNos ?? [])
    .map(s => String(s).trim())
    .filter(Boolean)
    .slice(0, 200);
  const page = Math.max(1, Number(input.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(input.pageSize) || 50));

  const where: string[] = [];
  const params: any[] = [];
  if (orderNos.length) {
    where.push(`o.order_no IN (${orderNos.map(() => '?').join(',')})`);
    params.push(...orderNos);
  } else {
    if (Number.isFinite(input.from)) {
      where.push('o.paid_at >= ?');
      params.push(Number(input.from));
    }
    if (Number.isFinite(input.to)) {
      where.push('o.paid_at < ?');
      params.push(Number(input.to));
    }
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM order_snapshots o ${whereSql}`).get(...params) as { c: number }
  ).c;
  const orders = db
    .prepare(`SELECT * FROM order_snapshots o ${whereSql} ORDER BY o.paid_at DESC, o.order_no DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize) as any[];

  const pageOrderNos = orders.map(o => o.order_no);
  const itemsByOrder = new Map<string, CommissionRow[]>();
  if (pageOrderNos.length) {
    const rows = db
      .prepare(
        `SELECT * FROM commissions WHERE order_no IN (${pageOrderNos.map(() => '?').join(',')}) ORDER BY order_no, level`
      )
      .all(...pageOrderNos) as CommissionRow[];
    for (const r of rows) {
      if (!itemsByOrder.has(r.order_no)) itemsByOrder.set(r.order_no, []);
      itemsByOrder.get(r.order_no)!.push(r);
    }
  }
  const list = orders.map(o => orderView(o, o.order_no, itemsByOrder.get(o.order_no) ?? []));

  // 按佣金条目状态汇总（覆盖全部筛选订单，非仅当前页）
  const statusRows = db
    .prepare(
      `SELECT c.status AS status, COUNT(*) AS cnt, COALESCE(SUM(c.amount_fen), 0) AS amt
       FROM commissions c JOIN order_snapshots o ON o.order_no = c.order_no
       ${whereSql} GROUP BY c.status`
    )
    .all(...params) as { status: string; cnt: number; amt: number }[];
  const byStatus: Record<string, { count: number; amountFen: number }> = {};
  for (const r of statusRows) byStatus[r.status] = { count: r.cnt, amountFen: r.amt };
  const payableFen = statusRows.filter(r => r.status !== 'revoked').reduce((s, r) => s + r.amt, 0);
  const paidFen = statusRows.filter(r => r.status === 'shared').reduce((s, r) => s + r.amt, 0);

  return {
    summary: { orderCount: total, byStatus, payableFen, paidFen },
    list,
    total,
    page,
    pageSize,
  };
}
