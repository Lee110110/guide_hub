// 运营后台接口（admin JWT：operator 运营 / finance 财务 / admin 全部）。
import express from 'express';
import jwt from 'jsonwebtoken';
import type { DB } from '../db.js';
import { requireAdmin, ok, fail, verifyPassword, signAdmin, hashPassword } from '../auth.js';
import { logAudit, getBalance } from '../db.js';
import {
  listGuides,
  createGuide,
  guideDetail,
  changeGuideStatus,
  updateGuide,
  resetGuidePassword,
  setGuidePlatformUserId,
  getGuide,
} from '../domain/guides.js';
import { attributionQuery, ensureUser, getUser, unbindDistributor, cleanExpiredBindings } from '../domain/bindings.js';
import { listOrders, markOrderFlag } from '../domain/orders.js';
import { registerAfterSale, completeAfterSale, cancelAfterSale, listAfterSales } from '../domain/afterSales.js';
import {
  runSettlementScan,
  commissionEvents,
  getCommissionById,
  freezeCommission,
  unfreezeCommission,
  retryShare,
} from '../domain/commissions.js';
import { overview, perUserTable, dailyVisitors, userStats, resolveRange } from '../domain/stats.js';
import { config, nowTs, money } from '../config.js';
import { createRole, updateRole, deleteRole, reviewApplication, assignUserRole } from '../domain/distributors.js';
import { getSetting, setSetting, getAllSettings, getLockInDays } from '../domain/settings.js';
import QRCode from 'qrcode';
import { z } from 'zod';

function csv(res: express.Response, filename: string, columns: [string, string][], rows: any[]) {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = columns.map(([, label]) => esc(label)).join(',');
  const body = rows
    .map((row) => columns.map(([key]) => esc(row[key])).join(','))
    .join('\n');
  res
    .header('Content-Type', 'text/csv; charset=utf-8')
    .header('Content-Disposition', `attachment; filename="${filename}"`)
    .send('﻿' + head + '\n' + body);
}

const fenCols: [string, string][] = [
  ['paid_fen', '实付(分)'],
  ['level', '级别'],
        ['beneficiary_user_id', '受益用户'],
        ['commission_fen', '佣金(分)'],
  ['refund_fen', '退款(分)'],
];

