// 提现域：满 10 元可全额申请；提交即占用余额；审核 → 打款 → 查询真实结果；
// 成功扣减或明确失败释放；结果不明不自动退回（人工核验）；禁止重复占用与重复发款。
import type { DB } from '../db.js';
import { genNo, nowTs } from '../config.js';
import { getBalance, updateBalance } from '../db.js';
import { absorbPendingDeduct } from './commissions.js';
import { getTransferAdapter } from './transferAdapter.js';

export const MIN_WITHDRAW_FEN = 1000; // 满 10 元
const ACTIVE_STATUSES = ['reviewing', 'transferring', 'unknown', 'on_hold'];

export function applyWithdrawal(db: DB, guideId: number, note: string): any {
  const guide = db.prepare('SELECT * FROM guides WHERE id = ?').get(guideId) as any;
  if (!guide) throw new Error('导游不存在');
  if (guide.status === 'terminated' && !guide.allow_withdrawal) {
    throw new Error('合作已终止且提现权限已关闭，无法申请提现');
  }
  // 收款身份闸门：微信零钱直连模式下打款对象是 openId，未绑定收款微信不允许提现
  const acc = db.prepare('SELECT wx_openid, wx_name FROM guide_accounts WHERE guide_id = ?').get(guideId) as any;
  if (!acc || !acc.wx_openid) {
    throw new Error('尚未绑定收款微信，请先在「绑定收款微信」完成绑定（提现将打款至绑定的微信零钱）');
  }
  const active = db
    .prepare(`SELECT id FROM withdrawals WHERE guide_id = ? AND status IN (${ACTIVE_STATUSES.map(() => '?').join(',')})`)
    .get(...ACTIVE_STATUSES, guideId);
  if (active) throw new Error('已有进行中的提现申请，请等待处理完成后再申请（单笔申请不得重复占用余额）');

  const bal = getBalance(db, guideId);
  if (bal.pending_deduct_fen > 0) {
    throw new Error('存在待抵扣金额（提现后发生退款扣回），回正前不允许提现；后续新收益将自动优先抵扣');
  }
  if (bal.withdrawable_fen < MIN_WITHDRAW_FEN) {
    throw new Error(`可提现余额不足 10 元（当前 ${(bal.withdrawable_fen / 100).toFixed(2)} 元）`);
  }
  const amount = bal.withdrawable_fen; // 全额申请
  const info = db
    .prepare(
      `INSERT INTO withdrawals (withdraw_no, guide_id, amount_fen, status, note, created_at)
       VALUES (?,?,?, 'reviewing', ?, ?)`
    )
    .run(genNo('WD'), guideId, amount, note, nowTs());
  updateBalance(db, guideId, { withdrawable_fen: -amount, occupied_fen: amount });
  return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(Number(info.lastInsertRowid));
}

