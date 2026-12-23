// 服务号（公众号）适配器：带参关注二维码（获取司机 openId）+ 关注事件回调
// mock 模式：二维码指向本地模拟关注页（打开即视为已关注，便于演示与验收）
// wechat 模式：调用公众号 API 生成带参二维码；关注/已关注扫码事件由 /api/public/wechat/mp-callback 接收
import crypto from 'node:crypto';
import { config } from '../config.js';

const SCENE_PREFIX = 'apply_';

export function followScene(token: string): string {
  return `${SCENE_PREFIX}${token}`;
}

/** 从事件 EventKey 解析申请 token（关注事件带 qrscene_ 前缀，已关注用户扫码事件不带） */
export function parseFollowScene(eventKey: string): string | null {
  if (!eventKey) return null;
  const s = eventKey.startsWith('qrscene_') ? eventKey.slice('qrscene_'.length) : eventKey;
  return s.startsWith(SCENE_PREFIX) ? s.slice(SCENE_PREFIX.length) : null;
}

let cachedToken: { value: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) return cachedToken.value;
  const url =
    `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential` +
    `&appid=${encodeURIComponent(config.wechatMpAppId)}&secret=${encodeURIComponent(config.wechatMpSecret)}`;
  const res = await fetch(url);
  const j: any = await res.json().catch(() => ({}));
  if (!j.access_token) throw new Error(`获取公众号 access_token 失败：${j.errmsg ?? `HTTP ${res.status}`}`);
  cachedToken = { value: j.access_token, expiresAt: Date.now() + (Number(j.expires_in) || 7200) * 1000 };
  return cachedToken.value;
}

/** 关注带参二维码图片地址（返回可直接 <img src> 的 URL） */
export async function getFollowQrImageUrl(token: string): Promise<{ mode: 'mock' | 'wechat'; qrUrl: string }> {
  if (config.wechatMpMode === 'mock') {
    return { mode: 'mock', qrUrl: `/api/public/mock-follow-qr.png?token=${encodeURIComponent(token)}` };
  }
  const accessToken = await getAccessToken();
  const res = await fetch(`https://api.weixin.qq.com/cgi-bin/qrcode/create?access_token=${accessToken}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      expire_seconds: 7 * 24 * 3600,
      action_name: 'QR_STR_SCENE',
      action_info: { scene: { scene_str: followScene(token) } },
    }),
  });
  const j: any = await res.json().catch(() => ({}));
  if (!j.ticket) throw new Error(`生成公众号带参二维码失败：${j.errmsg ?? `HTTP ${res.status}`}`);
  return {
    mode: 'wechat',
    qrUrl: `https://mp.weixin.qq.com/cgi-bin/showqrcode?ticket=${encodeURIComponent(j.ticket)}`,
  };
}

/** 微信服务器签名校验（未配置 WECHAT_MP_TOKEN 时跳过，仅开发/演示环境） */
export function verifySignature(signature: string, timestamp: string, nonce: string): boolean {
  if (!config.wechatMpToken) return true;
  const arr = [config.wechatMpToken, timestamp, nonce].sort();
  const sha = crypto.createHash('sha1').update(arr.join('')).digest('hex');
  return sha === signature;
}

/** 从公众号事件 XML 中提取字段（CDATA 安全） */
export function xmlField(xml: string, name: string): string {
  const m = xml.match(new RegExp(`<${name}>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))\\s*</${name}>`));
  return (m?.[1] ?? m?.[2] ?? '').trim();
}
