// 佣金域：佣金生命周期 + 资金池运算。
//
// 资金池（guide_balances，单位分）：
//   pending_settle_fen 待结算 | withdrawable_fen 可提现 | frozen_fen 冻结
//   pending_deduct_fen 待抵扣 | occupied_fen 提现占用 | paid_out_fen 已打款
// 不变量：occupied_fen == 所有进行中提现申请金额之和；池间流转全部通过本文件的函数完成。
import type { DB } from '../db.js';
import { getBalance, updateBalance } from '../db.js';
import { money, nowTs } from '../config.js';

export interface CommissionRow {
  id: number;
  order_no: string;
  guide_id: number;
  base_fen: number;
  rate_bps: number;
  amount_fen: number;
  status: 'pending_settle' | 'settled' | 'frozen' | 'revoked' | 'pending_deduct';
  frozen_reason: string;
  prev_status: string | null;
  frozen_fen: number;
  deduct_left_fen: number;
  expected_settle_at: number;
  updated_at: number;
}

export function getCommission(db: DB, orderNo: string): CommissionRow | undefined {
  return db.prepare('SELECT * FROM commissions WHERE order_no = ?').get(orderNo) as
    | CommissionRow
    | undefined;
}

export function getCommissionById(db: DB, id: number): CommissionRow | undefined {
  return db.prepare('SELECT * FROM commissions WHERE id = ?').get(id) as CommissionRow | undefined;
}

