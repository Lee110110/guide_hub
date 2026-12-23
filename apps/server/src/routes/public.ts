// 公开接口（免登录）：地推员 H5 提交司机领卡申请
import express from 'express';
import type { DB } from '../db.js';
import { ok, fail } from '../auth.js';
import { createDriverApplication } from '../domain/distributors.js';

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

  r.post('/apply-card', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!allow(ip)) return fail(res, 429, 42901, '提交过于频繁，请稍后再试');
    const { name, phone, materialCode, promoter } = req.body ?? {};
    try {
      const app = createDriverApplication(db, { name, phone, materialCode, promoter });
      ok(res, { id: app.id, status: app.status });
    } catch (e: any) {
      fail(res, 400, 40002, e.message);
    }
  });

  return r;
}