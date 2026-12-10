// 售后域：客服一登记即触发涉单佣金冻结（不能只写备注不影响结算）。
import type { DB } from '../db.js';
import { nowTs } from '../config.js';
import { freezeCommission, unfreezeCommission, revokeCommissionByRefund, getCommission } from './commissions.js';

export function registerAfterSale(
  db: DB,
  input: { orderNo: string; type: 'full' | 'partial'; refundFen?: number; reason: string; registeredBy: string }
): any {
  const order = db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(input.orderNo) as any;
  if (!order) throw new Error('订单不存在：' + input.orderNo);
  const now = nowTs();
  const info = db
    .prepare(
      `INSERT INTO after_sales (order_no, guide_id, type, refund_fen, status, reason, registered_by, created_at, updated_at)
       VALUES (?,?,?,?,'processing',?,?,?,?)`
    )
    .run(input.orderNo, order.guide_id, input.type, input.refundFen ?? 0, input.reason, input.registeredBy, now, now);
  const id = Number(info.lastInsertRowid);
  const c = getCommission(db, input.orderNo);
  let commission = c ?? null;
  if (c) {
    commission = freezeCommission(db, c, 'after_sale', id, input.registeredBy);
  }
  return {
    afterSale: db.prepare('SELECT * FROM after_sales WHERE id = ?').get(id),
    commission,
  };
}

export function completeAfterSale(db: DB, id: number, refundFen: number, operator: string): any {
  const as = db.prepare('SELECT * FROM after_sales WHERE id = ?').get(id) as any;
  if (!as) throw new Error('售后不存在');
  if (as.status !== 'processing') throw new Error('该售后已完结或取消');
  const now = nowTs();
  db.prepare(
    "UPDATE after_sales SET status = 'completed', refund_fen = ?, updated_at = ?, resolved_at = ? WHERE id = ?"
  ).run(refundFen, now, now, id);
  // 退款成功（部分或全额）：整单不计有效成交，真实金额保留
  db.prepare(
    'UPDATE order_snapshots SET valid_deal = 0, refund_fen = refund_fen + ? WHERE order_no = ?'
  ).run(refundFen, as.order_no);
  const c = getCommission(db, as.order_no);
  let commission = c ?? null;
  if (c) {
    commission = revokeCommissionByRefund(db, c, id, operator);
  }
  return {
    afterSale: db.prepare('SELECT * FROM after_sales WHERE id = ?').get(id),
    commission,
  };
}

export function cancelAfterSale(db: DB, id: number, operator: string): any {
  const as = db.prepare('SELECT * FROM after_sales WHERE id = ?').get(id) as any;
  if (!as) throw new Error('售后不存在');
  if (as.status !== 'processing') throw new Error('该售后已完结或取消');
  const now = nowTs();
  db.prepare("UPDATE after_sales SET status = 'cancelled', updated_at = ?, resolved_at = ? WHERE id = ?").run(
    now,
    now,
    id
  );
  // 无其他已完成售后则恢复有效成交标记
  const done = (
    db
      .prepare("SELECT COUNT(*) AS n FROM after_sales WHERE order_no = ? AND status = 'completed'")
      .get(as.order_no) as any
  ).n;
  if (done === 0) {
    db.prepare('UPDATE order_snapshots SET valid_deal = 1 WHERE order_no = ?').run(as.order_no);
  }
  const c = getCommission(db, as.order_no);
  let commission = c ?? null;
  if (c && c.status === 'frozen' && c.frozen_reason === 'after_sale') {
    // 校验该订单已无其他处理中售后后解冻
    const processing = (
      db
        .prepare("SELECT COUNT(*) AS n FROM after_sales WHERE order_no = ? AND status = 'processing'")
        .get(as.order_no) as any
    ).n;
    if (processing === 0) {
      commission = unfreezeCommission(db, c, operator, '退款申请取消，经校验解除冻结');
    }
  }
  return {
    afterSale: db.prepare('SELECT * FROM after_sales WHERE id = ?').get(id),
    commission,
  };
}

/** 听着游退款结果上报：登记即完成（退款已真实发生），一条流水走完冻结+扣回 */
export function refundFromIntegration(
  db: DB,
  input: { orderNo: string; type: 'full' | 'partial'; refundFen: number; reason: string }
): any {
  const reg = registerAfterSale(db, {
    orderNo: input.orderNo,
    type: input.type,
    refundFen: input.refundFen,
    reason: input.reason,
    registeredBy: '听着游退款回调',
  });
  const completed = completeAfterSale(db, reg.afterSale.id, input.refundFen, '听着游退款回调');
  return completed;
}

export function listAfterSales(db: DB, opts: { status?: string; guideId?: number } = {}): any[] {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (opts.status) {
    cond.push('a.status = ?');
    params.push(opts.status);
  }
  if (opts.guideId) {
    cond.push('a.guide_id = ?');
    params.push(opts.guideId);
  }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT a.*, g.guide_no, g.display_name AS guide_name, o.goods_name, o.paid_fen, o.order_type
       FROM after_sales a
       LEFT JOIN guides g ON g.id = a.guide_id
       LEFT JOIN order_snapshots o ON o.order_no = a.order_no
       ${where} ORDER BY a.id DESC LIMIT 500`
    )
    .all(...params);
}
