// 订单域：支付事件 → 订单快照 + 两级佣金。
// 佣金结构：一单最多两条（-L1 一级 7% / -L2 二级 3%）；邀请人无上级 → -L1 按合并比例（10%）拿满。
import type { DB } from '../db.js';
import { nowTs } from '../config.js';
import {
  createCommission,
  evalOrderSettlement,
  type CommissionRow,
} from './commissions.js';
import { getChain } from './bindings.js';
import { withinAttributeWindow } from './attribute.js';
import { getLockInDays } from './settings.js';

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

/**
 * 判断用户是否为导游（关联了导游档案的用户）
 */
function isGuideUser(db: DB, userId: string): boolean {
  const acc = db.prepare('SELECT 1 FROM guide_accounts WHERE platform_user_id = ?').get(userId);
  return !!acc;
}

/**
 * 规则解析（多条并行生效 + 人群分层）：按订单商品类型 + 受益用户人群匹配。
 * 优先级：导游用户先找 audience='guide' 规则 → 找不到则回退 audience='default'。
 * 每层内再按 scope 匹配商品类型，同 scope 取 effective_from 最新。
 */
export function ruleAt(db: DB, ts: number, orderType?: string, beneficiaryUserId?: string): any | undefined {
  const isGuide = beneficiaryUserId ? isGuideUser(db, beneficiaryUserId) : false;
  const audiences = isGuide ? ['guide', 'default'] : ['default'];

  for (const audience of audiences) {
    const candidates = db
      .prepare(
        "SELECT * FROM rule_versions WHERE status = 'active' AND effective_from <= ? AND audience = ? ORDER BY effective_from DESC, id DESC"
      )
      .all(ts, audience) as any[];

    for (const r of candidates) {
      if (!orderType) return r; // 未指定商品类型（展示场景）→ 该人群最新一条
      const scope = JSON.parse(r.scope || '[]') as string[];
      if (scope.includes(orderType)) return r;
    }
  }
  return undefined;
}

/** 支付成功（幂等，按订单号）→ 生成一/两条佣金 */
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
    return { snapshot: existing, commissions, reason: '重复上报，返回已有快照' };
  }
  const paidAt = input.paidAt ?? nowTs();
  const chain = getChain(db, input.userId);
  const binding = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(input.userId) as any;

  // 分别为 L1 / L2 受益人解析规则（各自判断是否导游 → 匹配对应人群规则）
  const ruleL1 = chain.l1 ? ruleAt(db, paidAt, input.orderType, chain.l1.user_id) : undefined;
  const ruleL2 = chain.l2 ? ruleAt(db, paidAt, input.orderType, chain.l2.user_id) : undefined;

  let noCommissionReason = '';
  if (!chain.l1) {
    noCommissionReason = '无邀请人（自然流量）';
  } else if (!ruleL1) {
    noCommissionReason = '无生效收益规则';
  } else if (!withinAttributeWindow(binding, getLockInDays(db), paidAt)) {
    const lid = getLockInDays(db);
    noCommissionReason = `锁客期外订单（绑定后 ${lid ?? '不限'} 天）`;
  } else {
    const scope = JSON.parse(ruleL1.scope || '[]') as string[];
    if (!scope.includes(input.orderType)) {
      noCommissionReason = `商品类型 ${input.orderType} 不在计佣范围`;
    }
  }

  db.prepare(
    `INSERT INTO order_snapshots (order_no, user_id, order_type, goods_name, scenic_name, paid_fen, channel,
       benefit_opened, channel_settled, transaction_id, no_commission_reason, paid_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    input.orderNo,
    input.userId,
    input.orderType,
    input.goodsName ?? '',
    input.scenicName ?? '',
    input.paidFen,
    input.channel ?? 'wxpay',
    input.benefitOpened ? 1 : 0,
    input.channelSettled ? 1 : 0,
    input.transactionId ?? null,
    noCommissionReason,
    paidAt,
    nowTs()
  );

  const commissions: CommissionRow[] = [];
  if (!noCommissionReason && ruleL1 && chain.l1) {
    // 一级：直接邀请人；无上级时按合并比例拿满（用 L1 受益人的规则）
    const l1Bps = chain.l2 ? ruleL1.level1_bps : ruleL1.level1_bps + ruleL1.level2_bps;
    commissions.push(
      createCommission(db, {
        commissionNo: `${input.orderNo}-L1`,
        orderNo: input.orderNo,
        level: 1,
        beneficiaryUserId: chain.l1.user_id,
        baseFen: input.paidFen,
        levelBps: l1Bps,
        waitingDays: ruleL1.waiting_days,
        paidAt,
      })
    );
    // 二级：邀请人的邀请人（用 L2 受益人自己的规则，找不到则用 L1 规则的二级比例兜底）
    if (chain.l2) {
      const ruleForL2 = ruleL2 ?? ruleL1;
      commissions.push(
        createCommission(db, {
          commissionNo: `${input.orderNo}-L2`,
          orderNo: input.orderNo,
          level: 2,
          beneficiaryUserId: chain.l2.user_id,
          baseFen: input.paidFen,
          levelBps: ruleForL2.level2_bps,
          waitingDays: ruleForL2.waiting_days,
          paidAt,
        })
      );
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
  opts: {
    userId?: string;
    beneficiaryUserId?: string;
    from?: number;
    to?: number;
    status?: 'all' | string;
  }
): any[] {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (opts.userId) {
    cond.push('o.user_id = ?');
    params.push(opts.userId);
  }
  if (opts.beneficiaryUserId) {
    cond.push('c.beneficiary_user_id = ?');
    params.push(opts.beneficiaryUserId);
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
      cond.push("o.no_commission_reason LIKE '无邀请%'");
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
      `SELECT o.*, c.commission_no, c.level, c.beneficiary_user_id, c.amount_fen AS commission_fen,
              c.level_bps, c.status AS commission_status, c.expected_settle_at
       FROM order_snapshots o
       LEFT JOIN commissions c ON c.order_no = o.order_no
       ${where} ORDER BY o.paid_at DESC LIMIT 500`
    )
    .all(...params);
}
