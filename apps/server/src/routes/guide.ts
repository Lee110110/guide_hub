// 导游端接口（导游 JWT；分佣数据取关联用户）
import express from 'express';
import type { DB } from '../db.js';
import { requireGuide, ok, fail, verifyPassword, signGuide, hashPassword } from '../auth.js';
import { getGuide } from '../domain/guides.js';
import { getBalance } from '../db.js';
import { listOrders } from '../domain/orders.js';
import { listRoles, createApplication } from '../domain/distributors.js';
import { getUser, getBuyerChain, getDistributorUpline } from '../domain/bindings.js';
import { config, nowTs } from '../config.js';
import { z } from 'zod';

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
    });
  });

  // 钱包
  r.get('/me/wallet', (req, res) => {
    const uid = withUid(req);
    if (!uid) return ok(res, { balances: null, validDeals: { count: 0, fen: 0 } });
    const bal = getBalance(db, uid);
    const valid = (
      db
        .prepare("SELECT COUNT(*) AS cnt, IFNULL(SUM(paid_fen),0) AS fen FROM order_snapshots WHERE valid_deal = 1 AND order_no IN (SELECT order_no FROM commissions WHERE beneficiary_user_id = ?)")
        .get(uid) as any
    );
    ok(res, {
      balances: {
        pendingSettleFen: bal.pending_settle_fen,
        sharingFen: bal.sharing_fen,
        sharedFen: bal.shared_fen,
        frozenFen: bal.frozen_fen,
        pendingDeductFen: bal.pending_deduct_fen,
      },
      validDeals: { count: valid.cnt, fen: valid.fen },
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

  // 佣金订单
  r.get('/me/orders', (req, res) => {
    const uid = withUid(req);
    if (!uid) return ok(res, []);
    ok(res, listOrders(db, { userId: uid }).filter((o: any) => o.commission_no));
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
