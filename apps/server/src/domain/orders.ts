// 订单域：角色驱动的佣金计算。
// 佣金链：买家 → 归属人（分佣用户，按角色取 L1 比例）→ 归属人的上级（按角色取 L2 比例）。
// 仅分佣用户（l1/l2）产生佣金；普通用户归属不产生佣金。
// 自购：分佣用户本人购买（无指向他人的购买归属）→ 本人不拿 L1；若有分销上级，上级拿 L2。
import type { DB } from '../db.js';
import { nowTs } from '../config.js';
import { createCommission, evalOrderSettlement, type CommissionRow } from './commissions.js';
import { getBuyerChain } from './bindings.js';
import { getRatesForRole } from './distributors.js';

export interface OrderPaidInput {
  orderNo: string;
  userId: string;
  orderType: 'base' | 'membership' | 'theme';
  transactionId?: string;
  goodsName?: string;
  scenicName?: string;
  paidFen: number;
  channel?: string;
  paidAt?: number;
  benefitOpened?: boolean;
  channelSettled?: boolean;
}

/** 支付成功（幂等，按订单号）→ 按角色驱动生成佣金 */
export function onOrderPaid(db: DB, input: OrderPaidInput): {
  snapshot: any;
  commissions: CommissionRow[];
  reason: string;
} {
  const existing = db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(input.orderNo);
  if (existing) {
    const commissions = db
      .prepare('SELECT * FROM commissions WHERE order_no = ? ORDER BY level')
      .all(input.orderNo) as CommissionRow[];
    return { snapshot: existing, commissions, reason: '重复上报' };
  }
  const paidAt = input.paidAt ?? nowTs();
  const buyer = db.prepare('SELECT * FROM users WHERE user_id = ?').get(input.userId) as any;
  let chain = getBuyerChain(db, input.userId);

  // 自购判定 ①：购买归属指向买家本人（历史自绑数据，或同手机号）→ 不作为购买归属
  if (chain.owner) {
    const samePhone = buyer?.phone && chain.owner.phone && buyer.phone === chain.owner.phone;
    if (chain.owner.user_id === input.userId || samePhone) chain = { owner: null, upline: null };
  }
  // 自购判定 ②：买家本人是分佣用户（本账号，或手机号匹配的本地分佣用户——地推司机的本地用户）
  let selfDist: any = null;
  if (!chain.owner && buyer) {
    if (buyer.distributor_tier) {
      selfDist = buyer;
    } else if (buyer.phone) {
      selfDist =
        db
          .prepare('SELECT * FROM users WHERE phone = ? AND distributor_tier IS NOT NULL AND user_id != ?')
          .get(buyer.phone, input.userId) ?? null;
    }
  }
  // 自购的上级：自己的分销关系上级
  let selfUpline: any = null;
  if (selfDist) {
    const dbind = db
      .prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'distributor'")
      .get(selfDist.user_id) as any;
    if (dbind) selfUpline = db.prepare('SELECT * FROM users WHERE user_id = ?').get(dbind.inviter_user_id) ?? null;
  }

  let noCommissionReason = '';
  if (!chain.owner && !selfDist) {
    noCommissionReason = '无购买归属（未扫物料码或已过期）';
  } else if (chain.owner) {
    if (!chain.owner.distributor_tier) {
      noCommissionReason = '归属人非分佣用户';
    } else if ((chain.owner.cooperation_status ?? 'active') !== 'active') {
      noCommissionReason = `归属人合作已${chain.owner.cooperation_status === 'paused' ? '暂停' : '终止'}`;
    } else {
      const rates = getRatesForRole(db, chain.owner.role_name, input.orderType);
      if (!rates) {
        noCommissionReason = `归属人角色无匹配规则（角色：${chain.owner.role_name ?? '无'}，商品：${input.orderType}）`;
      }
    }
  } else if (selfDist) {
    // 自购：本人不拿 L1；有分销上级时上级拿 L2
    if ((selfDist.cooperation_status ?? 'active') !== 'active') {
      noCommissionReason = `归属人合作已${selfDist.cooperation_status === 'paused' ? '暂停' : '终止'}`;
    } else if (!selfUpline) {
      noCommissionReason = '自购不计佣（无分销上级）';
    } else if (!selfUpline.distributor_tier) {
      noCommissionReason = '自购不计佣（上级非分佣用户）';
    } else if ((selfUpline.cooperation_status ?? 'active') !== 'active') {
      noCommissionReason = `上级合作已${selfUpline.cooperation_status === 'paused' ? '暂停' : '终止'}`;
    } else {
      const ur = getRatesForRole(db, selfUpline.role_name, input.orderType);
      if (!ur) {
        noCommissionReason = `上级角色无匹配规则（角色：${selfUpline.role_name ?? '无'}，商品：${input.orderType}）`;
      }
    }
  }

  db.prepare(
    `INSERT INTO order_snapshots (order_no, user_id, order_type, goods_name, scenic_name, paid_fen, channel,
       benefit_opened, channel_settled, transaction_id, no_commission_reason, paid_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    input.orderNo, input.userId, input.orderType, input.goodsName ?? '', input.scenicName ?? '',
    input.paidFen, input.channel ?? 'wxpay', input.benefitOpened ? 1 : 0, input.channelSettled ? 1 : 0,
    input.transactionId ?? null, noCommissionReason, paidAt, nowTs()
  );

  const commissions: CommissionRow[] = [];
  if (!noCommissionReason) {
    if (chain.owner) {
      const ownerRates = getRatesForRole(db, chain.owner.role_name, input.orderType);
      if (ownerRates) {
        // L1 佣金：归归属人
        commissions.push(
          createCommission(db, {
            commissionNo: `${input.orderNo}-L1`,
            orderNo: input.orderNo,
            level: 1,
            beneficiaryUserId: chain.owner.user_id,
            beneficiaryRole: chain.owner.role_name,
            baseFen: input.paidFen,
            levelBps: ownerRates.level1Bps,
            waitingDays: 7,
            paidAt,
          })
        );

        // L2 佣金：归归属人的上级（上级是分佣用户、合作正常且有匹配规则时）
        if (chain.upline && chain.upline.distributor_tier && (chain.upline.cooperation_status ?? 'active') === 'active') {
          const uplineRates = getRatesForRole(db, chain.upline.role_name, input.orderType);
          if (uplineRates) {
            commissions.push(
              createCommission(db, {
                commissionNo: `${input.orderNo}-L2`,
                orderNo: input.orderNo,
                level: 2,
                beneficiaryUserId: chain.upline.user_id,
                beneficiaryRole: chain.upline.role_name,
                baseFen: input.paidFen,
                levelBps: uplineRates.level2Bps,
                waitingDays: 7,
                paidAt,
              })
            );
          }
        }
      }
    } else if (selfDist && selfUpline) {
      // 自购：本人不拿 L1；上级按自己的角色规则拿 L2 比例
      const ur = getRatesForRole(db, selfUpline.role_name, input.orderType);
      if (ur) {
        commissions.push(
          createCommission(db, {
            commissionNo: `${input.orderNo}-L2`,
            orderNo: input.orderNo,
            level: 2,
            beneficiaryUserId: selfUpline.user_id,
            beneficiaryRole: selfUpline.role_name,
            baseFen: input.paidFen,
            levelBps: ur.level2Bps,
            waitingDays: 7,
            paidAt,
          })
        );
      }
    }
    if (input.benefitOpened && input.channelSettled) {
      evalOrderSettlement(db, input.orderNo);
    }
  }
  return {
    snapshot: db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(input.orderNo),
    commissions,
    reason: noCommissionReason || `已计佣 ${commissions.length} 条`,
  };
}

/** 权益开通 / 渠道结算 / 开始收听 */
export function markOrderFlag(
  db: DB,
  orderNo: string,
  flag: 'benefit_opened' | 'channel_settled' | 'listening_started'
): { ok: boolean } {
  const row = db.prepare('SELECT 1 FROM order_snapshots WHERE order_no = ?').get(orderNo);
  if (!row) throw new Error('订单不存在');
  db.prepare(`UPDATE order_snapshots SET ${flag} = 1 WHERE order_no = ?`).run(orderNo);
  if (flag !== 'listening_started') evalOrderSettlement(db, orderNo);
  return { ok: true };
}

export function listOrders(db: DB, opts: { userId?: string; beneficiaryUserId?: string; from?: number; to?: number }): any[] {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (opts.userId) { cond.push('o.user_id = ?'); params.push(opts.userId); }
  if (opts.beneficiaryUserId) { cond.push('c.beneficiary_user_id = ?'); params.push(opts.beneficiaryUserId); }
  if (opts.from) { cond.push('o.paid_at >= ?'); params.push(opts.from); }
  if (opts.to) { cond.push('o.paid_at < ?'); params.push(opts.to); }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT o.*, c.commission_no, c.level, c.beneficiary_user_id, c.amount_fen AS commission_fen,
              c.level_bps, c.status AS commission_status, c.expected_settle_at
       FROM order_snapshots o LEFT JOIN commissions c ON c.order_no = o.order_no
       ${where} ORDER BY o.paid_at DESC LIMIT 500`
    )
    .all(...params);
}
