// 验收：分佣体系（申请制 + 角色 + 物料码 + 锁客期 + 升级）
import fs from 'node:fs';
import http from 'node:http';
import type express from 'express';
import { openDb, type DB } from './db.js';
import { config } from './config.js';
import { buildApp } from './index.js';
import { seedBase } from './seed.js';

const results: { id: string; name: string; pass: boolean; detail: string }[] = [];
let failures = 0;
function check(id: string, name: string, cond: boolean, detail: string) {
  if (!cond) failures++;
  results.push({ id, name, pass: cond, detail: cond ? '✓' : detail });
}

async function main() {
  const dbFile = config.dbFile + '.acceptance';
  for (const s of ['', '-wal', '-shm']) if (fs.existsSync(dbFile + s)) fs.rmSync(dbFile + s);
  const db: DB = openDb(dbFile);
  seedBase(db);
  const app: express.Express = buildApp(db);
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, 'localhost', () => r()));
  const port = (server.address() as any).port;
  const BASE = `http://localhost:${port}`;

  async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(BASE + path, {
      method, headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data: any = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, data };
  }
  const integ = { 'x-api-key': config.integrationApiKey };
  const unwrap = (r: { data: any }) => r.data?.data ?? r.data;
  const adminLogin = unwrap(await api('POST', '/api/admin/auth/login', { username: 'admin', password: 'admin123' }));
  const admin = { authorization: `Bearer ${adminLogin.token}` };

  // 构建链：A(l1) ← B(l2) ← C(buyer)
  await api('POST', '/api/integration/user-registered', { userId: 'u-a', openid: 'oA' }, integ);
  await api('POST', '/api/integration/user-registered', { userId: 'u-c', openid: 'oC' }, integ);

  // A 设为一级
  db.prepare("UPDATE users SET distributor_tier='l1', role_name='l1_gold' WHERE user_id='u-a'").run();
  const uA = unwrap(await api('GET', '/api/admin/users/u-a', undefined, admin));
  check('B01', '用户 A 有邀请码和物料码', !!uA.user.invite_code && !!uA.user.material_code, JSON.stringify(uA.user?.invite_code));

  // B 通过地推员 H5 注册（填写 A 的邀请码）→ 审批通过 → 成为二级（挂 A 名下）
  const aInvite = uA.user.invite_code;
  const sms = unwrap(await api('POST', '/api/public/sms-code', { phone: '13800000002' }));
  const applyB = unwrap(await api('POST', '/api/public/apply-card', {
    name: '李婷', phone: '13800000002', smsCode: sms.mockCode, materialCode: aInvite,
  }));
  const approveB = unwrap(await api('POST', `/api/admin/applications/${applyB.id}/approve`, { note: '邀请码注册' }, admin));
  const bUserId: string = approveB.user_id;
  const uB = unwrap(await api('GET', `/api/admin/users/${bUserId}`, undefined, admin));
  check(
    'B02',
    'B 用邀请码经 H5 注册 + 审批成为二级（挂 A 名下）',
    uB.user.distributor_tier === 'l2' && uB.distributorBinding?.inviter_user_id === 'u-a' && uB.user.role_name === 'l2_default',
    `tier=${uB.user?.distributor_tier} inviter=${uB.distributorBinding?.inviter_user_id} role=${uB.user?.role_name}`
  );

  // B 有物料码，C 扫 B 的物料码 → 建立购买归属
  const bMaterial = uB.user.material_code;
  const cb = unwrap(await api('POST', '/api/integration/bind', { userId: 'u-c', materialCode: bMaterial }, integ));
  check('B03', 'C 扫物料码建立购买归属', cb.created === true, JSON.stringify(cb));
  const uC = unwrap(await api('GET', '/api/admin/users/u-c', undefined, admin));
  check('B03', 'C 的归属人是 B', uC.buyerBinding?.inviter_user_id === bUserId, `owner=${uC.buyerBinding?.inviter_user_id}`);

  // C 购买 → B 拿 L1 (l2_default 5%), A 拿 L2 (l1_gold 5%)
  const order1 = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'B05-1', transactionId: 'TX1', userId: 'u-c', orderType: 'base', paidFen: 1000, paidAt: Date.now() - 20 * 86400000, benefitOpened: true, channelSettled: true }, integ));
  const comms = order1.commissions ?? [];
  const l1 = comms.find((c: any) => c.level === 1);
  const l2 = comms.find((c: any) => c.level === 2);
  check('B04', 'C 购买 → B(L1) 拿 50 分（l2_default 5%）', l1 && l1.amount_fen === 50 && l1.beneficiary_user_id === bUserId, `${l1?.amount_fen}`);
  check('B04', 'A(L2) 拿 50 分（l1_gold L2 5%）', l2 && l2.amount_fen === 50 && l2.beneficiary_user_id === 'u-a', `${l2?.amount_fen}`);

  // 普通用户（无归属）购买 → 无佣金
  await api('POST', '/api/integration/user-registered', { userId: 'u-nobody', openid: 'oN' }, integ);
  const order2 = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'B05-2', userId: 'u-nobody', orderType: 'base', paidFen: 1000 }, integ));
  check('B05', '无归属用户购买 → 无佣金', (order2.commissions ?? []).length === 0, `count=${order2.commissions?.length}`);

  // A 自己扫物料码（一级直接归属）
  const aMaterial = uA.user.material_code;
  const cbA = unwrap(await api('POST', '/api/integration/bind', { userId: 'u-c2', materialCode: aMaterial }, integ));
  await api('POST', '/api/integration/user-registered', { userId: 'u-c2', openid: 'oC2' }, integ);
  const order3 = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'B05-3', userId: 'u-c2', orderType: 'base', paidFen: 1000, paidAt: Date.now() - 20 * 86400000, benefitOpened: true, channelSettled: true }, integ));
  const l1a = (order3.commissions ?? []).find((c: any) => c.level === 1);
  check('B06', 'A 直接归属的购买 → L1 拿 100 分（l1_gold 10%），无 L2', l1a && l1a.amount_fen === 100 && !order3.commissions.some((c: any) => c.level === 2), `${l1a?.amount_fen}`);

  // 角色变更 → 新订单用新角色
  db.prepare("UPDATE users SET role_name='l1_default' WHERE user_id='u-a'").run();
  await api('POST', '/api/integration/user-registered', { userId: 'u-c3', openid: 'oC3' }, integ);
  unwrap(await api('POST', '/api/integration/bind', { userId: 'u-c3', materialCode: bMaterial }, integ));
  const order4 = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'B07-1', userId: 'u-c3', orderType: 'base', paidFen: 1000 }, integ));
  const l2a = (order4.commissions ?? []).find((c: any) => c.level === 2);
  check('B07', '角色变更 → 新订单 A(L2) 拿 30 分（l1_default 3%）', l2a && l2a.amount_fen === 30, `${l2a?.amount_fen}（期望30）`);

  // 管理员解绑 B 的分销关系
  const unbind = unwrap(await api('POST', '/api/admin/bindings/unbind-distributor', { userId: bUserId }, admin));
  check('B08', '管理员解绑 B 的分销关系', unbind.success === true, JSON.stringify(unbind));

  // 锁客期到期（设为1天后过期，用过期时间戳）
  // 已在 bindBuyer 内设置 90 天过期；测试直接操作 DB
  db.prepare("UPDATE bindings SET expires_at = ? WHERE user_id = 'u-c' AND binding_type = 'buyer'").run(Date.now() - 1000);
  const order5 = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'B09-1', userId: 'u-c', orderType: 'base', paidFen: 1000 }, integ));
  check('B09', '锁客期过期 → 无佣金', (order5.commissions ?? []).length === 0, `count=${order5.commissions?.length} reason=${order5.reason}`);

  // B02 确认：B 已解绑后购买无 L2
  const uB2 = unwrap(await api('GET', `/api/admin/users/${bUserId}`, undefined, admin));
  check('B10', 'B 解绑后无分销关系', uB2.distributorBinding === null, JSON.stringify(uB2.distributorBinding));

  // B11: 角色列表
  const roles = unwrap(await api('GET', '/api/admin/roles', undefined, admin));
  check('B11', '角色列表包含 3 种角色', roles.length === 3, `count=${roles.length}`);

  // B12: 管理员创建新角色
  const newRole = unwrap(await api('POST', '/api/admin/roles', { roleName: 'l2_vip', tier: 'l2', level1Bps: 600, level2Bps: 300 }, admin));
  check('B12', '创建新角色', !!newRole && newRole.role_name === 'l2_vip', JSON.stringify(newRole?.role_name));

  // B13: 申请审批（B 升级一级）
  // 通过 integration 没有申请接口，直接通过 guide route 或 db
  db.prepare("INSERT INTO distributor_applications (user_id, type, current_tier, applied_tier, status, created_at) VALUES (?, 'upgrade', 'l2', 'l1', 'pending', ?)").run(bUserId, Date.now());
  const apps = unwrap(await api('GET', '/api/admin/applications?status=pending', undefined, admin));
  check('B13', '有待审申请', apps.length === 1, `count=${apps.length}`);
  const approve = unwrap(await api('POST', `/api/admin/applications/${apps[0].id}/approve`, { note: '通过' }, admin));
  check('B13', '审批通过 → B 升为一级', approve.status === 'approved', JSON.stringify(approve?.status));
  const uB3 = unwrap(await api('GET', `/api/admin/users/${bUserId}`, undefined, admin));
  check('B13', 'B 现在是一级', uB3.user.distributor_tier === 'l1', `tier=${uB3.user?.distributor_tier}`);

  // B14: H5 注册不填兑换码/邀请码 → 审批通过后成为一级分佣用户
  const sms2 = unwrap(await api('POST', '/api/public/sms-code', { phone: '13800000003' }));
  const applyL1 = unwrap(await api('POST', '/api/public/apply-card', {
    name: '直申一级', phone: '13800000003', smsCode: sms2.mockCode, materialCode: '',
  }));
  const pend2 = unwrap(await api('GET', '/api/admin/applications?status=pending', undefined, admin));
  const appL1 = pend2.find((a: any) => a.id === applyL1.id);
  check(
    'B14',
    '无码注册申请 → 识别为一级申请（code_type=none, applied_tier=l1）',
    appL1 && appL1.code_type === 'none' && appL1.applied_tier === 'l1',
    `code_type=${appL1?.code_type} applied_tier=${appL1?.applied_tier}`
  );
  const approveL1 = unwrap(await api('POST', `/api/admin/applications/${applyL1.id}/approve`, { note: '通过' }, admin));
  const uL1 = unwrap(await api('GET', `/api/admin/users/${approveL1.user_id}`, undefined, admin));
  check(
    'B14',
    '审批通过 → 成为一级分佣用户（l1_default，无上级）',
    uL1.user.distributor_tier === 'l1' && uL1.user.role_name === 'l1_default' && !uL1.distributorBinding,
    `tier=${uL1.user?.distributor_tier} role=${uL1.user?.role_name} binding=${JSON.stringify(uL1.distributorBinding)}`
  );

  server.close();
  db.close();
  for (const s of ['', '-wal', '-shm']) if (fs.existsSync(dbFile + s)) fs.rmSync(dbFile + s);

  console.log('\n========== 验收结果 ==========');
  for (const r of results) console.log(`${r.pass ? '✅' : '❌'}  ${r.id.padEnd(3)} ${r.name}  ${r.pass ? '' : '—— ' + r.detail}`);
  console.log(`共 ${results.length} 项，失败 ${failures} 项`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
