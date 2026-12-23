// 公开接口（免登录）：地推员 H5 司机领卡登记 + 关注服务号获取 openId
import express from 'express';
import QRCode from 'qrcode';
import type { DB } from '../db.js';
import { ok, fail } from '../auth.js';
import { createDriverApplication, bindDriverOpenid } from '../domain/distributors.js';
import { sendSmsCode, verifySmsCode, clearSmsCode } from '../domain/smsAdapter.js';
import { getFollowQrImageUrl, parseFollowScene, verifySignature, xmlField } from '../domain/wechatMpAdapter.js';
import { config } from '../config.js';

// 简易防刷：同一 IP 10 分钟内最多 20 次提交
const hits = new Map<string, number[]>();
function allow(ip: string): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
  if (arr.length >= 20) {
    hits.set(ip, arr);
    return false;
  }
  arr.push(now);
  hits.set(ip, arr);
  return true;
}

export function publicRouter(db: DB): express.Router {
  const r = express.Router();
  r.use(express.json());

  // ---- 短信验证码（mock 模式验证码随响应返回，便于联调；provider 模式接短信服务商） ----
  r.post('/sms-code', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!allow(ip)) return fail(res, 429, 42901, '请求过于频繁，请稍后再试');
    const phone = String(req.body?.phone ?? '').trim();
    if (!/^1\d{10}$/.test(phone)) return fail(res, 400, 40001, '请填写正确的 11 位手机号');
    try {
      ok(res, sendSmsCode(phone));
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  // ---- 司机领卡登记 ----
  r.post('/apply-card', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!allow(ip)) return fail(res, 429, 42901, '提交过于频繁，请稍后再试');
    const { name, phone, materialCode, promoter, smsCode } = req.body ?? {};
    if (!smsCode || !verifySmsCode(String(phone ?? '').trim(), String(smsCode))) {
      return fail(res, 400, 40001, '短信验证码错误或已过期，请重新获取');
    }
    try {
      const app = createDriverApplication(db, { name, phone, materialCode, promoter });
      clearSmsCode(String(phone ?? '').trim()); // 验证通过即失效
      ok(res, { id: app.id, status: app.status, followToken: app.follow_token });
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  // ---- 关注服务号二维码 + 状态轮询 ----
  r.get('/follow-qr', async (req, res) => {
    const token = String(req.query.token ?? '');
    const app = db.prepare("SELECT * FROM distributor_applications WHERE follow_token = ? AND type = 'driver'").get(token) as any;
    if (!app) return fail(res, 404, 40401, '登记信息不存在');
    if (app.openid) return ok(res, { bound: true });
    try {
      const out = await getFollowQrImageUrl(token);
      ok(res, { bound: false, mode: out.mode, qrUrl: out.qrUrl });
    } catch (e: any) {
      fail(res, 500, 50001, e.message);
    }
  });

  r.get('/apply-status', (req, res) => {
    const token = String(req.query.token ?? '');
    const app = db.prepare("SELECT * FROM distributor_applications WHERE follow_token = ? AND type = 'driver'").get(token) as any;
    if (!app) return fail(res, 404, 40401, '登记信息不存在');
    ok(res, { status: app.status, openidBound: !!app.openid });
  });

  // ---- mock 模式：模拟关注（打开即视为已关注服务号） ----
  r.get('/mock-follow-qr.png', async (req, res) => {
    const token = String(req.query.token ?? '');
    const url = `${config.publicBaseUrl}/api/public/mock-follow?token=${encodeURIComponent(token)}`;
    try {
      const buf = await QRCode.toBuffer(url, { width: 560, margin: 2 });
      res.type('image/png').send(buf);
    } catch (e: any) {
      fail(res, 500, 50001, e.message);
    }
  });

  r.get('/mock-follow', (req, res) => {
    const token = String(req.query.token ?? '');
    const app = db.prepare("SELECT * FROM distributor_applications WHERE follow_token = ? AND type = 'driver'").get(token) as any;
    if (!app) {
      res.type('html').send('<meta charset="utf-8"><h2>链接无效</h2>');
      return;
    }
    const openid = app.openid || `oMockMp_${app.applicant_phone || token.slice(0, 8)}`;
    bindDriverOpenid(db, token, openid);
    res.type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="font-family:sans-serif;text-align:center;padding:60px 20px;background:#f6f7fb">
<div style="background:#fff;border-radius:16px;padding:32px;max-width:420px;margin:0 auto">
<h2 style="color:#16a34a">✅ 已关注「听着游」服务号（模拟）</h2>
<p style="color:#666;line-height:1.8">司机 openId 已获取：<br><code style="font-size:12px;word-break:break-all">${openid}</code></p>
<p style="color:#999;font-size:13px">请返回登记页面查看结果</p>
</div></body>`);
  });

  // ---- 微信公众号事件回调（服务器配置 URL） ----
  // 验证：GET ?signature&timestamp&nonce&echostr → 原样返回 echostr
  r.get('/wechat/mp-callback', (req, res) => {
    const { signature, timestamp, nonce, echostr } = req.query as any;
    if (!verifySignature(String(signature ?? ''), String(timestamp ?? ''), String(nonce ?? ''))) {
      return res.status(403).send('invalid signature');
    }
    res.send(String(echostr ?? ''));
  });

  // 事件推送：关注（subscribe，EventKey 带 qrscene_ 前缀）或已关注扫码（SCAN）
  r.post('/wechat/mp-callback', express.text({ type: ['text/xml', 'application/xml', '*/xml'] }), (req, res) => {
    const { signature, timestamp, nonce } = req.query as any;
    if (!verifySignature(String(signature ?? ''), String(timestamp ?? ''), String(nonce ?? ''))) {
      return res.status(403).send('invalid signature');
    }
    const xml = typeof req.body === 'string' ? req.body : '';
    try {
      const msgType = xmlField(xml, 'MsgType');
      const event = xmlField(xml, 'Event');
      if (msgType === 'event' && (event === 'subscribe' || event === 'SCAN')) {
        const openid = xmlField(xml, 'FromUserName');
        const token = parseFollowScene(xmlField(xml, 'EventKey'));
        if (openid && token) bindDriverOpenid(db, token, openid);
      }
    } catch {
      /* 永不向微信返回错误，避免重试风暴 */
    }
    res.send('success');
  });

  return r;
}