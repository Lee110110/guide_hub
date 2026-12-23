// 预生成物料卡域：批次（标题/数量）+ 卡池（无主码）+ 卡片 SVG（二维码+物料码字符串）+ zip 导出
import JSZip from 'jszip';
import QRCode from 'qrcode';
import type { DB } from '../db.js';
import { config, nowTs, randCode } from '../config.js';

export interface MaterialCardRow {
  id: number;
  code: string;
  batch_id: number;
  status: 'unclaimed' | 'claimed' | 'disabled';
  owner_user_id: string | null;
  created_at: number;
  claimed_at: number | null;
}

/** 生成与 users.material_code、material_cards.code 都不冲突的唯一码 */
function uniqueCardCode(db: DB): string {
  for (;;) {
    const code = randCode(8);
    if (db.prepare('SELECT 1 FROM users WHERE material_code = ?').get(code)) continue;
    if (db.prepare('SELECT 1 FROM material_cards WHERE code = ?').get(code)) continue;
    return code;
  }
}

// ---------- 批次 ----------

export function createBatch(
  db: DB,
  input: { title: string; count: number; note?: string; createdBy?: string }
): { batch: any; codes: string[] } {
  const title = String(input.title ?? '').trim();
  if (!title) throw new Error('批次标题不能为空');
  const count = Number(input.count);
  if (!Number.isInteger(count) || count < 1 || count > 1000) throw new Error('数量须为 1-1000 的整数');
  const now = nowTs();
  const codes: string[] = [];
  const run = db.transaction(() => {
    const info = db
      .prepare('INSERT INTO material_batches (title, count, note, created_by, created_at) VALUES (?,?,?,?,?)')
      .run(title, count, String(input.note ?? ''), input.createdBy ?? '', now);
    const batchId = Number(info.lastInsertRowid);
    const ins = db.prepare('INSERT INTO material_cards (code, batch_id, status, created_at) VALUES (?,?, \'unclaimed\', ?)');
    for (let i = 0; i < count; i++) {
      const code = uniqueCardCode(db);
      ins.run(code, batchId, now);
      codes.push(code);
    }
    return batchId;
  });
  const batchId = run();
  return { batch: db.prepare('SELECT * FROM material_batches WHERE id = ?').get(batchId), codes };
}

export function listBatches(db: DB): any[] {
  return db
    .prepare(
      `SELECT b.*,
              SUM(CASE WHEN c.status = 'unclaimed' THEN 1 ELSE 0 END) AS unclaimed_count,
              SUM(CASE WHEN c.status = 'claimed' THEN 1 ELSE 0 END) AS claimed_count,
              SUM(CASE WHEN c.status = 'disabled' THEN 1 ELSE 0 END) AS disabled_count
       FROM material_batches b LEFT JOIN material_cards c ON c.batch_id = b.id
       GROUP BY b.id ORDER BY b.id DESC`
    )
    .all() as any[];
}

// ---------- 卡列表 ----------

