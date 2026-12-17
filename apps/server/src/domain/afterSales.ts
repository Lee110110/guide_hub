// 售后域：登记即冻结该订单全部佣金（一/二级各自冻结），退款后各自独立撤销/回退/追缴。
import type { DB } from '../db.js';
import { nowTs } from '../config.js';
import {
  freezeCommission,
  unfreezeCommission,
  revokeCommissionByRefund,
  getCommissionsByOrder,
} from './commissions.js';

export function registerAfterSale(
  db: DB,
  input: { orderNo: string; type: 'full' | 'partial'; refundFen?: number; reason: string; registeredBy: string }
): any {
  const order = db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(input.orderNo) as any;
  if (!order) throw new Error('订单不存在：' + input.orderNo);
  const now = nowTs();
  const info = db
    .prepare(
      `INSERT INTO after_sales (order_no, type, refund_fen, status, reason, registered_by, created_at, updated_at)
       VALUES (?,?,?, 'processing', ?, ?, ?, ?)`
    )
    .run(input.orderNo, input.type, input.refundFen ?? 0, input.reason, input.registeredBy, now, now);
  const id = Number(info.lastInsertRowid);
  const commissions = getCommissionsByOrder(db, input.orderNo).map((c) =>
    freezeCommission(db, c, 'after_sale', id, input.registeredBy)
  );
  return {
    afterSale: db.prepare('SELECT * FROM after_sales WHERE id = ?').get(id),
    commissions,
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
  db.prepare(
    'UPDATE order_snapshots SET valid_deal = 0, refund_fen = refund_fen + ? WHERE order_no = ?'
  ).run(refundFen, as.order_no);
  const commissions = getCommissionsByOrder(db, as.order_no).map((c) =>
    revokeCommissionByRefund(db, c, id, operator)
  );
  return {
    afterSale: db.prepare('SELECT * FROM after_sales WHERE id = ?').get(id),
    commissions,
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
  const done = (
    db
      .prepare("SELECT COUNT(*) AS n FROM after_sales WHERE order_no = ? AND status = 'completed'")
      .get(as.order_no) as any
  ).n;
  if (done === 0) {
    db.prepare('UPDATE order_snapshots SET valid_deal = 1 WHERE order_no = ?').run(as.order_no);
  }
  const commissions = getCommissionsByOrder(db, as.order_no).map((c) => {
    if (c.status === 'frozen' && c.frozen_reason === 'after_sale') {
      const processing = (
        db
          .prepare("SELECT COUNT(*) AS n FROM after_sales WHERE order_no = ? AND status = 'processing'")
          .get(as.order_no) as any
      ).n;
      if (processing === 0) {
        return unfreezeCommission(db, c, operator, '退款申请取消，经校验解冻');
      }
    }
    return c;
  });
  return {
    afterSale: db.prepare('SELECT * FROM after_sales WHERE id = ?').get(id),
    commissions,
  };
}

/** 听着游退款结果上报：登记并完成（一条流水走完冻结+撤销/回退） */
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

export function listAfterSales(db: DB, opts: { status?: string } = {}): any[] {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (opts.status) {
    cond.push('a.status = ?');
    params.push(opts.status);
  }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT a.*, o.goods_name, o.paid_fen, o.order_type
       FROM after_sales a LEFT JOIN order_snapshots o ON o.order_no = a.order_no
       ${where} ORDER BY a.id DESC LIMIT 500`
    )
    .all(...params);
}
