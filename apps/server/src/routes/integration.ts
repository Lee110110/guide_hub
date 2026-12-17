// 听着游后端对接接口（X-Api-Key 认证）。
// 对接契约详见 docs/miniapp-integration.md；所有接口幂等或明确报错。
import express from 'express';
import type { DB } from '../db.js';
import { requireApiKey, ok, fail } from '../auth.js';
import { recordScan, bindUser, recordRegistration, attributionQuery } from '../domain/bindings.js';
import { onOrderPaid, markOrderFlag } from '../domain/orders.js';
import { refundFromIntegration } from '../domain/afterSales.js';
import { z } from 'zod';

export function integrationRouter(db: DB): express.Router {
  const r = express.Router();
  r.use(express.json(), requireApiKey(db));

  const scanSchema = z.object({
    code: z.string().min(1),
    visitorId: z.string().min(1),
    ts: z.number().int().optional(),
  });
  r.post('/scan', (req, res) => {
    const parsed = scanSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 40001, '参数错误');
    try {
      ok(res, recordScan(db, parsed.data));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  const bindSchema = z.object({
    userId: z.string().min(1),
    visitorId: z.string().optional(),
    code: z.string().optional(),
  });
  r.post('/bind', (req, res) => {
    const parsed = bindSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 40001, '参数错误');
    ok(res, bindUser(db, parsed.data));
  });

  const regSchema = z.object({
    userId: z.string().min(1),
    visitorId: z.string().optional(),
    openid: z.string().optional(), // 小程序 openId（分账接收方）
    ts: z.number().int().optional(),
  });
  r.post('/user-registered', (req, res) => {
    const parsed = regSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 40001, '参数错误');
    try {
      ok(res, recordRegistration(db, parsed.data));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  const orderPaidSchema = z.object({
    orderNo: z.string().min(1),
    userId: z.string().min(1),
    orderType: z.enum(['base', 'membership', 'theme']),
    transactionId: z.string().optional(), // 微信支付订单号（分账指令必填，建议必传）
    goodsName: z.string().optional(),
    scenicName: z.string().optional(),
    paidFen: z.number().int().min(0),
    channel: z.string().optional(),
    paidAt: z.number().int().optional(),
    benefitOpened: z.boolean().optional(),
    channelSettled: z.boolean().optional(),
  });
  r.post('/order-paid', (req, res) => {
    const parsed = orderPaidSchema.safeParse(req.body);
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

  const refundSchema = z.object({
    orderNo: z.string().min(1),
    type: z.enum(['full', 'partial']),
    refundFen: z.number().int().min(0),
    reason: z.string().optional().default('退款'),
  });
  r.post('/order-refund', (req, res) => {
    const parsed = refundSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 40001, '参数错误');
    try {
      ok(res, refundFromIntegration(db, parsed.data));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  r.get('/order/:orderNo', (req, res) => {
    ok(res, attributionQuery(db, { orderNo: req.params.orderNo }));
  });

  return r;
}
