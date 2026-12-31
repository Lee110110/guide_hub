// 听着游后端对接接口（X-Api-Key 认证）
import express from 'express';
import type { DB } from '../db.js';
import { requireApiKey, ok, fail } from '../auth.js';
import { recordScan, bindBuyer, recordRegistration, attributionQuery } from '../domain/bindings.js';
import { onOrderPaid, markOrderFlag } from '../domain/orders.js';
import { refundFromIntegration } from '../domain/afterSales.js';
import { z } from 'zod';
import { getOrderCommission, getCommissionSummary } from '../domain/commissionRead.js';

export function integrationRouter(db: DB): express.Router {
  const r = express.Router();
  r.use(express.json(), requireApiKey(db));

  r.post('/scan', (req, res) => {
    const { code, visitorId, codeType, ts } = req.body ?? {};
    if (!code || !visitorId) return fail(res, 400, 40001, '参数错误');
    try {
      ok(res, recordScan(db, { code, visitorId, codeType, ts }));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  // 扫物料码 → 建立购买归属（锁客期内有效）
  // 注：扫邀请码即时成为二级的接口已下线——一级拉二级只能走地推员 H5 注册申请 + 审批（/api/public/apply-card）
  r.post('/bind', (req, res) => {
    const { userId, materialCode, visitorId } = req.body ?? {};
    if (!userId || !materialCode) return fail(res, 400, 40001, '参数错误');
    ok(res, bindBuyer(db, { userId, materialCode, visitorId }));
  });

  r.post('/user-registered', (req, res) => {
    const { userId, visitorId, openid, phone, ts } = req.body ?? {};
    if (!userId) return fail(res, 400, 40001, '参数错误');
    ok(res, recordRegistration(db, { userId, visitorId, openid, phone, ts }));
  });

  const orderPaidSchema = z.object({
    orderNo: z.string().min(1),
    userId: z.string().min(1),
    orderType: z.enum(['base', 'membership', 'theme']),
    transactionId: z.string().optional(),
    goodsName: z.string().optional(),
    scenicName: z.string().optional(),
    paidFen: z.number().int().min(0),
    channel: z.string().optional(),
    paidAt: z.number().int().optional(),
    benefitOpened: z.boolean().optional(),
    channelSettled: z.boolean().optional(),
  });
  r.post('/order-paid', (req, res) => {
    const parsed = orderPaidSchema.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 40001, '参数错误');
    try {
      ok(res, onOrderPaid(db, parsed.data));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  for (const [flag, event] of [
    ['benefit_opened', 'benefit-opened'],
    ['channel_settled', 'channel-settled'],
    ['listening_started', 'listen-started'],
  ] as const) {
    r.post(`/order-${event}`, (req, res) => {
      const orderNo = String(req.body?.orderNo ?? '');
      if (!orderNo) return fail(res, 400, 40001, '缺少 orderNo');
      try {
        ok(res, markOrderFlag(db, orderNo, flag));
      } catch (e: any) {
        fail(res, 400, 40002, e.message);
      }
    });
  }

  r.post('/order-refund', (req, res) => {
    const { orderNo, type, refundFen, reason } = req.body ?? {};
    if (!orderNo) return fail(res, 400, 40001, '缺少 orderNo');
    try {
      ok(res, refundFromIntegration(db, { orderNo, type: type ?? 'full', refundFen: refundFen ?? 0, reason: reason ?? '退款' }));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  r.get('/order/:orderNo', (req, res) => {
    ok(res, attributionQuery(db, { orderNo: req.params.orderNo }));
  });

  // ---------- 佣金只读回读（供运营后台「收支概览」定时拉取） ----------

  // 单笔订单佣金（含 L1/L2 明细、状态、应付/已付金额）
  r.get('/commissions', (req, res) => {
    const orderNo = String(req.query.orderNo ?? '').trim();
    if (!orderNo) return fail(res, 400, 40001, '缺少 orderNo');
    ok(res, getOrderCommission(db, orderNo));
  });

  // 区间（paid_at，毫秒）或指定订单号集合 佣金汇总 + 按订单行（分页）
  r.get('/commissions/summary', (req, res) => {
    const fromRaw = req.query.from !== undefined && req.query.from !== '' ? Number(req.query.from) : undefined;
    const toRaw = req.query.to !== undefined && req.query.to !== '' ? Number(req.query.to) : undefined;
    const orderNos = req.query.orderNos
      ? String(req.query.orderNos)
          .split(',')
          .map(s => s.trim())
          .filter(Boolean)
      : [];
    if (orderNos.length > 200) return fail(res, 400, 40001, 'orderNos 一次最多 200 个');
    ok(
      res,
      getCommissionSummary(db, {
        from: fromRaw,
        to: toRaw,
        orderNos,
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 50,
      })
    );
  });

  return r;
}
