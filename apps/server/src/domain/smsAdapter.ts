// 短信验证码适配器：mock（演示，验证码直接返回给前端便于联调）/ provider（短信服务商，接入时实现 TODO）
// 单进程部署，验证码存内存即可（10 分钟有效、60 秒发送冷却、验证后即失效）
import crypto from 'node:crypto';

export type SmsMode = 'mock' | 'provider';

export function smsMode(): SmsMode {
  return process.env.SMS_MODE === 'provider' ? 'provider' : 'mock';
}

const store = new Map<string, { code: string; expiresAt: number; sentAt: number }>();

export function sendSmsCode(phone: string): { sent: true; mode: SmsMode; mockCode?: string } {
  const now = Date.now();
  const existing = store.get(phone);
  if (existing && now - existing.sentAt < 60_000) {
    const wait = Math.ceil((60_000 - (now - existing.sentAt)) / 1000);
    throw new Error(`发送过于频繁，请 ${wait} 秒后再试`);
  }
  const code = String(crypto.randomInt(100000, 999999));
  store.set(phone, { code, expiresAt: now + 10 * 60_000, sentAt: now });
  if (smsMode() === 'provider') {
    // TODO(接入短信服务商时实现)：如阿里云短信/腾讯云短信，签名+模板号+手机号+code
    throw new Error('短信服务商模式未实现（SMS_MODE=provider 需先实现 smsAdapter 发送）');
  }
  const out: { sent: true; mode: SmsMode; mockCode?: string } = { sent: true, mode: 'mock' };
  if (smsMode() === 'mock') out.mockCode = code; // 演示模式返回验证码，前端自动填入
  return out;
}

export function verifySmsCode(phone: string, code: string): boolean {
  const rec = store.get(phone);
  if (!rec || Date.now() > rec.expiresAt) return false;
  return rec.code === String(code).trim();
}

/** 验证通过后清除（一次性使用） */
export function clearSmsCode(phone: string): void {
  store.delete(phone);
}
