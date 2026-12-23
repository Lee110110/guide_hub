import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, type DB } from './db.js';
import { config } from './config.js';
import { authMiddleware } from './auth.js';
import { adminRouter } from './routes/admin.js';
import { guideRouter } from './routes/guide.js';
import { integrationRouter } from './routes/integration.js';
import { publicRouter } from './routes/public.js';
import { runSettlementScan } from './domain/commissions.js';

export function buildApp(db: DB): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(authMiddleware(db));

  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  app.use('/api/integration', integrationRouter(db));
  app.use('/api/admin', adminRouter(db));
  app.use('/api/guide', guideRouter(db));
  app.use('/api/public', publicRouter(db));

  // 生产构建后可由本服务直接托管前端静态资源（/admin、/guide 为 SPA 回退）
  const adminDist = path.resolve(import.meta.dirname, '../../admin/dist');
  const guideDist = path.resolve(import.meta.dirname, '../../guide/dist');
  if (fs.existsSync(adminDist)) {
    app.use('/admin', express.static(adminDist));
    app.get(/^\/admin($|\/.*)/, (_req, res) => res.sendFile(path.join(adminDist, 'index.html')));
  }
  if (fs.existsSync(guideDist)) {
    app.use('/guide', express.static(guideDist));
    app.get(/^\/guide($|\/.*)/, (_req, res) => res.sendFile(path.join(guideDist, 'index.html')));
  }

  return app;
}

const isMain = process.argv[1] && import.meta.url === new URL(`file:///${process.argv[1].replace(/\\/g, '/')}`).href;

if (isMain) {
  const db = openDb();
  const app = buildApp(db);
  app.listen(config.port, () => {
    console.log(`[guide-hub] listening on http://localhost:${config.port}`);
    console.log(`[guide-hub] db: ${config.dbFile}`);
  });
  // 周期性结算扫描：等待期满且条件满足的待结算佣金自动转入可提现
  const timer = setInterval(() => {
    try {
      const n = runSettlementScan(db);
      if (n > 0) console.log(`[settlement] auto settled ${n}`);
    } catch (e) {
      console.error('[settlement] error', e);
    }
  }, 10 * 60 * 1000);
  timer.unref?.();
}
