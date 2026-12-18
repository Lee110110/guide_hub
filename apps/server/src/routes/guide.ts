// 导游端接口（导游 JWT；只能看自己的数据，A10）。
// 分成数据取关联用户（platform_user_id → users/user_balances/commissions）。
import express from 'express';
import jwt from 'jsonwebtoken';
import type { DB } from '../db.js';
import { requireGuide, ok, fail, verifyPassword, signGuide, hashPassword } from '../auth.js';
import { getGuide } from '../domain/guides.js';
import { getBalance } from '../db.js';
import { userStats, resolveRange } from '../domain/stats.js';
import { listOrders } from '../domain/orders.js';
import { ruleAt } from '../domain/orders.js';
import { getLockInDays } from '../domain/settings.js';
import { config, nowTs } from '../config.js';
import QRCode from 'qrcode';
import { z } from 'zod';

function cardUrl(code: string): string {
  return `${config.cardLinkPrefix}?g=${code}`;
}

/** 导游关联的用户编号（分成主体）；无关联返回 null */
function guideUserId(db: DB, guideId: number): string | null {
  const acc = db.prepare('SELECT platform_user_id FROM guide_accounts WHERE guide_id = ?').get(guideId) as any;
  return acc?.platform_user_id ?? null;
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
  const withUserId = (req: express.Request) => guideUserId(db, req.guideAuth!.guideId);

  r.get('/me', (req, res) => {
    const g = withGuide(req);
    const uid = withUserId(req);
    const u = uid ? db.prepare('SELECT * FROM users WHERE user_id = ?').get(uid) as any : null;
    ok(res, {
      guideNo: g.guide_no,
      displayName: g.display_name,
      status: g.status,
      operatorName: g.operator_name,
      userId: uid,
      inviteCode: u?.invite_code ?? null,
    });
  });

  // 钱包：受益用户维度的分账资金池
  r.get('/me/wallet', (req, res) => {
    const uid = withUserId(req);
    if (!uid) return ok(res, { balances: null, todayValidDeals: { count: 0, fen: 0 }, totalValidDeals: { count: 0, fen: 0 }, unlinked: true });
    const bal = getBalance(db, uid);
    const today = userStats(db, uid, { range: 'today' });
    const total = userStats(db, uid, { range: 'total' });
    ok(res, {
      balances: {
        pendingSettleFen: bal.pending_settle_fen,
        sharingFen: bal.sharing_fen,
        sharedFen: bal.shared_fen,
        frozenFen: bal.frozen_fen,
        pendingDeductFen: bal.pending_deduct_fen,
      },
      todayValidDeals: { count: today.validDealCount, fen: today.validDealFen },
      totalValidDeals: { count: total.validDealCount, fen: total.validDealFen },
    });
  });

  r.get('/me/stats', (req, res) => {
    const uid = withUserId(req);
    if (!uid) return ok(res, { range: 'today', unlinked: true });
    const range = (['today', 'last7', 'total'] as const).includes(req.query.range as any)
      ? (req.query.range as 'today' | 'last7' | 'total')
      : 'today';
    ok(res, userStats(db, uid, { range }));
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
    const g = withGuide(req);
    const card = db.prepare('SELECT * FROM guide_cards WHERE guide_id = ? AND disabled_at IS NULL').get(g.id) as any;
    if (!card) return fail(res, 404, 40401, '专属码未生成');
    QRCode.toBuffer(cardUrl(card.code), { width: 840, margin: 2 }).then((buf) => {
      res.type('image/png').send(buf);
    });
  });

  // 佣金订单列表：受益用户维度
  r.get('/me/orders', (req, res) => {
    const uid = withUserId(req);
    if (!uid) return ok(res, []);
    const range = (['today', 'last7', 'total'] as const).includes(req.query.range as any)
      ? (req.query.range as 'today' | 'last7' | 'total')
      : 'last7';
    const { from, to } = resolveRange({ range });
    const rows = listOrders(db, { beneficiaryUserId: uid, from, to });
    const visible = rows.map((o: any) => ({
      orderNo: o.order_no,
      goodsName: o.goods_name,
      orderType: o.order_type,
      paidAt: o.paid_at,
      baseFen: o.paid_fen,
      levelBps: o.level_bps,
      level: o.level,
      commissionFen: o.commission_fen,
      commissionStatus: o.commission_status,
      expectedSettleAt: o.expected_settle_at,
      validDeal: !!o.valid_deal,
      refundFen: o.refund_fen,
      noCommissionReason: o.no_commission_reason,
    }));
    ok(res, visible);
  });

  r.get('/me/rules', (req, res) => {
    const rule = ruleAt(db, nowTs());
    if (!rule) return fail(res, 404, 40402, '暂无生效的合作规则，请联系运营');
    const attributeDays = getLockInDays(db);
    const totalBps = rule.level1_bps + rule.level2_bps;
    ok(res, {
      level1Bps: rule.level1_bps,
      level2Bps: rule.level2_bps,
      totalBps,
      rateText: `一级 ${(rule.level1_bps / 100).toFixed(0)}% + 二级 ${(rule.level2_bps / 100).toFixed(0)}%（合计 ${totalBps / 100}%）`,
      waitingDays: rule.waiting_days,
      attributeDays,
      scope: JSON.parse(rule.scope || '[]'),
      effectiveFrom: rule.effective_from,
      note: rule.note,
      ruleText: [
        `推广分佣：一级（直接邀请人）${(rule.level1_bps / 100).toFixed(0)}% + 二级 ${rule.level2_bps / 100}%，合计 ${totalBps / 100}%；您的邀请人若无上级，对方拿满合计比例。`,
        `计佣范围：单景区语音导览、全国会员（商品类型 ${JSON.parse(rule.scope || '[]').join('、')}）。`,
        `游客绑定后 ${attributeDays == null ? '长期有效（不限期）' : `${attributeDays} 天内`} 产生的订单（含首购与复购）参与分佣；期满后新订单不再分佣。`,
        `支付成功后佣金记为待结算，统一 ${rule.waiting_days} 天等待期，且权益正常开通、无处理中售后、满足支付渠道结算条件后自动发起微信分账。`,
        '部分或全额退款成功后，整笔订单佣金撤销、不计有效成交；已分账部分发起分账回退，回退失败形成追缴，后续分账收益优先抵扣。',
        '人人参与：任何用户登录即有邀请码；绑定以首次扫码为准，不可改绑、不可自绑；佣金通过微信支付分账自动打入受益人微信零钱。',
      ].join('\n'),
    });
  });

  r.post('/me/feedbacks', (req, res) => {
    const g = withGuide(req);
    const { category, content, orderNo } = req.body ?? {};
    if (!content) return fail(res, 400, 40001, '请填写问题描述');
    const info = db
      .prepare(
        `INSERT INTO feedbacks (guide_id, category, content, order_no, created_at)
         VALUES (?,?,?,?,?)`
      )
      .run(
        g.id,
        ['commission', 'withdrawal', 'other'].includes(category) ? category : 'other',
        String(content).slice(0, 1000),
        String(orderNo ?? '').slice(0, 64),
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