function transferRecord(db: DB, w: any, action: string, result: string, detail: string, operator: string): void {
  db.prepare(
    `INSERT INTO withdrawal_transfers (withdrawal_id, withdraw_no, payment_no, action, result, detail, operator, created_at)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(w.id, w.withdraw_no, w.payment_no ?? '', action, result, detail, operator, nowTs());
}

function releaseOccupied(db: DB, w: any): void {
  const amount = w.amount_fen;
  updateBalance(db, w.guide_id, { occupied_fen: -amount, withdrawable_fen: amount });
  absorbPendingDeduct(db, w.guide_id, 'withdrawal_release');
}

export function approveWithdrawal(db: DB, id: number, admin: string): any {
  const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) as any;
  if (!w) throw new Error('提现申请不存在');
  if (w.status !== 'reviewing') throw new Error('仅审核中的申请可审核通过');
  let paymentNo = genNo('PAY');
  while (db.prepare('SELECT 1 FROM withdrawals WHERE payment_no = ?').get(paymentNo)) {
    paymentNo = genNo('PAY');
  }
  db.prepare(
    "UPDATE withdrawals SET status = 'transferring', payment_no = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?"
  ).run(paymentNo, admin, nowTs(), id);
  return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
}

export function rejectWithdrawal(db: DB, id: number, reason: string, admin: string): any {
  const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) as any;
  if (!w) throw new Error('提现申请不存在');
  if (!['reviewing', 'on_hold', 'transferring'].includes(w.status)) {
    throw new Error('当前状态不可驳回');
  }
  db.prepare(
    "UPDATE withdrawals SET status = 'failed', reject_reason = ?, resolved_at = ? WHERE id = ?"
  ).run(reason, nowTs(), id);
  if (w.payment_no) transferRecord(db, w, 'resolve', 'fail', `驳回：${reason}`, admin);
  releaseOccupied(db, w);
  return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
}

export function payWithdrawal(db: DB, id: number, admin: string): any {
  const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) as any;
  if (!w) throw new Error('提现申请不存在');
  if (w.status !== 'transferring' && w.status !== 'on_hold') {
    throw new Error('仅转账处理中/暂停待复核的申请可发起打款');
  }
  const adapter = getTransferAdapter();
  const identity = getPayeeIdentity(db, w.guide_id);
  const r = adapter.pay(w.payment_no, w.amount_fen, identity, w.note || '');
  transferRecord(db, w, 'pay', r.result, r.detail, admin);
  if (r.result === 'success') {
    db.prepare(
      "UPDATE withdrawals SET status = 'paid', transferred_at = ?, resolved_at = ? WHERE id = ?"
    ).run(nowTs(), nowTs(), id);
    updateBalance(db, w.guide_id, { occupied_fen: -w.amount_fen, paid_out_fen: w.amount_fen });
  } else if (r.result === 'fail') {
    db.prepare(
      "UPDATE withdrawals SET status = 'failed', reject_reason = ?, transferred_at = ?, resolved_at = ? WHERE id = ?"
    ).run('打款明确失败', nowTs(), nowTs(), id);
    releaseOccupied(db, w);
  } else {
    db.prepare("UPDATE withdrawals SET status = 'unknown', transferred_at = ? WHERE id = ?").run(nowTs(), id);
  }
  return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
}

export function queryWithdrawalResult(db: DB, id: number, admin: string): any {
  const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) as any;
  if (!w) throw new Error('提现申请不存在');
  if (w.status !== 'unknown' && w.status !== 'transferring') {
    throw new Error('仅结果不明/转账处理中的申请可查询结果');
  }
  const adapter = getTransferAdapter();
  const queriedBefore = !!db
    .prepare("SELECT 1 FROM withdrawal_transfers WHERE withdrawal_id = ? AND action = 'query'")
    .get(id);
  const r = adapter.query(w.payment_no, w.note || '', queriedBefore);
  transferRecord(db, w, 'query', r.result, r.detail, admin);
  if (r.result === 'success') {
    db.prepare(
      "UPDATE withdrawals SET status = 'paid', resolved_at = ? WHERE id = ?"
    ).run(nowTs(), id);
    updateBalance(db, w.guide_id, { occupied_fen: -w.amount_fen, paid_out_fen: w.amount_fen });
  } else if (r.result === 'fail') {
    db.prepare(
      "UPDATE withdrawals SET status = 'failed', reject_reason = ?, resolved_at = ? WHERE id = ?"
    ).run('查询确认打款失败', nowTs(), id);
    releaseOccupied(db, w);
  }
  return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
}

/** 结果不明时的人工核验：确认已付或确认未付（确认未付须先向支付渠道核实） */
export function resolveUnknownWithdrawal(
  db: DB,
  id: number,
  result: 'success' | 'fail',
  detail: string,
  admin: string
): any {
  const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) as any;
  if (!w) throw new Error('提现申请不存在');
  if (w.status !== 'unknown') throw new Error('仅结果不明的申请需人工核验');
  transferRecord(db, w, 'resolve', result, `人工核验：${detail}`, admin);
  if (result === 'success') {
    db.prepare("UPDATE withdrawals SET status = 'paid', resolved_at = ? WHERE id = ?").run(nowTs(), id);
    updateBalance(db, w.guide_id, { occupied_fen: -w.amount_fen, paid_out_fen: w.amount_fen });
  } else {
    db.prepare(
      "UPDATE withdrawals SET status = 'failed', reject_reason = ?, resolved_at = ? WHERE id = ?"
    ).run(`人工核验确认未付：${detail}`, nowTs(), id);
    releaseOccupied(db, w);
  }
  return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
}

/** 暂停待复核（on_hold）的申请：复核后继续走打款流程 */
export function resumeOnHold(db: DB, id: number, admin: string): any {
  const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) as any;
  if (!w) throw new Error('提现申请不存在');
  if (w.status !== 'on_hold') throw new Error('仅暂停待复核的申请可继续');
  db.prepare("UPDATE withdrawals SET status = 'transferring' WHERE id = ?").run(id);
  return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
}

function getPayeeIdentity(db: DB, guideId: number): string {
  // 打款收款人：绑定的收款微信（实名 + openId）；未绑定时回退联系电话（mock 过渡）
  const acc = db.prepare('SELECT wx_name, wx_openid FROM guide_accounts WHERE guide_id = ?').get(guideId) as any;
  if (acc?.wx_openid) return `${acc.wx_name || '导游'} <${acc.wx_openid}>`;
  const g = db.prepare('SELECT * FROM guides WHERE id = ?').get(guideId) as any;
  return g?.phone || `guide-${guideId}`;
}

export function listWithdrawals(db: DB, opts: { guideId?: number; status?: string } = {}): any[] {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (opts.guideId) {
    cond.push('w.guide_id = ?');
    params.push(opts.guideId);
  }
  if (opts.status) {
    cond.push('w.status = ?');
    params.push(opts.status);
  }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT w.*, g.guide_no, g.display_name AS guide_name, g.phone, ga.wx_name, ga.wx_openid
       FROM withdrawals w
       LEFT JOIN guides g ON g.id = w.guide_id
       LEFT JOIN guide_accounts ga ON ga.guide_id = w.guide_id
       ${where} ORDER BY w.id DESC LIMIT 500`
    )
    .all(...params);
}

export function withdrawalTransfers(db: DB, withdrawalId: number): any[] {
  return db.prepare('SELECT * FROM withdrawal_transfers WHERE withdrawal_id = ? ORDER BY id').all(withdrawalId);
}
