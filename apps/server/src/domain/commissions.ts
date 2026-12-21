// 佣金域：全员二级分销的佣金生命周期 + 资金池运算。
//
// 一单最多两条佣金（-L1 一级 / -L2 二级），各自独立走完整的：
// 待结算 → 发起分账 → sharing → shared / share_failed（可重试）
// 退款：冻结 → 撤销（未分账）/ 分账回退（已分账）→ 回退失败转待抵扣追缴
// 追缴抵扣：该受益人后续分账成功时优先扣减
import type { DB } from '../db.js';
import { getBalance, updateBalance } from '../db.js';
import { money, nowTs, genNo } from '../config.js';
import { profitSharingAdapter } from './profitSharingAdapter.js';

export interface CommissionRow {
  id: number;
  commission_no: string;
  order_no: string;
  level: number; // 1 | 2
  beneficiary_user_id: string;
  base_fen: number;
  level_bps: number;
  amount_fen: number;
  status: 'pending_settle' | 'sharing' | 'shared' | 'share_failed' | 'frozen' | 'revoked' | 'pending_deduct';
  frozen_reason: string;
  prev_status: string | null;
  frozen_fen: number;
  deduct_left_fen: number;
  expected_settle_at: number;
  updated_at: number;
}

export function getCommission(db: DB, commissionNo: string): CommissionRow | undefined {
  return db.prepare('SELECT * FROM commissions WHERE commission_no = ?').get(commissionNo) as
    | CommissionRow
    | undefined;
}

export function getCommissionById(db: DB, id: number): CommissionRow | undefined {
  return db.prepare('SELECT * FROM commissions WHERE id = ?').get(id) as CommissionRow | undefined;
}

