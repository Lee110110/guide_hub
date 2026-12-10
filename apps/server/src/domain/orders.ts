// 订单域：听着游支付事件 → 订单快照 + 计佣。只快照、不持有订单；计佣依据下单时规则版本。
import type { DB } from '../db.js';
import { nowTs } from '../config.js';
import { createCommission, evalOrderSettlement, type CommissionRow } from './commissions.js';

export interface OrderPaidInput {
  orderNo: string;
  userId: string;
  orderType: 'base' | 'membership' | 'theme';
  goodsName?: string;
  scenicName?: string;
  paidFen: number;
  channel?: string;
  paidAt?: number;
  benefitOpened?: boolean;
  channelSettled?: boolean;
}

export function ruleAt(db: DB, ts: number, guideId?: number | null): any | undefined {
  // 导游专属规则优先，无则回退全局默认规则（guide_id IS NULL）
  if (guideId) {
    const own = db
      .prepare(
        'SELECT * FROM rule_versions WHERE guide_id = ? AND effective_from <= ? ORDER BY effective_from DESC, id DESC LIMIT 1'
      )
      .get(guideId, ts);
    if (own) return own;
  }
  return db
    .prepare(
      'SELECT * FROM rule_versions WHERE guide_id IS NULL AND effective_from <= ? ORDER BY effective_from DESC, id DESC LIMIT 1'
    )
    .get(ts);
}

/**
 * 解析导游适用规则。锁客期（attribute_days）按"专属规则未填则继承全局默认"的口径取有效值：
 * 返回对象含 effective_attribute_days（null = 永久计佣）。
 */
export function resolveRule(db: DB, ts: number, guideId?: number | null): any | null {
  const rule = ruleAt(db, ts, guideId);
  if (!rule) return null;
  let attributeDays = rule.attribute_days ?? null;
  if (guideId && rule.guide_id === guideId && rule.attribute_days == null) {
    const globalRule = ruleAt(db, ts, null);
    attributeDays = globalRule?.attribute_days ?? null;
  }
  return { ...rule, effective_attribute_days: attributeDays };
}

/** 判定订单支付时间是否在游客绑定的锁客期内（attribute_days 为空 = 永久） */
export function withinAttributeWindow(binding: any, attributeDays: number | null, paidAt: number): boolean {
  if (attributeDays == null) return true;
  return paidAt <= binding.bound_at + attributeDays * 86_400_000;
}

