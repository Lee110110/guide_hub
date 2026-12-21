// 全局设置域：独立于规则版本的键值配置（锁客期等业务政策）
import type { DB } from '../db.js';
import { nowTs } from '../config.js';

const DEFAULTS: Record<string, string> = {
  upgrade_order_threshold: '500', // 二级升一级的订单数阈值
  lock_in_days: '90', // 计佣锁客期（天）：绑定后 N 天内的订单参与分佣；空 = 永久
};

export function getSetting(db: DB, key: string): string {
  const row = db.prepare('SELECT value FROM global_settings WHERE key = ?').get(key) as any;
  return row?.value ?? DEFAULTS[key] ?? '';
}

export function setSetting(db: DB, key: string, value: string): void {
  db.prepare(
    `INSERT INTO global_settings (key, value, updated_at) VALUES (?,?,?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value, nowTs());
}

export function getAllSettings(db: DB): Record<string, string> {
  const rows = db.prepare('SELECT * FROM global_settings').all() as any[];
  const out = { ...DEFAULTS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}

/** 锁客期天数（null = 永久计佣） */
export function getLockInDays(db: DB): number | null {
  const v = getSetting(db, 'lock_in_days');
  if (!v || v === 'permanent') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}


/** 二级升一级的订单数阈值 */
export function getUpgradeOrderThreshold(db: DB): number {
  const v = getSetting(db, 'upgrade_order_threshold');
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 500;
}