export function addCommissionEvent(
  db: DB,
  c: CommissionRow,
  type: string,
  amountFen: number,
  reason: string,
  refType = '',
  refId: number | null = null,
  operator = 'system'
): void {
  db.prepare(
    `INSERT INTO commission_events (commission_id, guide_id, order_no, type, amount_fen, reason, ref_type, ref_id, operator, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).run(c.id, c.guide_id, c.order_no, type, amountFen, reason, refType, refId, operator, nowTs());
}

/** 支付成功 → 建立待结算佣金（调用方负责校验归属与规则，传入规则快照） */
export function createCommission(
  db: DB,
  opts: { orderNo: string; guideId: number; baseFen: number; rateBps: number; waitingDays: number; paidAt: number }
): CommissionRow {
  const amount = money.commission(opts.baseFen, opts.rateBps);
  const expectedSettleAt = opts.paidAt + opts.waitingDays * 86_400_000;
  const info = db
    .prepare(
      `INSERT INTO commissions (order_no, guide_id, base_fen, rate_bps, amount_fen, status, expected_settle_at, updated_at)
       VALUES (?,?,?,?,?, 'pending_settle', ?, ?)`
    )
    .run(opts.orderNo, opts.guideId, opts.baseFen, opts.rateBps, amount, expectedSettleAt, nowTs());
  const c = getCommissionById(db, Number(info.lastInsertRowid))!;
  updateBalance(db, opts.guideId, { pending_settle_fen: amount });
  addCommissionEvent(db, c, 'created', amount, '支付成功，佣金进入待结算', 'settlement');
  return c;
}

/** 结算条件判定：等待期满 + 权益已开通 + 渠道已结算 + 无处理中售后 + 未冻结 */
function canSettle(db: DB, c: CommissionRow, now: number): { ok: boolean; why: string } {
  if (c.status !== 'pending_settle') return { ok: false, why: `佣金状态为 ${c.status}` };
  if (now < c.expected_settle_at) return { ok: false, why: '结算等待期未满' };
  const order = db
    .prepare('SELECT benefit_opened, channel_settled FROM order_snapshots WHERE order_no = ?')
    .get(c.order_no) as { benefit_opened: number; channel_settled: number } | undefined;
  if (!order) return { ok: false, why: '订单不存在' };
  if (!order.benefit_opened) return { ok: false, why: '权益未开通' };
  if (!order.channel_settled) return { ok: false, why: '支付渠道未结算' };
  const processing = db
    .prepare("SELECT COUNT(*) AS n FROM after_sales WHERE order_no = ? AND status = 'processing'")
    .get(c.order_no) as { n: number };
  if (processing.n > 0) return { ok: false, why: '存在处理中售后' };
  return { ok: true, why: '' };
}

/** 待结算 → 可提现（先入可提现，再优先抵扣待抵扣债务） */
export function settleCommission(db: DB, c: CommissionRow, operator = 'settlement'): boolean {
  const now = nowTs();
  if (!canSettle(db, c, now).ok) return false;
  db.prepare("UPDATE commissions SET status = 'settled', updated_at = ? WHERE id = ?").run(now, c.id);
  const amt = c.amount_fen;
  updateBalance(db, c.guide_id, { pending_settle_fen: -amt, withdrawable_fen: amt });
  addCommissionEvent(db, c, 'settled', amt, '等待期满且条件满足，转入可提现', 'settlement', null, operator);
  absorbPendingDeduct(db, c.guide_id, operator);
  return true;
}

/** 对单订单执行结算评估（权益开通/渠道结算/售后取消后触发） */
export function evalOrderSettlement(db: DB, orderNo: string, operator = 'settlement'): void {
  const c = getCommission(db, orderNo);
  if (c) settleCommission(db, c, operator);
}

/** 结算扫描：评估某导游（或全部）的待结算佣金 */
export function runSettlementScan(db: DB, guideId?: number, operator = 'settlement'): number {
  const now = nowTs();
  const rows = guideId
    ? (db
        .prepare("SELECT * FROM commissions WHERE guide_id = ? AND status = 'pending_settle'")
        .all(guideId) as CommissionRow[])
    : (db.prepare("SELECT * FROM commissions WHERE status = 'pending_settle'").all() as CommissionRow[]);
  let n = 0;
  for (const c of rows) {
    if (canSettle(db, c, now).ok && settleCommission(db, c, operator)) n++;
  }
  return n;
}

/** 新钱进入可提现池时，优先抵扣待抵扣债务（FIFO 逐单抵扣，全程留痕） */
export function absorbPendingDeduct(db: DB, guideId: number, operator = 'settlement'): void {
  const bal = getBalance(db, guideId);
  let take = Math.min(bal.withdrawable_fen, bal.pending_deduct_fen);
  if (take <= 0) return;
  const debts = db
    .prepare("SELECT * FROM commissions WHERE guide_id = ? AND status = 'pending_deduct' ORDER BY id")
    .all(guideId) as CommissionRow[];
  for (const d of debts) {
    if (take <= 0) break;
    const t = Math.min(take, d.deduct_left_fen);
    if (t <= 0) continue;
    take -= t;
    const left = d.deduct_left_fen - t;
    if (left === 0) {
      db.prepare(
        "UPDATE commissions SET status = 'revoked', deduct_left_fen = 0, updated_at = ? WHERE id = ?"
      ).run(nowTs(), d.id);
      addCommissionEvent(db, d, 'deducted', t, '待抵扣金额抵扣完毕，佣金单结清', 'after_sale', null, operator);
    } else {
      db.prepare('UPDATE commissions SET deduct_left_fen = ?, updated_at = ? WHERE id = ?').run(
        left,
        nowTs(),
        d.id
      );
      addCommissionEvent(db, d, 'deducted', t, `抵扣部分待抵扣金额，剩余 ${left} 分`, 'after_sale', null, operator);
    }
  }
  const taken = Math.min(bal.withdrawable_fen, bal.pending_deduct_fen);
  updateBalance(db, guideId, { withdrawable_fen: -taken, pending_deduct_fen: -taken });
}

/**
 * 冻结佣金（售后登记 / 风险冻结）。
 * 冻结金额按资金实际所在位置扣取：待结算池 → 可提现池 → 提现占用池（同时暂停受影响提现申请并重新核算）；
 * 已打款部分无法冻结，留待退款完成时形成待抵扣。
 */
export function freezeCommission(
  db: DB,
  c: CommissionRow,
  reason: 'after_sale' | 'risk',
  refId: number | null,
  operator: string
): CommissionRow {
  if (c.status !== 'pending_settle' && c.status !== 'settled') return c;
  const prevStatus = c.status;
  const amt = c.amount_fen;
  const bal = getBalance(db, c.guide_id);
  let frozen = 0;
  if (prevStatus === 'pending_settle') {
    frozen = Math.min(bal.pending_settle_fen, amt);
    updateBalance(db, c.guide_id, { pending_settle_fen: -frozen, frozen_fen: frozen });
  } else {
    const fromW = Math.min(bal.withdrawable_fen, amt);
    let rest = amt - fromW;
    const fromO = Math.min(bal.occupied_fen, rest);
    rest -= fromO;
    frozen = fromW + fromO;
    if (fromO > 0) reduceAndPauseActiveWithdrawal(db, c.guide_id, fromO, reason);
    updateBalance(db, c.guide_id, { withdrawable_fen: -fromW, frozen_fen: frozen });
  }
  db.prepare(
    `UPDATE commissions SET status = 'frozen', frozen_reason = ?, prev_status = ?, frozen_fen = ?, updated_at = ? WHERE id = ?`
  ).run(reason, prevStatus, frozen, nowTs(), c.id);
  const updated = getCommissionById(db, c.id)!;
  addCommissionEvent(
    db,
    updated,
    'frozen',
    frozen,
    reason === 'after_sale' ? '售后登记，涉单佣金冻结' : '风险冻结',
    reason,
    refId,
    operator
  );
  return updated;
}

/** 解冻：售后取消后经校验恢复冻结前状态；冻结前为待结算的再尝试结算 */
export function unfreezeCommission(db: DB, c: CommissionRow, operator: string, reason: string): CommissionRow {
  if (c.status !== 'frozen') return c;
  const frozen = Math.min(c.frozen_fen, getBalance(db, c.guide_id).frozen_fen);
  updateBalance(db, c.guide_id, { frozen_fen: -frozen });
  if (c.prev_status === 'pending_settle') {
    updateBalance(db, c.guide_id, { pending_settle_fen: frozen });
  } else {
    updateBalance(db, c.guide_id, { withdrawable_fen: frozen });
  }
  db.prepare(
    "UPDATE commissions SET status = ?, frozen_reason = '', prev_status = NULL, frozen_fen = 0, updated_at = ? WHERE id = ?"
  ).run(c.prev_status, nowTs(), c.id);
  const updated = getCommissionById(db, c.id)!;
  addCommissionEvent(db, updated, 'unfrozen', frozen, reason, 'after_sale', null, operator);
  if (c.prev_status === 'pending_settle') evalOrderSettlement(db, c.order_no, operator);
  return updated;
}

/**
 * 退款成功后的整单佣金撤销（部分或全额退款成功，整笔订单佣金撤销、不计有效成交）。
 * 按资金实际所在位置扣回：冻结池 → 待结算/可提现池 → 提现占用池（暂停并重新核算申请）；
 * 已打款部分形成待抵扣债务（可追溯至订单与退款记录）。
 */
export function revokeCommissionByRefund(
  db: DB,
  c: CommissionRow,
  afterSaleId: number,
  operator: string
): CommissionRow {
  if (c.status === 'revoked' || c.status === 'pending_deduct') return c;
  const amt = c.amount_fen;
  const bal = getBalance(db, c.guide_id);

  // 1) 先解冻登记时冻住的部分
  const unfroze = Math.min(c.frozen_fen, bal.frozen_fen);
  if (unfroze > 0) updateBalance(db, c.guide_id, { frozen_fen: -unfroze });

  // 2) 剩余应扣回部分按池扣回
  let rest = amt - unfroze;
  if (rest > 0) {
    if (c.prev_status === 'pending_settle' || c.status === 'pending_settle') {
      const fromP = Math.min(bal.pending_settle_fen, rest);
      updateBalance(db, c.guide_id, { pending_settle_fen: -fromP });
      rest -= fromP;
    }
    const fromW = Math.min(bal.withdrawable_fen, rest);
    updateBalance(db, c.guide_id, { withdrawable_fen: -fromW });
    rest -= fromW;
    if (rest > 0) {
      const fromO = Math.min(bal.occupied_fen, rest);
      if (fromO > 0) reduceAndPauseActiveWithdrawal(db, c.guide_id, fromO, 'after_sale');
      rest -= fromO;
    }
  }

  // 3) 仍未扣回的部分 = 已打款，形成待抵扣债务
  const debt = Math.max(rest, 0);
  const finalStatus = debt > 0 ? 'pending_deduct' : 'revoked';
  db.prepare(
    'UPDATE commissions SET status = ?, frozen_reason = ?, prev_status = NULL, frozen_fen = 0, deduct_left_fen = ?, updated_at = ? WHERE id = ?'
  ).run(finalStatus, '', debt, nowTs(), c.id);
  const updated = getCommissionById(db, c.id)!;
  updateBalance(db, c.guide_id, { revoked_fen: amt });
  addCommissionEvent(db, updated, 'revoked', amt, '退款成功，整单佣金撤销', 'after_sale', afterSaleId, operator);
  if (debt > 0) {
    updateBalance(db, c.guide_id, { pending_deduct_fen: debt });
    addCommissionEvent(db, updated, 'to_pending_deduct', debt, '已打款部分形成待抵扣金额，后续收益优先抵扣', 'after_sale', afterSaleId, operator);
  }
  return updated;
}

/** 提现占用中的佣金被扣回时：等额调减受影响申请并暂停，避免全额继续打款 */
function reduceAndPauseActiveWithdrawal(db: DB, guideId: number, fen: number, reason: string): void {
  const rows = db
    .prepare(
      "SELECT * FROM withdrawals WHERE guide_id = ? AND status IN ('reviewing','transferring','unknown','on_hold') ORDER BY id DESC"
    )
    .all(guideId) as any[];
  let rest = fen;
  for (const w of rows) {
    if (rest <= 0) break;
    const cut = Math.min(w.amount_fen, rest);
    rest -= cut;
    const newAmt = w.amount_fen - cut;
    if (newAmt === 0) {
      db.prepare(
        "UPDATE withdrawals SET amount_fen = 0, status = 'failed', reject_reason = ?, note = ? || '（佣金扣回，金额归零自动关闭）', resolved_at = ? WHERE id = ?"
      ).run(reason, w.note || '', nowTs(), w.id);
    } else {
      db.prepare(
        "UPDATE withdrawals SET amount_fen = ?, status = 'on_hold', note = ? || '（佣金扣回，金额重新核算，待复核后继续）', resolved_at = NULL WHERE id = ?"
      ).run(newAmt, w.note || '', w.id);
    }
  }
  updateBalance(db, guideId, { occupied_fen: -fen });
}

export function commissionEvents(db: DB, guideId?: number, orderNo?: string): any[] {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (guideId !== undefined) {
    cond.push('guide_id = ?');
    params.push(guideId);
  }
  if (orderNo) {
    cond.push('order_no = ?');
    params.push(orderNo);
  }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM commission_events ${where} ORDER BY id DESC LIMIT 500`)
    .all(...params);
}
