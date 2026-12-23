// 听着游后端对接接口（X-Api-Key 认证）
import express from 'express';
import type { DB } from '../db.js';
import { requireApiKey, ok, fail } from '../auth.js';
import { recordScan, bindBuyer, bindDistributor, recordRegistration, attributionQuery } from '../domain/bindings.js';
import { onOrderPaid, markOrderFlag } from '../domain/orders.js';
import { refundFromIntegration } from '../domain/afterSales.js';
import { z } from 'zod';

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
  r.post('/bind', (req, res) => {
    const { userId, materialCode, visitorId } = req.body ?? {};
    if (!userId || !materialCode) return fail(res, 400, 40001, '参数错误');
    ok(res, bindBuyer(db, { userId, materialCode, visitorId }));
  });

  // 扫邀请码 → 成为二级分佣用户（建立 L2→L1 分销关系）
  r.post('/distributor-bind', (req, res) => {
    const { userId, inviteCode } = req.body ?? {};
    if (!userId || !inviteCode) return fail(res, 400, 40001, '参数错误');
    ok(res, bindDistributor(db, { userId, inviteCode }));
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

  return r;
}