export function listCards(db: DB, opts: { batchId?: number; status?: string } = {}): any[] {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (opts.batchId) { cond.push('c.batch_id = ?'); params.push(opts.batchId); }
  if (opts.status) { cond.push('c.status = ?'); params.push(opts.status); }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT c.*, b.title AS batch_title, u.name AS owner_name, u.phone AS owner_phone
       FROM material_cards c
       LEFT JOIN material_batches b ON b.id = c.batch_id
       LEFT JOIN users u ON u.user_id = c.owner_user_id
       ${where} ORDER BY c.id DESC LIMIT 1000`
    )
    .all(...params) as any[];
}

export function getCardById(db: DB, id: number): MaterialCardRow | undefined {
  return db.prepare('SELECT * FROM material_cards WHERE id = ?').get(id) as MaterialCardRow | undefined;
}

export function getCardByCode(db: DB, code: string): MaterialCardRow | undefined {
  return db.prepare('SELECT * FROM material_cards WHERE code = ?').get(code) as MaterialCardRow | undefined;
}

/** 作废（仅未关联的卡可作废；已关联的卡请走用户维度处理） */
export function voidCard(db: DB, id: number, operator: string): MaterialCardRow {
  const card = getCardById(db, id);
  if (!card) throw new Error('物料卡不存在');
  if (card.status === 'claimed') throw new Error('该物料卡已关联用户，不可作废');
  if (card.status === 'disabled') throw new Error('该物料卡已作废');
  db.prepare("UPDATE material_cards SET status = 'disabled' WHERE id = ?").run(id);
  return getCardById(db, id)!;
}

// ---------- 卡片 SVG（二维码 + 物料码字符串） ----------

export function cardQrUrl(code: string): string {
  return `${config.cardLinkPrefix}?m=${code}`;
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 通用印刷卡（无司机姓名）：上方二维码（?m=码）+ 下方物料码字符串 */
export async function renderCardSvg(code: string): Promise<string> {
  const qrSvg = await QRCode.toString(cardQrUrl(code), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  const vb = (qrSvg.match(/viewBox="([^"]+)"/) || [])[1] ?? '0 0 37 37';
  const inner = qrSvg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const W = 840;
  const H = 1060;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect x="0" y="0" width="${W}" height="${H}" rx="28" fill="#ffffff"/>
  <rect x="0" y="0" width="${W}" height="120" rx="28" fill="#fff6ed"/>
  <rect x="0" y="70" width="${W}" height="50" fill="#fff6ed"/>
  <text x="${W / 2}" y="76" text-anchor="middle" font-size="34" font-weight="bold" fill="#b06a1d" font-family="'PingFang SC','Microsoft YaHei',sans-serif">听着游 · 扫码听讲解</text>
  <svg x="45" y="130" width="750" height="750" viewBox="${vb}" shape-rendering="crispEdges">${inner}</svg>
  <text x="${W / 2}" y="950" text-anchor="middle" font-size="60" font-weight="bold" letter-spacing="6" fill="#333333" font-family="'Courier New',monospace">${escapeXml(code)}</text>
  <text x="${W / 2}" y="1005" text-anchor="middle" font-size="26" fill="#999999" font-family="'PingFang SC','Microsoft YaHei',sans-serif">扫码或在小程序输入此物料码</text>
</svg>`;
}

/** 批次 zip：每张卡一个 SVG 文件 + manifest.csv 清单 */
export async function batchCardsZip(db: DB, batchId: number): Promise<{ buffer: Buffer; filename: string }> {
  const batch = db.prepare('SELECT * FROM material_batches WHERE id = ?').get(batchId) as any;
  if (!batch) throw new Error('批次不存在');
  const cards = db
    .prepare('SELECT * FROM material_cards WHERE batch_id = ? ORDER BY id')
    .all(batchId) as MaterialCardRow[];
  const zip = new JSZip();
  const manifest: string[] = ['\ufeffcode,status,owner_user_id,created_at'];
  for (const c of cards) {
    zip.file(`${c.code}.svg`, await renderCardSvg(c.code));
    manifest.push([c.code, c.status, c.owner_user_id ?? '', c.created_at].join(','));
  }
  zip.file('manifest.csv', manifest.join('\n'));
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  const safeTitle = batch.title.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
  return { buffer, filename: `物料卡-${safeTitle}-${batchId}.zip` };
}

/** 批量导出 zip（按状态/批次筛选，均不传 = 全部）：每张卡一个 SVG + manifest.csv */
export async function exportCardsZip(db: DB, opts: { status?: string; batchId?: number } = {}): Promise<{ buffer: Buffer; filename: string }> {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (opts.status) { cond.push('status = ?'); params.push(opts.status); }
  if (opts.batchId) { cond.push('batch_id = ?'); params.push(opts.batchId); }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  const cards = db.prepare(`SELECT * FROM material_cards ${where} ORDER BY id`).all(...params) as MaterialCardRow[];
  if (!cards.length) throw new Error('没有可导出的物料卡');
  const zip = new JSZip();
  const manifest: string[] = ['\ufeffcode,status,owner_user_id,batch_id,created_at'];
  for (const c of cards) {
    zip.file(`${c.code}.svg`, await renderCardSvg(c.code));
    manifest.push([c.code, c.status, c.owner_user_id ?? '', c.batch_id, c.created_at].join(','));
  }
  zip.file('manifest.csv', manifest.join('\n'));
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  const labelMap: Record<string, string> = { unclaimed: '未关联', claimed: '已关联', disabled: '已作废' };
  let label = opts.status ? labelMap[opts.status] ?? opts.status : '全部';
  if (opts.batchId) {
    const batch = db.prepare('SELECT title FROM material_batches WHERE id = ?').get(opts.batchId) as any;
    if (batch?.title) label = `${batch.title.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 30)}-${label}`;
  }
  return { buffer, filename: `物料卡-${label}-${cards.length}张.zip` };
}
