// 导游端接口（导游 JWT；只能看自己的数据，A10）。
// 隐私约束：只返回汇总与必要的匿名订单信息，不提供游客手机号/微信身份/真实姓名。
import express from 'express';
import jwt from 'jsonwebtoken';
import type { DB } from '../db.js';
import { requireGuide, ok, fail, verifyPassword, signGuide, hashPassword } from '../auth.js';
import { guideDetail, getGuide } from '../domain/guides.js';
import { getBalance } from '../db.js';
import { guideStats, resolveRange } from '../domain/stats.js';
import { listOrders } from '../domain/orders.js';
import {
  applyWithdrawal,
  listWithdrawals,
  withdrawalTransfers,
} from '../domain/withdrawals.js';
import { getGuideWechat, bindGuideWechat } from '../domain/guides.js';
import { ruleAt, resolveRule } from '../domain/orders.js';
import { money, config, nowTs } from '../config.js';import QRCode from 'qrcode';
import { z } from 'zod';

function cardUrl(code: string): string {
  return `${config.cardLinkPrefix}?g=${code}`;
}

export function guideRouter(db: DB): express.Router {
  const r = express.Router();
  r.use(express.json());

  r.post('/auth/login', (req, res) => {
    const { username, password } = req.body ?? {};
    if (!username || !password) return fail(res, 400, 40001, '请输入账号和密码');
    const acc = db.prepare('SELECT * FROM guide_accounts WHERE username = ?').get(String(username)) as any;
    if (!acc || acc.status !== 'enabled' || !verifyPassword(String(password), acc.password_hash)) {
      return fail(res, 401, 40101, '账号或密码错误');
    }
    const guide = getGuide(db, acc.guide_id);
    if (!guide) return fail(res, 401, 40101, '账号未关联导游档案');
    db.prepare('UPDATE guide_accounts SET last_login_at = ? WHERE id = ?').run(nowTs(), acc.id);
    const token = signGuide({
      kind: 'guide',
      sub: acc.id,
      guideId: acc.guide_id,
      username: acc.username,
    });
    ok(res, { token, mustChangePassword: !!acc.must_change_password, guideNo: guide.guide_no, displayName: guide.display_name });
  });

  r.use(requireGuide);

  r.post('/auth/change-password', (req, res) => {
    const { oldPassword, newPassword } = req.body ?? {};
    if (!newPassword || String(newPassword).length < 6) return fail(res, 400, 40001, '新密码至少 6 位');
    const acc = db.prepare('SELECT * FROM guide_accounts WHERE id = ?').get(req.guideAuth!.sub) as any;
    if (!acc || !verifyPassword(String(oldPassword ?? ''), acc.password_hash)) {
      return fail(res, 400, 40001, '原密码错误');
    }
    db.prepare('UPDATE guide_accounts SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(
      hashPassword(String(newPassword)),
      acc.id
    );
    ok(res, { changed: true });
  });

  const withGuide = (req: express.Request) => getGuide(db, req.guideAuth!.guideId)!;

  r.get('/me', (req, res) => {
    const g = withGuide(req);
    ok(res, {
      guideNo: g.guide_no,
      displayName: g.display_name,
      status: g.status,
      operatorName: g.operator_name,
    });
  });

  r.get('/me/wallet', (req, res) => {
    const g = withGuide(req);
    const bal = getBalance(db, g.id);
    const today = guideStats(db, g.id, { range: 'today' });
    const total = guideStats(db, g.id, { range: 'total' });
    ok(res, {
      balances: {
        pendingSettleFen: bal.pending_settle_fen,
        withdrawableFen: bal.withdrawable_fen,
        frozenFen: bal.frozen_fen,
        pendingDeductFen: bal.pending_deduct_fen,
        occupiedFen: bal.occupied_fen,
        paidOutFen: bal.paid_out_fen,
      },
      todayValidDeals: { count: today.validDealCount, fen: today.validDealFen },
      totalValidDeals: { count: total.validDealCount, fen: total.validDealFen },
    });
  });

  r.get('/me/stats', (req, res) => {
    const g = withGuide(req);
    const range = (['today', 'last7', 'total'] as const).includes(req.query.range as any)
      ? (req.query.range as 'today' | 'last7' | 'total')
      : 'today';
    ok(res, guideStats(db, g.id, { range }));
  });

  r.get('/me/card', (req, res) => {
    const g = withGuide(req);
    const card = db.prepare('SELECT * FROM guide_cards WHERE guide_id = ? AND disabled_at IS NULL').get(g.id) as any;
    if (!card) return fail(res, 404, 40401, '专属码未生成，请联系运营');
    ok(res, {
      code: card.code,
      url: cardUrl(card.code),
      templateVersion: card.template_version,
      guideNo: g.guide_no,
      displayName: g.display_name,
    });
  });

  r.get('/me/card/qrcode.png', (req, res) => {
    // img 标签无法携带 Authorization 头，仅此 PNG 端点允许 ?token= 传递令牌
    if (!req.guideAuth && typeof req.query.token === 'string') {
      try {
        const claims = jwt.verify(req.query.token, config.jwtSecret) as any;
        if (claims?.kind === 'guide') req.guideAuth = claims;
      } catch {
        /* 无效令牌 */
      }
    }
    const g = withGuide(req);
    const card = db.prepare('SELECT * FROM guide_cards WHERE guide_id = ? AND disabled_at IS NULL').get(g.id) as any;
    if (!card) return fail(res, 404, 40401, '专属码未生成');
    QRCode.toBuffer(cardUrl(card.code), { width: 840, margin: 2 }).then((buf) => {
      res.type('image/png').send(buf);
    });
  });

  r.get('/me/orders', (req, res) => {
    const g = withGuide(req);
    const range = (['today', 'last7', 'total'] as const).includes(req.query.range as any)
      ? (req.query.range as 'today' | 'last7' | 'total')
      : 'last7';
    const { from, to } = resolveRange({ range });
    const rows = listOrders(db, { guideId: g.id, from, to });
    const visible = rows.map((o: any) => ({
      orderNo: o.order_no,
      goodsName: o.goods_name,
      orderType: o.order_type,
      paidAt: o.paid_at,
      baseFen: o.paid_fen,
      rateBps: o.rate_bps,
      commissionFen: o.commission_fen,
      commissionStatus: o.commission_status,
      expectedSettleAt: o.expected_settle_at,
      validDeal: !!o.valid_deal,
      refundFen: o.refund_fen,
      noCommissionReason: o.no_commission_reason,
    }));
    ok(res, visible);
  });

  // ---------- 收款微信（提现打款至微信零钱的收款身份） ----------
  r.get('/me/wechat', (req, res) => {
    const g = withGuide(req);
    const w = getGuideWechat(db, g.id);
    // 前端展示掩码，完整 openId 只在服务端与后台
    if (w.bound) {
      ok(res, {
        bound: true,
        wxName: w.wxName,
        wxOpenidMasked: w.wxOpenid!.slice(0, 6) + '****' + w.wxOpenid!.slice(-4),
        boundAt: w.boundAt,
      });
    } else {
      ok(res, { bound: false });
    }
  });

  r.post('/me/wechat', (req, res) => {
    const g = withGuide(req);
    const { name, code } = req.body ?? {};
    try {
      const out = bindGuideWechat(db, g.id, { name: String(name ?? ''), code, mode: config.wechatAuthMode });
      ok(res, {
        bound: true,
        wxName: out.wxName,
        wxOpenidMasked: out.wxOpenid.slice(0, 6) + '****' + out.wxOpenid.slice(-4),
        boundAt: out.boundAt,
      });
    } catch (e: any) {
      fail(res, 400, 40004, e.message);
    }
  });

  const applySchema = z.object({ note: z.string().max(100).optional() });
  r.post('/me/withdrawals', (req, res) => {
    const g = withGuide(req);
    const parsed = applySchema.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 40001, '参数错误');
    try {
      ok(res, applyWithdrawal(db, g.id, parsed.data.note ?? ''));
    } catch (e: any) {
      fail(res, 400, 40003, e.message);
    }
  });

  r.get('/me/withdrawals', (req, res) => {
    const g = withGuide(req);
    const rows = listWithdrawals(db, { guideId: g.id }).map((w: any) => ({
      ...w,
      transfers: withdrawalTransfers(db, w.id),
    }));
    ok(res, rows);
  });

  r.get('/me/rules', (req, res) => {
    const g = withGuide(req);
    // 本人专属规则优先，无则全局默认（锁客期字段继承全局默认）
    const rule = resolveRule(db, nowTs(), g.id);
    if (!rule) return fail(res, 404, 40402, '暂无生效的合作规则，请联系运营');
    const attributeDays = rule.effective_attribute_days ?? null;
    ok(res, {
      rateBps: rule.rate_bps,
      rateText: `${(rule.rate_bps / 100).toFixed(0)}%`,
      waitingDays: rule.waiting_days,
      attributeDays,
      scope: JSON.parse(rule.scope || '[]'),
      effectiveFrom: rule.effective_from,
      note: rule.note,
      ruleText: [
        `推广佣金 = 游客实付金额 × ${(rule.rate_bps / 100).toFixed(0)}%（金额精确到分，统一四舍五入）。`,
        `计佣范围：单景区语音导览、全国会员（商品类型 ${JSON.parse(rule.scope || '[]').join('、')}）。`,
        `游客绑定后 ${attributeDays == null ? '长期有效（不限期）' : `${attributeDays} 天内`} 产生的订单（含首购与复购）参与计佣；锁客期满后该游客新订单不再计佣。`,
        `支付成功后佣金记为待结算，统一 ${rule.waiting_days} 天等待期，且权益正常开通、无处理中售后、无风险冻结、满足支付渠道结算条件后方可转入可提现。`,
        '部分或全额退款成功后，整笔订单佣金撤销、不计有效成交；已打款部分形成待抵扣金额，后续新收益优先抵扣。',
        '游客归属以首次有效扫码来源为准，注册时正式建立，后续扫码不改绑；导游本人购买不计佣。',
        '满 10 元可申请全部可提现余额提现至微信零钱，人工审核后打款。',
      ].join('\n'),
    });
  });

  r.post('/me/feedbacks', (req, res) => {
    const g = withGuide(req);
    const { category, content, orderNo, withdrawalId } = req.body ?? {};
    if (!content) return fail(res, 400, 40001, '请填写问题描述');
    const info = db
      .prepare(
        `INSERT INTO feedbacks (guide_id, category, content, order_no, withdrawal_id, created_at)
         VALUES (?,?,?,?,?,?)`
      )
      .run(
        g.id,
        ['commission', 'withdrawal', 'other'].includes(category) ? category : 'other',
        String(content).slice(0, 1000),
        String(orderNo ?? '').slice(0, 64),
        withdrawalId ?? null,
        nowTs()
      );
    ok(res, db.prepare('SELECT * FROM feedbacks WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  r.get('/me/feedbacks', (req, res) => {
    const g = withGuide(req);
    ok(
      res,
      db.prepare('SELECT * FROM feedbacks WHERE guide_id = ? ORDER BY id DESC LIMIT 100').all(g.id)
    );
  });

  return r;
}
