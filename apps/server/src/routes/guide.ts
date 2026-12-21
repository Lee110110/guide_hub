// 导游端接口（导游 JWT；分佣数据取关联用户）
import express from 'express';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import type { DB } from '../db.js';
import { requireGuide, ok, fail, verifyPassword, signGuide, hashPassword } from '../auth.js';
import { getGuide } from '../domain/guides.js';
import { getBalance } from '../db.js';
import { listOrders } from '../domain/orders.js';
import { listRoles, createApplication, getRole } from '../domain/distributors.js';
import { getUser, getBuyerChain, getDistributorUpline } from '../domain/bindings.js';
import { userStats, resolveRange } from '../domain/stats.js';
import { getLockInDays, getUpgradeOrderThreshold } from '../domain/settings.js';
import { config, nowTs } from '../config.js';
import { z } from 'zod';

function guideUserId(db: DB, guideId: number): string | null {
  const acc = db.prepare('SELECT platform_user_id FROM guide_accounts WHERE guide_id = ?').get(guideId) as any;
  return acc?.platform_user_id ?? null;
}

/** 二维码内容：物料码锁客 ?m= / 邀请码发展下线 ?i= */
function codeUrl(code: string, kind: 'material' | 'invite'): string {
  return `${config.cardLinkPrefix}?${kind === 'material' ? 'm' : 'i'}=${code}`;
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
    const token = signGuide({ kind: 'guide', sub: acc.id, guideId: acc.guide_id, username: acc.username });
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
      hashPassword(String(newPassword)), acc.id
    );
    ok(res, { changed: true });
  });

  const withGuide = (req: express.Request) => getGuide(db, req.guideAuth!.guideId)!;
  const withUid = (req: express.Request) => guideUserId(db, req.guideAuth!.guideId);

  r.get('/me', (req, res) => {
    const g = withGuide(req);
    const uid = withUid(req);
    const u = uid ? getUser(db, uid) : null;
    ok(res, {
      guideNo: g.guide_no, displayName: g.display_name, status: g.status,
      userId: uid,
      distributorTier: u?.distributor_tier ?? null,
      roleName: u?.role_name ?? null,
      materialCode: u?.material_code ?? null,
      inviteCode: u?.invite_code ?? null,
      hasOpenid: !!u?.openid,
    });
  });

  // 钱包
  r.get('/me/wallet', (req, res) => {
    const uid = withUid(req);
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

  // 物料码信息
  r.get('/me/material-code', (req, res) => {
    const uid = withUid(req);
    if (!uid) return fail(res, 404, 40401, '未关联用户');
    const u = getUser(db, uid);
    if (!u?.material_code) return fail(res, 404, 40401, '物料码未生成');
    ok(res, {
      materialCode: u.material_code,
      distributorTier: u.distributor_tier,
      roleName: u.role_name,
    });
  });

  // 申请成为一级分佣用户
  r.post('/me/apply-l1', (req, res) => {
    const uid = withUid(req);
    if (!uid) return fail(res, 400, 40001, '未关联用户');
    try {
      const app = createApplication(db, { userId: uid, type: 'new', reason: req.body?.reason });
      ok(res, app);
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  // 申请升级（二级→一级）
  r.post('/me/apply-upgrade', (req, res) => {
    const uid = withUid(req);
    if (!uid) return fail(res, 400, 40001, '未关联用户');
    try {
      const app = createApplication(db, { userId: uid, type: 'upgrade', reason: req.body?.reason });
      ok(res, app);
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  // 申请状态
  r.get('/me/applications', (req, res) => {
    const uid = withUid(req);
    if (!uid) return ok(res, []);
    ok(res, db
      .prepare('SELECT * FROM distributor_applications WHERE user_id = ? ORDER BY id DESC LIMIT 10')
      .all(uid));
  });

  // 分销上级信息
  r.get('/me/upline', (req, res) => {
    const uid = withUid(req);
    if (!uid) return ok(res, { upline: null });
    const upline = getDistributorUpline(db, uid);
    ok(res, { upline: upline ? { userId: upline.user_id, name: upline.name, roleName: upline.role_name } : null });
  });

  // 推广数据（今日/近7日/累计）
  r.get('/me/stats', (req, res) => {
    const uid = withUid(req);
    if (!uid) return ok(res, { range: 'today', unlinked: true });
    const range = (['today', 'last7', 'total'] as const).includes(req.query.range as any)
      ? (req.query.range as 'today' | 'last7' | 'total')
      : 'today';
    ok(res, userStats(db, uid, { range }));
  });

  // 手卡信息：物料码（锁客）+ 邀请码（发展二级下线）
  r.get('/me/card', (req, res) => {
    const g = withGuide(req);
    const uid = withUid(req);
    const u = uid ? getUser(db, uid) : null;
    if (!u) return fail(res, 404, 40401, '账号未关联分佣用户，请联系运营');
    ok(res, {
      guideNo: g.guide_no,
      displayName: g.display_name,
      materialCode: u.material_code,
      materialUrl: u.material_code ? codeUrl(u.material_code, 'material') : null,
      inviteCode: u.invite_code,
      inviteUrl: u.invite_code ? codeUrl(u.invite_code, 'invite') : null,
      distributorTier: u.distributor_tier,
    });
  });

  // 手卡二维码（img 标签无法带 Authorization 头，仅此 PNG 端点允许 ?token=）
  r.get('/me/card/qrcode.png', (req, res) => {
    if (!req.guideAuth && typeof req.query.token === 'string') {
      try {
        const claims = jwt.verify(String(req.query.token), config.jwtSecret) as any;
        if (claims?.kind === 'guide') req.guideAuth = claims;
      } catch {
        /* 无效令牌 */
      }
    }
    if (!req.guideAuth) return fail(res, 401, 40100, '未登录或登录已过期');
    const uid = withUid(req);
    const u = uid ? getUser(db, uid) : null;
    if (!u) return fail(res, 404, 40401, '账号未关联分佣用户');
    const kind = req.query.code === 'invite' ? 'invite' : 'material';
    const code = kind === 'invite' ? u.invite_code : u.material_code;
    if (!code) return fail(res, 404, 40401, '专属码未生成，请联系运营');
    QRCode.toBuffer(codeUrl(code, kind), { width: 840, margin: 2 }).then((buf) => {
      res.type('image/png').send(buf);
    });
  });

  // 合作规则（按角色费率说明，新模型）
  r.get('/me/rules', (req, res) => {
    const uid = withUid(req);
    const u = uid ? getUser(db, uid) : null;
    const lockInDays = getLockInDays(db);
    const upgradeThreshold = getUpgradeOrderThreshold(db);
    const role = u?.role_name ? getRole(db, u.role_name) : null;
    const l1Bps = role?.level1_bps ?? null;
    const l2Bps = role?.level2_bps ?? null;
    const rateText = role
      ? `一级 ${(l1Bps! / 100).toFixed(0)}% + 二级 ${(l2Bps! / 100).toFixed(0)}%`
      : '暂未分配计佣角色，请联系运营';
    ok(res, {
      tier: u?.distributor_tier ?? null,
      roleName: u?.role_name ?? null,
      level1Bps: l1Bps,
      level2Bps: l2Bps,
      rateText,
      lockInDays,
      upgradeThreshold,
      scope: role ? JSON.parse(role.scope || '[]') : [],
      ruleText: [
        role
          ? `您的计佣角色为「${role.role_name}」（${role.tier === 'l1' ? '一级' : '二级'}）：作为直接归属人得 ${(l1Bps! / 100).toFixed(0)}%，下线产生购买时得 ${(l2Bps! / 100).toFixed(0)}%。`
          : '您当前为普通用户：扫码购买不产生佣金关系，需申请成为分佣用户后才有计佣角色。',
        `计佣范围：单景区导览、全国会员、主题讲解（角色计佣范围 ${role ? JSON.parse(role.scope || '[]').join('、') : '—'}）。`,
        `游客扫物料码绑定后 ${lockInDays == null ? '长期有效（不限期）' : `${lockInDays} 天内`} 的订单（含首购与复购）参与分佣，期满后绑定自动失效，不可手动改绑。`,
        `邀请码用于发展二级下线：下线扫邀请码后成为您的二级分佣用户（永久绑定，仅管理员可解绑）。二级累计计佣订单达 ${upgradeThreshold} 单可申请升级为一级。`,
        '佣金通过微信支付分账自动打入受益人微信零钱（以其小程序注册 openId 为收款方）。部分或全额退款后整笔佣金撤销，已分账部分发起回退。',
      ].join('\n'),
    });
  });

  // 分佣身份与升级进度
  r.get('/me/distributor', (req, res) => {
    const uid = withUid(req);
    if (!uid) return ok(res, { tier: null, unlinked: true });
    const u = getUser(db, uid);
    const threshold = getUpgradeOrderThreshold(db);
    const stats = userStats(db, uid, { range: 'total' });
    const pending = db
      .prepare("SELECT * FROM distributor_applications WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1")
      .get(uid) as any;
    const role = u?.role_name ? getRole(db, u.role_name) : null;
    ok(res, {
      tier: u?.distributor_tier ?? null,
      roleName: u?.role_name ?? null,
      roleStatus: role?.status ?? null,
      level1Bps: role?.level1_bps ?? null,
      level2Bps: role?.level2_bps ?? null,
      totalOrders: stats.validDealCount ?? 0,
      upgradeThreshold: threshold,
      pendingApplication: pending ?? null,
    });
  });

  // 佣金订单列表：受益用户维度
  r.get('/me/orders', (req, res) => {
    const uid = withUid(req);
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
      rateBps: o.level_bps,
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

  // 角色列表
  r.get('/roles', (_req, res) => {
    ok(res, listRoles(db));
  });

  r.post('/me/feedbacks', (req, res) => {
    const g = withGuide(req);
    const { category, content, orderNo } = req.body ?? {};
    if (!content) return fail(res, 400, 40001, '请填写问题描述');
    db.prepare('INSERT INTO feedbacks (guide_id, category, content, order_no, created_at) VALUES (?,?,?,?,?)')
      .run(g.id, category ?? 'other', String(content).slice(0, 1000), String(orderNo ?? '').slice(0, 64), nowTs());
    ok(res, { submitted: true });
  });

  r.get('/me/feedbacks', (req, res) => {
    const g = withGuide(req);
    ok(res, db.prepare('SELECT * FROM feedbacks WHERE guide_id = ? ORDER BY id DESC LIMIT 100').all(g.id));
  });

  return r;
}
