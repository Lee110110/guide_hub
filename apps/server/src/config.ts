import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '../..');

export const config = {
  port: Number(process.env.PORT || 7100),
  get jwtSecret(): string {
    if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
    // 未配置时生成一次并持久化，避免每次重启令牌失效
    const dataDir = path.join(ROOT, 'data');
    const keyFile = path.join(dataDir, 'secret.key');
    if (fs.existsSync(keyFile)) return fs.readFileSync(keyFile, 'utf8').trim();
    fs.mkdirSync(dataDir, { recursive: true });
    const key = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, key);
    return key;
  },
  get integrationApiKey(): string {
    return process.env.INTEGRATION_API_KEY || 'dev-integration-key';
  },
  get cardLinkPrefix(): string {
    return process.env.CARD_LINK_PREFIX || 'https://listen.tingzheyou.example/scan';
  },
  /** 分账适配器模式：mock（演示）/ wechat（微信支付分账，开通后实现 profitSharingAdapter TODO） */
  get profitSharingMode(): 'mock' | 'wechat' {
    return process.env.PROFIT_SHARING_MODE === 'wechat' ? 'wechat' : 'mock';
  },
  /** 收款微信授权模式：mock（演示）/ wechat（公众号网页授权，需已认证服务号） */
  get wechatAuthMode(): 'mock' | 'wechat' {
    return process.env.WECHAT_AUTH_MODE === 'wechat' ? 'wechat' : 'mock';
  },
  /** 服务号（公众号）模式：mock（本地模拟关注）/ wechat（带参二维码 + 事件回调 webhook） */
  get wechatMpMode(): 'mock' | 'wechat' {
    return process.env.WECHAT_MP_MODE === 'wechat' ? 'wechat' : 'mock';
  },
  get wechatMpAppId(): string {
    return process.env.WECHAT_MP_APPID || '';
  },
  get wechatMpSecret(): string {
    return process.env.WECHAT_MP_SECRET || '';
  },
  /** 公众号服务器配置的 Token（配置后启用签名校验） */
  get wechatMpToken(): string {
    return process.env.WECHAT_MP_TOKEN || '';
  },
  /** 对外可访问的服务端地址（mock 模式关注二维码指向此地址；手机演示需设为局域网 IP） */
  get publicBaseUrl(): string {
    return (process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 7100}`).replace(/\/$/, '');
  },
  get dbFile(): string {
    return process.env.GUIDE_HUB_DB || path.join(ROOT, 'data', 'guide-hub.db');
  },
};

export const money = {
  /** 四舍五入到分（half-up），统一口径：佣金 = round(实付分 × 比例 / 10000) */
  commission(baseFen: number, rateBps: number): number {
    return Math.round((baseFen * rateBps) / 10000);
  },
  fen2yuan(fen: number): string {
    return (fen / 100).toFixed(2);
  },
};

/** 东八区（Asia/Shanghai）日期键：所有「今日 / 近7日」按北京时间切天 */
export function dayKey(ts: number): string {
  return new Date(ts + 8 * 3600_000).toISOString().slice(0, 10);
}

export function dayStartTs(dayKeyStr: string): number {
  return Date.parse(dayKeyStr + 'T00:00:00Z') - 8 * 3600_000;
}

/** 近 N 日区间（含今日），返回 [startTs, endTsExclusive) */
export function lastNDaysRange(now: Date, n: number): { from: number; to: number } {
  const todayKey = dayKey(now.getTime());
  const from = dayStartTs(todayKey) - (n - 1) * 86_400_000;
  return { from, to: from + n * 86_400_000 };
}

export function randCode(len = 6): string {
  const alphabet = '23456789abcdefghjkmnpqrstuvwxyz'; // 去掉易混淆字符
  let s = '';
  for (let i = 0; i < len; i++) s += alphabet[crypto.randomInt(alphabet.length)];
  return s;
}

export function genNo(prefix: string): string {
  return `${prefix}${Date.now()}${crypto.randomInt(1000, 9999)}`;
}

export function nowTs(): number {
  return Date.now();
}