/** 支付成功（幂等，按订单号） */
export function onOrderPaid(db: DB, input: OrderPaidInput): {
  snapshot: any;
  commission: CommissionRow | null;
  reason: string;
} {
  const existing = db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(input.orderNo);
  if (existing) {
    const commission = db
      .prepare('SELECT * FROM commissions WHERE order_no = ?')
      .get(input.orderNo) as CommissionRow | null;
    return { snapshot: existing, commission, reason: '重复上报，返回已有快照' };
  }
  const paidAt = input.paidAt ?? nowTs();
  const binding = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(input.userId) as any;
  const guideId: number | null = binding ? binding.guide_id : null;
  // 规则按导游解析：专属规则优先，全局默认兜底（锁客期字段同样继承）
  const rule = resolveRule(db, paidAt, guideId);
  const attributeDays = rule?.effective_attribute_days ?? null;

  let rateBps: number | null = null;
  let ruleVersionId: number | null = null;
  let noCommissionReason = '';

  if (!binding) {
    noCommissionReason = '无归属绑定（自然流量）';
  } else {
    const guide = db.prepare('SELECT * FROM guides WHERE id = ?').get(binding.guide_id) as any;
    const selfAcc = db
      .prepare('SELECT * FROM guide_accounts WHERE platform_user_id = ?')
      .get(input.userId) as any;
    if (selfAcc) {
      noCommissionReason = '导游本人购买，不计推广佣金';
    } else if (guide.status === 'terminated') {
      noCommissionReason = '导游合作已终止，不再计佣';
    } else if (guide.status === 'paused') {
      noCommissionReason = '导游暂停新增推广，不再计新单佣金';
    } else if (!withinAttributeWindow(binding, attributeDays, paidAt)) {
      // 锁客期外：订单仍归属该导游（可查证），但不计佣
      noCommissionReason = `归属已过期：锁客期 ${attributeDays} 天（绑定于 ${new Date(binding.bound_at).toISOString().slice(0, 10)}），锁客期外订单不计佣`;
    } else if (!rule) {
      noCommissionReason = '无生效收益规则';
    } else {
      const scope = JSON.parse(rule.scope || '[]') as string[];
      if (!scope.includes(input.orderType)) {
        noCommissionReason = `商品类型 ${input.orderType} 不在计佣范围`;
      }
    }
  }

  if (rule) {
    rateBps = rule.rate_bps;
    ruleVersionId = rule.id;
  }

  db.prepare(
    `INSERT INTO order_snapshots (order_no, user_id, guide_id, order_type, goods_name, scenic_name, paid_fen, channel,
       rate_bps, rule_version_id, benefit_opened, channel_settled, no_commission_reason, paid_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    input.orderNo,
    input.userId,
    guideId,
    input.orderType,
    input.goodsName ?? '',
    input.scenicName ?? '',
    input.paidFen,
    input.channel ?? 'wxpay',
    rateBps,
    ruleVersionId,
    input.benefitOpened ? 1 : 0,
    input.channelSettled ? 1 : 0,
    noCommissionReason,
    paidAt,
    nowTs()
  );

  let commission: CommissionRow | null = null;
  if (!noCommissionReason && guideId !== null && rule) {
    createCommission(db, {
      orderNo: input.orderNo,
      guideId,
      baseFen: input.paidFen,
      rateBps: rule.rate_bps,
      waitingDays: rule.waiting_days,
      paidAt,
    });
    if (input.benefitOpened && input.channelSettled) {
      evalOrderSettlement(db, input.orderNo);
    }
    commission = db
      .prepare('SELECT * FROM commissions WHERE order_no = ?')
      .get(input.orderNo) as CommissionRow | null;
  }
  return {
    snapshot: db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(input.orderNo),
    commission,
    reason: noCommissionReason || '已计佣',
  };
}

/** 权益开通 / 渠道结算 / 开始收听（幂等置位，前两者触发结算评估） */
export function markOrderFlag(
  db: DB,
  orderNo: string,
  flag: 'benefit_opened' | 'channel_settled' | 'listening_started'
): { ok: boolean; snapshot: any } {
  const row = db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(orderNo) as any;
  if (!row) throw new Error('订单不存在：' + orderNo);
  if (!row[flag]) {
    db.prepare(`UPDATE order_snapshots SET ${flag} = 1 WHERE order_no = ?`).run(orderNo);
  }
  if (flag !== 'listening_started') evalOrderSettlement(db, orderNo);
  return { ok: true, snapshot: db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(orderNo) };
}

export function listOrders(
  db: DB,
  opts: { guideId?: number; from?: number; to?: number; status?: 'all' | 'pending_settle' | 'settled' | 'frozen' | 'revoked' | 'pending_deduct' | 'unattributed' | 'refunded' }
): any[] {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (opts.guideId) {
    cond.push('o.guide_id = ?');
    params.push(opts.guideId);
  }
  if (opts.from) {
    cond.push('o.paid_at >= ?');
    params.push(opts.from);
  }
  if (opts.to) {
    cond.push('o.paid_at < ?');
    params.push(opts.to);
  }
  if (opts.status && opts.status !== 'all') {
    if (opts.status === 'unattributed') {
      cond.push('o.guide_id IS NULL');
    } else if (opts.status === 'refunded') {
      cond.push('o.valid_deal = 0');
    } else {
      cond.push('c.status = ?');
      params.push(opts.status);
    }
  }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT o.*, c.id AS commission_id, c.amount_fen AS commission_fen, c.rate_bps, c.status AS commission_status,
              c.expected_settle_at, g.guide_no, g.display_name AS guide_name
       FROM order_snapshots o
       LEFT JOIN commissions c ON c.order_no = o.order_no
       LEFT JOIN guides g ON g.id = o.guide_id
       ${where} ORDER BY o.paid_at DESC LIMIT 500`
    )
    .all(...params);
}
