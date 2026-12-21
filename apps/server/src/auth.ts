import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { DB } from './db.js';
import { config } from './config.js';

export interface AdminClaims {
  kind: 'admin';
  sub: number; // admin_users.id
  username: string;
  role: 'operator' | 'finance' | 'admin';
}

export interface GuideClaims {
  kind: 'guide';
  sub: number; // workbench_accounts.id
  userId: string; // 关联的分佣用户
  username: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      adminAuth?: AdminClaims;
      guideAuth?: GuideClaims;
    }
  }
}

export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, 10);
}

export function verifyPassword(plain: string, hash: string): boolean {
  return bcrypt.compareSync(plain, hash);
}

export function signAdmin(c: AdminClaims): string {
  return jwt.sign(c, config.jwtSecret, { expiresIn: '12h' });
}

export function signGuide(c: GuideClaims): string {
  return jwt.sign(c, config.jwtSecret, { expiresIn: '30d' });
}

export function authMiddleware(db: DB): express.RequestHandler {
  return (req, _res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return next();
    try {
      const claims = jwt.verify(token, config.jwtSecret) as unknown as AdminClaims | GuideClaims;
      if (claims.kind === 'admin') {
        const row = db
          .prepare('SELECT id FROM admin_users WHERE id = ?')
          .get((claims as AdminClaims).sub);
        if (row) req.adminAuth = claims as AdminClaims;
      } else if (claims.kind === 'guide') {
        const row = db
          .prepare('SELECT id, status FROM workbench_accounts WHERE id = ?')
          .get((claims as GuideClaims).sub);
        if (row && (row as any).status === 'enabled') req.guideAuth = claims as GuideClaims;
      }
    } catch {
      /* 无效令牌按未登录处理 */
    }
    next();
  };
}

export function requireAdmin(...roles: string[]): express.RequestHandler {
  return (req, res, next) => {
    if (!req.adminAuth) return res.status(401).json({ code: 40100, message: '未登录或登录已过期' });
    if (roles.length && !roles.includes(req.adminAuth.role) && req.adminAuth.role !== 'admin') {
      return res.status(403).json({ code: 40300, message: '无权限执行该操作' });
    }
    next();
  };
}

export const requireGuide: express.RequestHandler = (req, res, next) => {
  if (!req.guideAuth) return res.status(401).json({ code: 40100, message: '未登录或登录已过期' });
  next();
};

export function requireApiKey(db: DB): express.RequestHandler {
  return (req, res, next) => {
    const key = req.headers['x-api-key'];
    if (key && key === config.integrationApiKey) return next();
    res.status(401).json({ code: 40100, message: 'invalid api key' });
  };
}

/** 统一响应包裹：成功 {code:0, data}，失败 {code, message}（与听着游小程序端约定一致） */
export function ok(res: express.Response, data?: unknown) {
  res.json({ code: 0, data: data ?? null });
}

export function fail(res: express.Response, status: number, code: number, message: string) {
  res.status(status).json({ code, message });
}