export function getCommissionsByOrder(db: DB, orderNo: string): CommissionRow[] {
  return db.prepare('SELECT * FROM commissions WHERE order_no = ? ORDER BY level').all(orderNo) as CommissionRow[];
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
    `INSERT INTO commission_events (commission_id, commission_no, beneficiary_user_id, order_no, level, type, amount_fen, reason, ref_type, ref_id, operator, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    c.id,
    c.commission_no,
    c.beneficiary_user_id,
    c.order_no,
    c.level,
    type,
    amountFen,
    reason,
    refType,
    refId,
    operator,
    nowTs()
  );
}

/** 支付成功 → 建立待结算佣金（资金冻结在微信侧；等待期满后发起分账） */
export function createCommission(
  db: DB,
  opts: {
    commissionNo: string;
    orderNo: string;
    level: number;
    beneficiaryUserId: string;
    beneficiaryRole?: string;
    baseFen: number;
    levelBps: number;
    waitingDays: number;
    paidAt: number;
  }
): CommissionRow {
  const amount = money.commission(opts.baseFen, opts.levelBps);
  const expectedSettleAt = opts.paidAt + opts.waitingDays * 86_400_000;
  const info = db
    .prepare(
      `INSERT INTO commissions (commission_no, order_no, level, beneficiary_user_id, beneficiary_role, base_fen, level_bps, amount_fen, status, expected_settle_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?, 'pending_settle', ?, ?)`
    )
    .run(
      opts.commissionNo,
      opts.orderNo,
      opts.level,
      opts.beneficiaryUserId,
      opts.beneficiaryRole ?? null,
      opts.baseFen,
      opts.levelBps,
      amount,
      expectedSettleAt,
      nowTs()
    );
  const c = getCommissionById(db, Number(info.lastInsertRowid))!;
  updateBalance(db, opts.beneficiaryUserId, { pending_settle_fen: amount });
  const levelText = opts.level === 1 ? '一级' : '二级';
  addCommissionEvent(
    db,
    c,
    'created',
    amount,
    `支付成功，${levelText}佣金进入待结算（资金冻结于商户号）`,
    'settlement'
  );
  return c;
}

/** 分账前置：等待期满 + 权益开通 + 渠道结算 + 无处理中售后 + 受益人有 openId（分账接收方） */
function canShare(db: DB, c: CommissionRow, now: number): { ok: boolean; why: string } {
  if (c.status !== 'pending_settle') return { ok: false, why: `佣金状态为 ${c.status}` };
  if (now < c.expected_settle_at) return { ok: false, why: '等待期未满' };
  const order = db
    .prepare('SELECT benefit_opened, channel_settled, transaction_id FROM order_snapshots WHERE order_no = ?')
    .get(c.order_no) as { benefit_opened: number; channel_settled: number; transaction_id: string | null } | undefined;
  if (!order) return { ok: false, why: '订单不存在' };
  if (!order.benefit_opened) return { ok: false, why: '权益未开通' };
  if (!order.channel_settled) return { ok: false, why: '支付渠道未结算' };
  const processing = db
    .prepare("SELECT COUNT(*) AS n FROM after_sales WHERE order_no = ? AND status = 'processing'")
    .get(c.order_no) as { n: number };
  if (processing.n > 0) return { ok: false, why: '存在处理中售后' };
  const user = db.prepare('SELECT openid FROM users WHERE user_id = ?').get(c.beneficiary_user_id) as any;
  if (!user?.openid) return { ok: false, why: '受益用户无 openId（分账接收方缺失）' };
  return { ok: true, why: '' };
}

function getReceiverOpenId(db: DB, userId: string): string | null {
  const u = db.prepare('SELECT openid, name FROM users WHERE user_id = ?').get(userId) as any;
  return u?.openid ?? null;
}

function getTransactionId(db: DB, orderNo: string): string {
  const o = db.prepare('SELECT transaction_id FROM order_snapshots WHERE order_no = ?').get(orderNo) as any;
  return o?.transaction_id || `TX${orderNo}`;
}

/** 分账成功入账：优先抵扣该受益人的待抵扣追缴 */
function applyShareSuccess(
  db: DB,
  c: CommissionRow,
  fromPool: 'pending_settle_fen' | 'sharing_fen',
  detailId: string,
  operator: string
): void {
  const amt = c.amount_fen;
  const bal = getBalance(db, c.beneficiary_user_id);
  const offset = Math.min(amt, bal.pending_deduct_fen);
  const effective = amt - offset;
  updateBalance(db, c.beneficiary_user_id, { [fromPool]: -amt, shared_fen: effective } as any);
  db.prepare("UPDATE commissions SET status = 'shared', updated_at = ? WHERE id = ?").run(nowTs(), c.id);
  const levelText = c.level === 1 ? '一级' : '二级';
  addCommissionEvent(
    db,
    c,
    'share_succeeded',
    effective,
    `${levelText}分账成功，已入受益人微信零钱（凭据 ${detailId}）`,
    'share',
    null,
    operator
  );
  if (offset > 0) {
    updateBalance(db, c.beneficiary_user_id, { pending_deduct_fen: -offset });
    offsetDebts(db, c.beneficiary_user_id, offset, operator);
  }
}

/** 待抵扣追缴的 FIFO 逐单抵扣留痕 */
function offsetDebts(db: DB, userId: string, take: number, operator: string): void {
  const debts = db
    .prepare("SELECT * FROM commissions WHERE beneficiary_user_id = ? AND status = 'pending_deduct' ORDER BY id")
    .all(userId) as CommissionRow[];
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
      addCommissionEvent(db, d, 'deducted', t, '追缴抵扣完毕，佣金单结清', 'return', null, operator);
    } else {
      db.prepare('UPDATE commissions SET deduct_left_fen = ?, updated_at = ? WHERE id = ?').run(left, nowTs(), d.id);
      addCommissionEvent(db, d, 'deducted', t, `抵扣部分追缴，剩余 ${left} 分`, 'return', null, operator);
    }
  }
}

/** 待结算 → 发起分账（指令幂等键 = commission_no） */
export function shareCommission(db: DB, c: CommissionRow, operator = 'settlement'): boolean {
  const now = nowTs();
  if (!canShare(db, c, now).ok) return false;
  const openid = getReceiverOpenId(db, c.beneficiary_user_id)!;
  const result = profitSharingAdapter.requestShare({
    transactionId: getTransactionId(db, c.order_no),
    outOrderNo: c.commission_no,
    openid,
    name: '',
    amountFen: c.amount_fen,
    description: `听着游推广佣金（${c.level === 1 ? '一级' : '二级'}）`,
  });
  const levelText = c.level === 1 ? '一级' : '二级';
  addCommissionEvent(db, c, 'share_requested', c.amount_fen, `${levelText}等待期满，发起分账指令`, 'share', null, operator);
  if (result.receiverResult === 'SUCCESS') {
    applyShareSuccess(db, c, 'pending_settle_fen', result.detailId, operator);
    return true;
  }
  if (result.receiverResult === 'PENDING') {
    updateBalance(db, c.beneficiary_user_id, { pending_settle_fen: -c.amount_fen, sharing_fen: c.amount_fen });
    db.prepare("UPDATE commissions SET status = 'sharing', updated_at = ? WHERE id = ?").run(nowTs(), c.id);
    return true;
  }
  db.prepare("UPDATE commissions SET status = 'share_failed', updated_at = ? WHERE id = ?").run(nowTs(), c.id);
  addCommissionEvent(db, c, 'share_failed', c.amount_fen, `分账失败：${result.failReason ?? '未知'}`, 'share', null, operator);
  return true;
}

/** 分账中 → 结果确认 */
export function confirmShareResult(db: DB, c: CommissionRow, operator = 'settlement'): boolean {
  if (c.status !== 'sharing') return false;
  const result = profitSharingAdapter.queryShare(c.commission_no, getTransactionId(db, c.order_no));
  if (result.receiverResult === 'SUCCESS') {
    applyShareSuccess(db, c, 'sharing_fen', result.detailId, operator);
    return true;
  }
  if (result.receiverResult === 'CLOSED') {
    updateBalance(db, c.beneficiary_user_id, { sharing_fen: -c.amount_fen, pending_settle_fen: c.amount_fen });
    db.prepare("UPDATE commissions SET status = 'share_failed', updated_at = ? WHERE id = ?").run(nowTs(), c.id);
    addCommissionEvent(db, c, 'share_failed', c.amount_fen, `分账失败：${result.failReason ?? '未知'}`, 'share', null, operator);
    return true;
  }
  return false;
}

/** 分账失败/结果不明 → 人工重试 */
export function retryShare(db: DB, c: CommissionRow, operator: string): CommissionRow {
  if (c.status !== 'share_failed' && c.status !== 'sharing') throw new Error('仅分账失败或分账中的佣金可重试');
  if (c.status === 'sharing') {
    updateBalance(db, c.beneficiary_user_id, { sharing_fen: -c.amount_fen, pending_settle_fen: c.amount_fen });
  }
  db.prepare("UPDATE commissions SET status = 'pending_settle', updated_at = ? WHERE id = ?").run(nowTs(), c.id);
  const updated = getCommissionById(db, c.id)!;
  addCommissionEvent(db, c, 'share_retry', c.amount_fen, '人工重试分账（指令幂等键不变）', 'share', null, operator);
  return updated;
}

/** 对单订单全部佣金执行结算评估 */
export function evalOrderSettlement(db: DB, orderNo: string, operator = 'settlement'): void {
  for (const c of getCommissionsByOrder(db, orderNo)) {
    shareCommission(db, c, operator);
  }
}

/** 结算扫描：发起待分账指令 + 确认分账中结果 */
export function runSettlementScan(db: DB, userId?: string, operator = 'settlement'): number {
  const now = nowTs();
  const pending = userId
    ? (db.prepare("SELECT * FROM commissions WHERE beneficiary_user_id = ? AND status = 'pending_settle'").all(userId) as CommissionRow[])
    : (db.prepare("SELECT * FROM commissions WHERE status = 'pending_settle'").all() as CommissionRow[]);
  let n = 0;
  for (const c of pending) {
    if (canShare(db, c, now).ok && shareCommission(db, c, operator)) n++;
  }
  const sharing = userId
    ? (db.prepare("SELECT * FROM commissions WHERE beneficiary_user_id = ? AND status = 'sharing'").all(userId) as CommissionRow[])
    : (db.prepare("SELECT * FROM commissions WHERE status = 'sharing'").all() as CommissionRow[]);
  for (const c of sharing) {
    if (confirmShareResult(db, c, operator)) n++;
  }
  return n;
}

/** 冻结佣金（售后登记 / 风险冻结）：该订单全部佣金各自冻结 */
export function freezeCommission(
  db: DB,
  c: CommissionRow,
  reason: 'after_sale' | 'risk',
  refId: number | null,
  operator: string
): CommissionRow {
  if (!['pending_settle', 'sharing', 'shared'].includes(c.status)) return c;
  const prevStatus = c.status;
  const amt = c.amount_fen;
  const bal = getBalance(db, c.beneficiary_user_id);
  const poolMap: Record<string, string> = {
    pending_settle: 'pending_settle_fen',
    sharing: 'sharing_fen',
    shared: 'shared_fen',
  };
  const pool = poolMap[prevStatus];
  const frozen = Math.min((bal as any)[pool], amt);
  updateBalance(db, c.beneficiary_user_id, { [pool]: -frozen, frozen_fen: frozen } as any);
  db.prepare(
    `UPDATE commissions SET status = 'frozen', frozen_reason = ?, prev_status = ?, frozen_fen = ?, updated_at = ? WHERE id = ?`
  ).run(reason, prevStatus, frozen, nowTs(), c.id);
  const updated = getCommissionById(db, c.id)!;
  const levelText = c.level === 1 ? '一级' : '二级';
  addCommissionEvent(
    db,
    updated,
    'frozen',
    frozen,
    reason === 'after_sale' ? `售后登记，${levelText}佣金冻结` : '风险冻结',
    reason,
    refId,
    operator
  );
  return updated;
}

/** 解冻：售后取消后经校验恢复 */
export function unfreezeCommission(db: DB, c: CommissionRow, operator: string, reason: string): CommissionRow {
  if (c.status !== 'frozen') return c;
  const frozen = Math.min(c.frozen_fen, getBalance(db, c.beneficiary_user_id).frozen_fen);
  updateBalance(db, c.beneficiary_user_id, { frozen_fen: -frozen });
  const poolMap: Record<string, string> = {
    pending_settle: 'pending_settle_fen',
    sharing: 'sharing_fen',
    shared: 'shared_fen',
  };
  updateBalance(db, c.beneficiary_user_id, { [poolMap[c.prev_status ?? 'pending_settle']]: frozen } as any);
  db.prepare(
    "UPDATE commissions SET status = ?, frozen_reason = '', prev_status = NULL, frozen_fen = 0, updated_at = ? WHERE id = ?"
  ).run(c.prev_status, nowTs(), c.id);
  const updated = getCommissionById(db, c.id)!;
  addCommissionEvent(db, updated, 'unfrozen', frozen, reason, 'after_sale', null, operator);
  if (c.prev_status === 'pending_settle') shareCommission(db, updated, operator);
  return updated;
}

/**
 * 退款成功后的整单佣金撤销（该订单的一/二级各自独立处理）。
 * 按佣金的真实来源分流：pending → 原路退；shared → 分账回退；sharing → 追缴。
 */
export function revokeCommissionByRefund(
  db: DB,
  c: CommissionRow,
  afterSaleId: number,
  operator: string
): CommissionRow {
  if (c.status === 'revoked' || c.status === 'pending_deduct') return c;
  const amt = c.amount_fen;
  const bal = getBalance(db, c.beneficiary_user_id);
  const origin = c.prev_status ?? c.status;

  let toReturn = 0;
  let debt = 0;

  const unfroze = Math.min(c.frozen_fen, bal.frozen_fen);
  if (unfroze > 0) {
    updateBalance(db, c.beneficiary_user_id, { frozen_fen: -unfroze });
    if (origin === 'shared') {
      toReturn += unfroze;
    }
  }

  let rest = amt - unfroze;
  if (rest > 0 && origin === 'pending_settle') {
    const fromPending = Math.min(bal.pending_settle_fen, rest);
    updateBalance(db, c.beneficiary_user_id, { pending_settle_fen: -fromPending });
    rest -= fromPending;
  }
  if (rest > 0) {
    const fromShared = Math.min(bal.shared_fen, rest);
    if (fromShared > 0) {
      updateBalance(db, c.beneficiary_user_id, { shared_fen: -fromShared });
      toReturn += fromShared;
      rest -= fromShared;
    }
    const fromSharing = Math.min(bal.sharing_fen, rest);
    if (fromSharing > 0) {
      updateBalance(db, c.beneficiary_user_id, { sharing_fen: -fromSharing });
      debt += fromSharing;
      addCommissionEvent(db, c, 'return_failed', fromSharing, '分账处理中无法回退，转追缴', 'return', afterSaleId, operator);
      rest -= fromSharing;
    }
  }
  if (rest > 0) debt += rest;

  if (toReturn > 0) {
    const openid = getReceiverOpenId(db, c.beneficiary_user_id) ?? '';
    const rt = profitSharingAdapter.requestReturn({
      outOrderNo: c.commission_no,
      outReturnNo: genNo('RT'),
      openid,
      amountFen: toReturn,
      description: '退款分账回退',
    });
    addCommissionEvent(db, c, 'return_requested', toReturn, '已分账部分发起分账回退', 'return', afterSaleId, operator);
    if (rt.success) {
      addCommissionEvent(db, c, 'return_succeeded', toReturn, `分账回退成功（凭据 ${rt.detailId}）`, 'return', afterSaleId, operator);
    } else {
      debt += toReturn;
      addCommissionEvent(db, c, 'return_failed', toReturn, `分账回退失败（${rt.failReason}），转追缴`, 'return', afterSaleId, operator);
    }
  }

  const finalStatus = debt > 0 ? 'pending_deduct' : 'revoked';
  db.prepare(
    'UPDATE commissions SET status = ?, frozen_reason = ?, prev_status = NULL, frozen_fen = 0, deduct_left_fen = ?, updated_at = ? WHERE id = ?'
  ).run(finalStatus, '', debt, nowTs(), c.id);
  const updated = getCommissionById(db, c.id)!;
  updateBalance(db, c.beneficiary_user_id, { revoked_fen: amt });
  addCommissionEvent(db, c, 'revoked', amt, '退款成功，佣金撤销', 'after_sale', afterSaleId, operator);
  if (debt > 0) {
    updateBalance(db, c.beneficiary_user_id, { pending_deduct_fen: debt });
    addCommissionEvent(db, c, 'return_failed', debt, '未回退部分形成追缴，后续分账收益优先抵扣', 'return', afterSaleId, operator);
  }
  return updated;
}

export function commissionEvents(db: DB, beneficiaryUserId?: string, orderNo?: string): any[] {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (beneficiaryUserId) {
    cond.push('beneficiary_user_id = ?');
    params.push(beneficiaryUserId);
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
