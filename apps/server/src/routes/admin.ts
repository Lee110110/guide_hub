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
  unbindGuideWechat,
} from '../domain/guides.js';
import { manualBind, attributionQuery } from '../domain/bindings.js';
import { listOrders, markOrderFlag } from '../domain/orders.js';
import { registerAfterSale, completeAfterSale, cancelAfterSale, listAfterSales } from '../domain/afterSales.js';
import {
  listWithdrawals,
  approveWithdrawal,
  rejectWithdrawal,
  payWithdrawal,
  queryWithdrawalResult,
  resolveUnknownWithdrawal,
  resumeOnHold,
  withdrawalTransfers,
} from '../domain/withdrawals.js';
import {
  runSettlementScan,
  commissionEvents,
  getCommissionById,
  freezeCommission,
  unfreezeCommission,
} from '../domain/commissions.js';
import { overview, perGuideTable, dailyVisitors, guideStats, resolveRange } from '../domain/stats.js';
import { config, nowTs, money } from '../config.js';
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
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'guide.bind_platform_user', String(req.params.id), {
        platformUserId,
      });
      ok(res, guideDetail(db, Number(req.params.id)));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  // 客服解绑收款微信（导游申诉/被盗号后的处理路径，留痕）
  r.delete('/guides/:id/wechat', (req, res) => {
    try {
      unbindGuideWechat(db, Number(req.params.id), req.adminAuth!.username);
      logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'guide.unbind_wechat', String(req.params.id), {});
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
    const range = resolveRange({
      range: (req.query.range as any) ?? 'today',
      from: req.query.from ? Number(req.query.from) : undefined,
      to: req.query.to ? Number(req.query.to) : undefined,
    });
    ok(res, guideStats(db, Number(req.params.id), { range: range.label as any, from: range.from, to: range.to }));
  });

  // ---------- 归属查询与留痕修正 ----------
  r.post('/bindings', (req, res) => {
    const schema = z.object({
      userId: z.string().min(1),
      guideId: z.number().int(),
      reason: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 40001, '参数错误');
    const out = manualBind(db, parsed.data, req.adminAuth!.username);
    logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'binding.manual', parsed.data.userId, parsed.data);
    ok(res, out);
  });

  r.get('/attribution', (req, res) => {
    const { guideId, userId, orderNo, visitorId } = req.query as any;
    if (!guideId && !userId && !orderNo && !visitorId) {
      return fail(res, 400, 40001, '请提供导游、用户编号、订单号或访客 ID');
    }
    ok(
      res,
      attributionQuery(db, {
        guideId: guideId ? Number(guideId) : undefined,
        userId,
        orderNo,
        visitorId,
      })
    );
  });

  // ---------- 收益规则 ----------
  r.get('/rules', (req, res) => {
    ok(
      res,
      db
        .prepare(
          `SELECT rv.*, g.guide_no, g.display_name AS guide_name
           FROM rule_versions rv LEFT JOIN guides g ON g.id = rv.guide_id
           ORDER BY rv.effective_from DESC`
        )
        .all()
    );
  });

  const ruleSchema = z.object({
    rateBps: z.number().int().min(0).max(10000),
    waitingDays: z.number().int().min(0).max(90),
    attributeDays: z.number().int().min(1).max(3650).optional(), // 计佣锁客期（天）：不传 = 永久计佣
    scope: z.array(z.enum(['base', 'membership', 'theme'])).min(1),
    channels: z.array(z.string()).optional(),
    note: z.string().optional(),
    effectiveFrom: z.number().int().optional(),
    guideId: z.number().int().optional(), // 指定导游 = 专属规则；不传 = 全局默认
  });
  r.post('/rules', (req, res) => {
    const parsed = ruleSchema.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 40001, '参数错误');
    if (parsed.data.guideId) {
      const g = db.prepare('SELECT id FROM guides WHERE id = ?').get(parsed.data.guideId);
      if (!g) return fail(res, 400, 40002, '指定导游不存在');
    }
    const info = db
      .prepare(
        `INSERT INTO rule_versions (guide_id, rate_bps, waiting_days, attribute_days, scope, channels, note, effective_from, created_by, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        parsed.data.guideId ?? null,
        parsed.data.rateBps,
        parsed.data.waitingDays,
        parsed.data.attributeDays ?? null,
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

  // ---------- 订单与售后 ----------
  r.get('/orders', (req, res) => {
    ok(
      res,
      listOrders(db, {
        guideId: req.query.guideId ? Number(req.query.guideId) : undefined,
        from: req.query.from ? Number(req.query.from) : undefined,
        to: req.query.to ? Number(req.query.to) : undefined,
        status: req.query.status as any,
      })
    );
  });

  r.get('/orders/:orderNo', (req, res) => {
    const order = db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(req.params.orderNo) as any;
    if (!order) return fail(res, 404, 40401, '订单不存在');
    const commission = db.prepare('SELECT * FROM commissions WHERE order_no = ?').get(req.params.orderNo) ?? null;
    const binding = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(order.user_id) ?? null;
    const guide = order.guide_id
      ? db.prepare('SELECT id, guide_no, display_name, status FROM guides WHERE id = ?').get(order.guide_id) ?? null
      : null;
    const afterSales = db.prepare('SELECT * FROM after_sales WHERE order_no = ? ORDER BY id DESC').all(req.params.orderNo);
    ok(res, { order, commission, binding, guide, afterSales });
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
        guideId: req.query.guideId ? Number(req.query.guideId) : undefined,
      })
    );
  });

  // ---------- 佣金与提现（财务） ----------
  r.get('/commissions', (req, res) => {
    ok(res, commissionEvents(db, req.query.guideId ? Number(req.query.guideId) : undefined));
  });

  r.post('/settlement/run', requireAdmin('finance'), (req, res) => {
    const n = runSettlementScan(db, req.body?.guideId ? Number(req.body.guideId) : undefined, req.adminAuth!.username);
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

  r.get('/withdrawals', (req, res) => {
    ok(
      res,
      listWithdrawals(db, {
        guideId: req.query.guideId ? Number(req.query.guideId) : undefined,
        status: req.query.status as string,
      })
    );
  });

  r.get('/withdrawals/:id', (req, res) => {
    const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(Number(req.params.id)) as any;
    if (!w) return fail(res, 404, 40401, '提现申请不存在');
    ok(res, { ...w, transfers: withdrawalTransfers(db, w.id) });
  });

  const wAction = (fn: (id: number, admin: string, body: any) => any, action: string) =>
    ((req: express.Request, res: express.Response) => {
      try {
        const out = fn(Number(req.params.id), req.adminAuth!.username, req.body ?? {});
        logAudit(db, req.adminAuth!.username, req.adminAuth!.role, `withdrawal.${action}`, String(req.params.id), req.body ?? {});
        ok(res, out);
      } catch (e: any) {
        fail(res, 400, 40002, e.message);
      }
    }) as express.RequestHandler;

  r.post('/withdrawals/:id/approve', requireAdmin('finance'), wAction((id, admin) => approveWithdrawal(db, id, admin), 'approve'));
  r.post('/withdrawals/:id/reject', requireAdmin('finance'), wAction((id, admin, body) => rejectWithdrawal(db, id, String(body?.reason ?? '未提供原因'), admin), 'reject'));
  r.post('/withdrawals/:id/pay', requireAdmin('finance'), wAction((id, admin) => payWithdrawal(db, id, admin), 'pay'));
  r.post('/withdrawals/:id/query', requireAdmin('finance'), wAction((id, admin) => queryWithdrawalResult(db, id, admin), 'query'));
  r.post('/withdrawals/:id/resolve', requireAdmin('finance'), wAction((id, admin, body) => resolveUnknownWithdrawal(db, id, body?.result === 'success' ? 'success' : 'fail', String(body?.detail ?? ''), admin), 'resolve'));
  r.post('/withdrawals/:id/resume', requireAdmin('finance'), wAction((id, admin) => resumeOnHold(db, id, admin), 'resume'));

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

  r.get('/stats/guides', (req, res) => {
    ok(
      res,
      perGuideTable(db, {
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
      guideId: req.query.guideId ? Number(req.query.guideId) : undefined,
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
    const rows = commissionEvents(db, req.query.guideId ? Number(req.query.guideId) : undefined);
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

  r.get('/export/withdrawals.csv', exportPerm, (req, res) => {
    const rows = listWithdrawals(db, { guideId: req.query.guideId ? Number(req.query.guideId) : undefined });
    csv(
      res,
      'withdrawals.csv',
      [
        ['withdraw_no', '申请号'],
        ['payment_no', '支付请求号'],
        ['guide_no', '导游编号'],
        ['guide_name', '导游'],
        ['guide_phone', '联系电话'],
        ['amount_fen', '金额(分)'],
        ['status', '状态'],
        ['reject_reason', '失败/驳回原因'],
        ['created_at', '申请时间'],
        ['resolved_at', '完结时间'],
      ],
      rows.map((x: any) => ({
        ...x,
        created_at: new Date(x.created_at).toISOString(),
        resolved_at: x.resolved_at ? new Date(x.resolved_at).toISOString() : '',
      }))
    );
    logAudit(db, req.adminAuth!.username, req.adminAuth!.role, 'export.withdrawals', '', { count: rows.length });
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

  return r;
}