export function adminRouter(db: DB): express.Router {
  const r = express.Router();
  r.use(express.json());

  r.post('/auth/login', (req, res) => {
    const { username, password } = req.body ?? {};
    const u = db.prepare('SELECT * FROM admin_users WHERE username = ?').get(String(username ?? '')) as any;
    if (!u || !verifyPassword(String(password ?? ''), u.password_hash)) {
      return fail(res, 401, 40101, '账号或密码错误');
    }
    const token = signAdmin({ kind: 'admin', sub: u.id, username: u.username, role: u.role });
    ok(res, { token, role: u.role, displayName: u.display_name });
  });

  r.use(requireAdmin());

  r.get('/me', (req, res) => {
    const u = db.prepare('SELECT username, display_name, role FROM admin_users WHERE id = ?').get(req.adminAuth!.sub) as any;
    ok(res, u);
  });

  // ---------- 导游档案 ----------
  r.get('/guides', (req, res) => {
    ok(res, listGuides(db, { status: req.query.status as string, q: req.query.q as string }));
  });

  const createGuideSchema = z.object({
    displayName: z.string().min(1),
    phone: z.string().min(1),
    scenicAreas: z.array(z.string()).optional(),
    operatorName: z.string().optional(),
    username: z.string().optional(),
    platformUserId: z.string().optional(),
    note: z.string().optional(),
  });
  r.post('/guides', (req, res) => {
    const parsed = createGuideSchema.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 40001, '参数错误');
    try {
      const out = createGuide(db, parsed.data, req.adminAuth!.username);
      if (parsed.data.platformUserId) ensureUser(db, { userId: parsed.data.platformUserId });
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'guide.create', out.guide.guide_no, {
        code: out.code,
      });
      ok(res, { ...out, initialPassword: out.initialPassword }); // 初始密码仅本次返回
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  r.get('/guides/:id', (req, res) => {
    try {
      ok(res, guideDetail(db, Number(req.params.id)));
    } catch (e: any) {
      fail(res, 404, 40401, e.message);
    }
  });

  r.patch('/guides/:id', (req, res) => {
    try {
      const b = req.body ?? {};
      const g = updateGuide(db, Number(req.params.id), {
        display_name: b.displayName ?? b.display_name,
        phone: b.phone,
        scenic_areas: b.scenicAreas ?? b.scenic_areas,
        operator_name: b.operatorName ?? b.operator_name,
        note: b.note,
      });
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'guide.update', g.guide_no, req.body);
      ok(res, guideDetail(db, g.id));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  const statusSchema = z.object({
    to: z.enum(['active', 'paused', 'terminated']),
    reason: z.string().min(1),
    allowWithdrawal: z.boolean().optional(),
  });
  r.post('/guides/:id/status', (req, res) => {
    const parsed = statusSchema.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 40001, '参数错误：需指定状态与原因');
    try {
      const g = changeGuideStatus(
        db,
        Number(req.params.id),
        parsed.data.to,
        parsed.data.reason,
        req.adminAuth!.username,
        parsed.data.allowWithdrawal
      );
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, `guide.status.${parsed.data.to}`, g.guide_no, {
        reason: parsed.data.reason,
      });
      ok(res, guideDetail(db, g.id));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  r.post('/guides/:id/reset-password', (req, res) => {
    try {
      const out = resetGuidePassword(db, Number(req.params.id), req.adminAuth!.username);
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'guide.reset_password', String(req.params.id), {});
      ok(res, out);
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  r.patch('/guides/:id/account', (req, res) => {
    const { platformUserId } = req.body ?? {};
    try {
      setGuidePlatformUserId(db, Number(req.params.id), platformUserId ?? null);
      if (platformUserId) ensureUser(db, { userId: String(platformUserId) });
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'guide.bind_platform_user', String(req.params.id), {
        platformUserId,
      });
      ok(res, guideDetail(db, Number(req.params.id)));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });


  r.get('/guides/:id/qrcode.png', async (req, res) => {
    // img 标签无法携带 Authorization 头，仅此 PNG 端点允许 ?token= 传递令牌
    if (!req.adminAuth && typeof req.query.token === 'string') {
      try {
        const claims = jwt.verify(String(req.query.token), config.jwtSecret) as any;
        if (claims?.kind === 'admin') req.adminAuth = claims;
      } catch {
        /* 无效令牌 */
      }
    }
    if (!req.adminAuth) return fail(res, 401, 40100, '未登录或登录已过期');
    const card = db
      .prepare('SELECT * FROM guide_cards WHERE guide_id = ? AND disabled_at IS NULL')
      .get(Number(req.params.id)) as any;
    if (!card) return fail(res, 404, 40401, '专属码未生成');
    const buf = await QRCode.toBuffer(`${config.cardLinkPrefix}?g=${card.code}`, { width: 840, margin: 2 });
    res.type('image/png').send(buf);
  });

  r.get('/guides/:id/stats', (req, res) => {
    const acc = db.prepare('SELECT platform_user_id FROM guide_accounts WHERE guide_id = ?').get(Number(req.params.id)) as any;
    if (!acc?.platform_user_id) return ok(res, { range: 'today', unlinked: true });
    const range = resolveRange({
      range: (req.query.range as any) ?? 'today',
      from: req.query.from ? Number(req.query.from) : undefined,
      to: req.query.to ? Number(req.query.to) : undefined,
    });
    ok(res, userStats(db, acc.platform_user_id, { range: range.label as any, from: range.from, to: range.to }));
  });

  // ---------- 用户分佣查询（新增） ----------
  r.get('/users', (req, res) => {
    ok(res, db.prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT 500').all());
  });
  r.get('/users/:userId', (req, res) => {
    const u = getUser(db, String(req.params.userId));
    if (!u) return fail(res, 404, 40401, '用户不存在');
    const stats = userStats(db, u.user_id, { range: 'total' });
    const buyerBinding = db.prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'buyer'").get(u.user_id) ?? null;
    const distributorBinding = db.prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'distributor'").get(u.user_id) ?? null;
    const downlines = db
      .prepare("SELECT * FROM bindings WHERE inviter_user_id = ? AND binding_type = 'distributor' ORDER BY id DESC LIMIT 100")
      .all(u.user_id);
    const commissions = db
      .prepare('SELECT * FROM commissions WHERE beneficiary_user_id = ? ORDER BY id DESC LIMIT 100')
      .all(u.user_id);
    const applications = db
      .prepare('SELECT * FROM distributor_applications WHERE user_id = ? ORDER BY id DESC LIMIT 10')
      .all(u.user_id);
    ok(res, { user: u, stats, buyerBinding, distributorBinding, downlines, commissions, applications });
  });

  // 分配/变更计佣角色（新订单起生效，历史佣金不变）
  r.patch('/users/:userId/role', (req, res) => {
    const roleName = String(req.body?.roleName ?? '');
    if (!roleName) return fail(res, 400, 40001, '缺少 roleName');
    const before = getUser(db, String(req.params.userId));
    try {
      const u = assignUserRole(db, String(req.params.userId), roleName);
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'user.role', String(req.params.userId), {
        from: before?.role_name ?? null,
        to: roleName,
      });
      ok(res, u);
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  // ---------- 归属查询与留痕修正 ----------

  r.get('/attribution', (req, res) => {
    const { userId, orderNo, visitorId } = req.query as any;
    if (!userId && !orderNo && !visitorId) {
      return fail(res, 400, 40001, '请提供用户编号、订单号或访客 ID');
    }
    ok(
      res,
      attributionQuery(db, {
        userId,
        orderNo,
      })
    );
  });

  // ---------- 收益规则 ----------
  r.get('/rules', (req, res) => {
    ok(
      res,
      db
        .prepare(
          `SELECT * FROM rule_versions ORDER BY effective_from DESC`
        )
        .all()
    );
  });

  const ruleSchema = z.object({
    audience: z.enum(['default', 'guide']).optional(), // default 全体用户 | guide 导游（关联导游档案的用户）
    level1Bps: z.number().int().min(0).max(10000),
    level2Bps: z.number().int().min(0).max(10000),
    waitingDays: z.number().int().min(0).max(90),
    scope: z.array(z.enum(['base', 'membership', 'theme'])).min(1),
    channels: z.array(z.string()).optional(),
    note: z.string().optional(),
    effectiveFrom: z.number().int().optional(),
    status: z.enum(['active', 'inactive']).optional(),
  });
  r.post('/rules', (req, res) => {
    const parsed = ruleSchema.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 40001, '参数错误');
    const info = db
      .prepare(
        `INSERT INTO rule_versions (audience, level1_bps, level2_bps, waiting_days, status, scope, channels, note, effective_from, created_by, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        parsed.data.audience ?? 'default',
        parsed.data.level1Bps,
        parsed.data.level2Bps,
        parsed.data.waitingDays,
        parsed.data.status ?? 'active',
        JSON.stringify(parsed.data.scope),
        JSON.stringify(parsed.data.channels ?? []),
        parsed.data.note ?? '',
        parsed.data.effectiveFrom ?? nowTs(),
        req.adminAuth!.username,
        nowTs()
      );
    logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'rule.create', String(info.lastInsertRowid), parsed.data);
    ok(res, db.prepare('SELECT * FROM rule_versions WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  // 编辑规则版本（修改当前版本的未生效字段；已生效字段建议新建版本）
  r.patch('/rules/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM rule_versions WHERE id = ?').get(id) as any;
    if (!existing) return fail(res, 404, 40401, '规则版本不存在');
    const b = req.body ?? {};
    const fields: string[] = [];
    const params: unknown[] = [];
    const setters: [string, unknown][] = [
      ['audience', b.audience],
      ['level1_bps', b.level1Bps],
      ['level2_bps', b.level2Bps],
      ['waiting_days', b.waitingDays],
      ['status', b.status],
      ['scope', b.scope !== undefined ? JSON.stringify(b.scope) : undefined],
      ['note', b.note],
      ['effective_from', b.effectiveFrom],
    ];
    for (const [col, val] of setters) {
      if (val !== undefined) {
        fields.push(`${col} = ?`);
        params.push(val);
      }
    }
    if (fields.length) {
      params.push(id);
      db.prepare(`UPDATE rule_versions SET ${fields.join(', ')} WHERE id = ?`).run(...params);
    }
    logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'rule.update', String(id), b);
    ok(res, db.prepare('SELECT * FROM rule_versions WHERE id = ?').get(id));
  });

  // 删除规则版本（保护：不允许删除最后一条生效中的规则）
  r.delete('/rules/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM rule_versions WHERE id = ?').get(id) as any;
    if (!existing) return fail(res, 404, 40401, '规则版本不存在');
    // 保护：不允许删除所有生效中的规则（至少保留一条，否则系统无可用规则）
    if (existing.status === 'active' && existing.effective_from <= Date.now()) {
      const others = db
        .prepare("SELECT * FROM rule_versions WHERE status = 'active' AND effective_from <= ? AND id != ?")
        .all(Date.now(), id) as any[];
      // 检查删除后是否还有规则覆盖该范围
      const thisScope = JSON.parse(existing.scope || '[]') as string[];
      const hasReplacement = others.some((o) => {
        const oScope = JSON.parse(o.scope || '[]') as string[];
        return thisScope.some((s) => oScope.includes(s));
      });
      if (!hasReplacement) {
        return fail(res, 400, 40002, `不能删除：这是「${thisScope.join('、')}」唯一生效中的规则。请先新建同范围规则或启用其他规则。`);
      }
    }
    db.prepare('DELETE FROM rule_versions WHERE id = ?').run(id);
    logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'rule.delete', String(id), {});
    ok(res, { deleted: true });
  });

  // ---------- 订单与售后 ----------
  r.get('/orders', (req, res) => {
    ok(
      res,
      listOrders(db, {
        userId: (req.query.userId as string) || undefined,
        from: req.query.from ? Number(req.query.from) : undefined,
        to: req.query.to ? Number(req.query.to) : undefined,
      })
    );
  });

  r.get('/orders/:orderNo', (req, res) => {
    const order = db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(req.params.orderNo) as any;
    if (!order) return fail(res, 404, 40401, '订单不存在');
    const commissions = db.prepare('SELECT * FROM commissions WHERE order_no = ? ORDER BY level').all(req.params.orderNo);
    const binding = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(order.user_id) ?? null;
    const afterSales = db.prepare('SELECT * FROM after_sales WHERE order_no = ? ORDER BY id DESC').all(req.params.orderNo);
    ok(res, { order, commissions, binding, afterSales });
  });

  r.patch('/orders/:orderNo', (req, res) => {
    const { flag } = req.body ?? {};
    if (!['benefit_opened', 'channel_settled', 'listening_started'].includes(flag)) {
      return fail(res, 400, 40001, '不支持的字段');
    }
    try {
      ok(res, markOrderFlag(db, req.params.orderNo, flag));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  const afterSaleSchema = z.object({
    orderNo: z.string().min(1),
    type: z.enum(['full', 'partial']),
    refundFen: z.number().int().min(0).optional(),
    reason: z.string().min(1),
  });
  r.post('/after-sales', (req, res) => {
    const parsed = afterSaleSchema.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 40001, '参数错误');
    try {
      const out = registerAfterSale(db, {
        ...parsed.data,
        registeredBy: req.adminAuth!.username,
      });
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'after_sale.register', parsed.data.orderNo, parsed.data);
      ok(res, out);
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  r.patch('/after-sales/:id/complete', (req, res) => {
    const refundFen = Number(req.body?.refundFen ?? -1);
    if (refundFen < 0) return fail(res, 400, 40001, '请提供退款金额（分）');
    try {
      const out = completeAfterSale(db, Number(req.params.id), refundFen, req.adminAuth!.username);
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'after_sale.complete', String(req.params.id), { refundFen });
      ok(res, out);
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  r.patch('/after-sales/:id/cancel', (req, res) => {
    try {
      const out = cancelAfterSale(db, Number(req.params.id), req.adminAuth!.username);
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'after_sale.cancel', String(req.params.id), {});
      ok(res, out);
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  r.get('/after-sales', (req, res) => {
    ok(
      res,
      listAfterSales(db, {
        status: req.query.status as string,
      })
    );
  });

  // ---------- 佣金与提现（财务） ----------
  r.get('/commissions', (req, res) => {
    ok(res, commissionEvents(db, (req.query.userId as string) || undefined));
  });

  r.post('/settlement/run', requireAdmin('finance'), (req, res) => {
    const n = runSettlementScan(db, (req.body?.userId as string) || undefined, req.adminAuth!.username);
    logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'settlement.run', '', { settled: n });
    ok(res, { settled: n });
  });

  r.post('/commissions/:id/risk-freeze', requireAdmin('finance'), (req, res) => {
    const c = getCommissionById(db, Number(req.params.id));
    if (!c) return fail(res, 404, 40401, '佣金不存在');
    const reason = String(req.body?.reason ?? '风控冻结');
    const out = freezeCommission(db, c, 'risk', null, req.adminAuth!.username);
    logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'commission.risk_freeze', c.order_no, { reason });
    ok(res, out);
  });

  r.post('/commissions/:id/risk-unfreeze', requireAdmin('finance'), (req, res) => {
    const c = getCommissionById(db, Number(req.params.id));
    if (!c) return fail(res, 404, 40401, '佣金不存在');
    const out = unfreezeCommission(db, c, req.adminAuth!.username, String(req.body?.reason ?? '解除风险冻结'));
    logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'commission.risk_unfreeze', c.order_no, {});
    ok(res, out);
  });

  // 分账失败/结果不明 → 人工重试（指令幂等键不变，微信侧不重复分账）
  r.post('/commissions/:id/share-retry', requireAdmin('finance'), (req, res) => {
    const c = getCommissionById(db, Number(req.params.id));
    if (!c) return fail(res, 404, 40401, '佣金不存在');
    try {
      const out = retryShare(db, c, req.adminAuth!.username);
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'commission.share_retry', c.order_no, {});
      ok(res, out);
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });


  // ---------- 统计与导出 ----------
  r.get('/stats/overview', (req, res) => {
    ok(
      res,
      overview(db, {
        range: (req.query.range as any) ?? 'today',
        from: req.query.from ? Number(req.query.from) : undefined,
        to: req.query.to ? Number(req.query.to) : undefined,
      })
    );
  });

  r.get('/stats/users', (req, res) => {
    ok(
      res,
      perUserTable(db, {
        range: (req.query.range as any) ?? 'today',
        from: req.query.from ? Number(req.query.from) : undefined,
        to: req.query.to ? Number(req.query.to) : undefined,
      })
    );
  });

  r.get('/stats/daily-visitors', (req, res) => {
    ok(res, dailyVisitors(db, Number(req.query.days ?? 14)));
  });

  const exportPerm = requireAdmin('finance');
  r.get('/export/orders.csv', exportPerm, (req, res) => {
    const range = resolveRange({
      range: (req.query.range as any) ?? 'total',
      from: req.query.from ? Number(req.query.from) : undefined,
      to: req.query.to ? Number(req.query.to) : undefined,
    });
    const rows = listOrders(db, {
      userId: (req.query.userId as string) || undefined,
      from: range.from,
      to: range.to,
    });
    csv(
      res,
      'orders.csv',
      [
        ['order_no', '订单号'],
        ['guide_no', '导游编号'],
        ['guide_name', '导游'],
        ['user_id', '用户内部编号'],
        ['order_type', '商品类型'],
        ['goods_name', '商品'],
        ['scenic_name', '景区'],
        ...fenCols,
        ['rate_bps', '比例(万分比)'],
        ['commission_status', '佣金状态'],
        ['valid_deal', '有效成交'],
        ['channel', '支付渠道'],
        ['paid_at', '支付时间'],
        ['no_commission_reason', '未计佣原因'],
      ],
      rows.map((x: any) => ({ ...x, paid_at: new Date(x.paid_at).toISOString() }))
    );
    logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'export.orders', '', { count: rows.length });
  });

  r.get('/export/commissions.csv', exportPerm, (req, res) => {
    const rows = commissionEvents(db, (req.query.userId as string) || undefined);
    csv(
      res,
      'commissions.csv',
      [
        ['id', '流水号'],
        ['created_at', '时间'],
        ['guide_id', '导游ID'],
        ['order_no', '订单号'],
        ['type', '类型'],
        ['amount_fen', '金额(分)'],
        ['reason', '说明'],
        ['ref_type', '关联类型'],
        ['operator', '操作者'],
      ],
      rows.map((x: any) => ({ ...x, created_at: new Date(x.created_at).toISOString() }))
    );
    logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'export.commissions', '', { count: rows.length });
  });

  // ---------- 问题反馈 ----------
  r.get('/feedbacks', (req, res) => {
    ok(res, db.prepare("SELECT * FROM feedbacks ORDER BY id DESC LIMIT 200").all());
  });

  r.patch('/feedbacks/:id', (req, res) => {
    const { reply, resolve } = req.body ?? {};
    const f = db.prepare('SELECT * FROM feedbacks WHERE id = ?').get(Number(req.params.id)) as any;
    if (!f) return fail(res, 404, 40401, '反馈不存在');
    if (reply !== undefined) {
      db.prepare('UPDATE feedbacks SET reply = ? WHERE id = ?').run(String(reply), f.id);
    }
    if (resolve) {
      db.prepare("UPDATE feedbacks SET status = 'resolved', resolved_at = ? WHERE id = ?").run(nowTs(), f.id);
    }
    ok(res, db.prepare('SELECT * FROM feedbacks WHERE id = ?').get(f.id));
  });

  r.get('/audit-logs', (req, res) => {
    ok(res, db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200').all());
  });

  r.get('/card-config', (req, res) => {
    ok(res, { cardLinkPrefix: config.cardLinkPrefix, templateVersion: 'v1' });
  });

  // ---------- 绑定管理 ----------
  r.post('/bindings/unbind-distributor', (req, res) => {
    const userId = String(req.body?.userId ?? '');
    if (!userId) return fail(res, 400, 40001, '缺少 userId');
    const out = unbindDistributor(db, userId, req.adminAuth!.username);
    logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'binding.unbind', userId, {});
    ok(res, out);
  });

  r.post('/bindings/clean-expired', (_req, res) => {
    ok(res, { cleaned: cleanExpiredBindings(db) });
  });

  // ---------- 角色 ----------
  r.get('/roles', (_req, res) => {
    ok(res, db.prepare('SELECT * FROM distributor_roles ORDER BY tier, role_name').all());
  });

  r.post('/roles', (req, res) => {
    const { roleName, tier, level1Bps, level2Bps, scope, description } = req.body ?? {};
    if (!roleName || !tier || level1Bps === undefined || level2Bps === undefined) {
      return fail(res, 400, 40001, '参数错误');
    }
    try {
      ok(res, createRole(db, { roleName, tier, level1Bps, level2Bps, scope, description }));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  r.patch('/roles/:roleName', (req, res) => {
    try {
      updateRole(db, String(req.params.roleName), req.body ?? {});
      ok(res, db.prepare('SELECT * FROM distributor_roles WHERE role_name = ?').get(String(req.params.roleName)));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  r.delete('/roles/:roleName', (req, res) => {
    try {
      deleteRole(db, String(req.params.roleName));
      ok(res, { deleted: true });
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  // ---------- 申请审批 ----------
  r.get('/applications', (req, res) => {
    const status = req.query.status as string;
    const cond = status ? 'WHERE a.status = ?' : '';
    const params = status ? [status] : [];
    ok(res, db
      .prepare(
        `SELECT a.*, u.name, u.openid, u.distributor_tier, u.role_name
         FROM distributor_applications a LEFT JOIN users u ON u.user_id = a.user_id
         ${cond} ORDER BY a.created_at DESC LIMIT 200`
      )
      .all(...params));
  });

  r.post('/applications/:id/approve', (req, res) => {
    try {
      const out = reviewApplication(db, Number(req.params.id), true, req.body?.note ?? '', req.adminAuth!.username);
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'application.approve', String(req.params.id), {});
      ok(res, out);
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  r.post('/applications/:id/reject', (req, res) => {
    try {
      const out = reviewApplication(db, Number(req.params.id), false, req.body?.note ?? '', req.adminAuth!.username);
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'application.reject', String(req.params.id), {});
      ok(res, out);
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  // ---------- 全局设置 ----------
  r.get('/settings', (_req, res) => {
    const settings = db.prepare('SELECT * FROM global_settings').all() as any[];
    const out: any = {};
    for (const s of settings) out[s.key] = s.value;
    out.lockInDays = out.lock_in_days === 'permanent' ? null : Number(out.lock_in_days ?? 90);
    out.upgradeOrderThreshold = Number(out.upgrade_order_threshold ?? 500);
    ok(res, out);
  });

  r.put('/settings/:key', (req, res) => {
    const key = String(req.params.key);
    const value = String(req.body?.value ?? '');
    if (key === 'lock_in_days') {
      if (value === 'permanent' || value === '') {
        setSetting(db, 'lock_in_days', 'permanent');
      } else {
        const n = Number(value);
        if (!Number.isFinite(n) || n < 1 || n > 3650) return fail(res, 400, 40001, '锁客期须为 1-3650 或 permanent');
        setSetting(db, 'lock_in_days', String(Math.floor(n)));
      }
    } else if (key === 'upgrade_order_threshold') {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 1 || n > 100000) return fail(res, 400, 40001, '升级阈值须为正整数');
      setSetting(db, 'upgrade_order_threshold', String(Math.floor(n)));
    } else {
      setSetting(db, key, value);
    }
    logAudit(db, req.adminAuth!.username, req.adminAuth!.role, `settings.${key}`, '', { value });
    ok(res, { [key]: value });
  });

  return r;
}
