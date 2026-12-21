-- 听着游 · 分佣体系（申请制三级身份 + 角色 + 物料码）— 数据库结构
-- 金额单位一律为「分」（整数）；所有状态变更必须新增流水，不修改历史。

-- 后台账号
CREATE TABLE IF NOT EXISTS admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'operator',            -- operator | finance | admin
  created_at INTEGER NOT NULL
);

-- 导游档案（运营物料管理；与分佣资格解耦）
CREATE TABLE IF NOT EXISTS guides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_no TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  scenic_areas TEXT NOT NULL DEFAULT '[]',
  operator_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  cooperation_notes TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS guide_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER NOT NULL UNIQUE REFERENCES guides(id),
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  platform_user_id TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'enabled',
  last_login_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS guide_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  operator TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS guide_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER NOT NULL UNIQUE REFERENCES guides(id),
  code TEXT NOT NULL UNIQUE,
  template_version TEXT NOT NULL DEFAULT 'v1',
  created_at INTEGER NOT NULL,
  disabled_at INTEGER
);

-- ---------- 分佣体系 ----------

-- 用户（注册即有；openid 为分账接收方；分佣身份由 distributor_tier 决定）
CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,                        -- 听着游用户内部编号
  openid TEXT,                                     -- 小程序 openId（分账接收方）
  name TEXT,                                       -- 姓名（分账实名校验，可空）
  invite_code TEXT NOT NULL UNIQUE,                -- 邀请码（仅一级用户用于招募二级）
  material_code TEXT UNIQUE,                       -- 物料码（每个分佣用户一个，购买归因用）
  distributor_tier TEXT,                           -- null(普通) | 'l1'(一级) | 'l2'(二级)
  role_name TEXT,                                  -- 角色（决定 L1/L2 比例；null = 默认角色）
  registered_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_material_code ON users(material_code);
CREATE INDEX IF NOT EXISTS idx_users_tier ON users(distributor_tier);

-- 分佣角色（自定义角色名 → L1/L2 比例）
CREATE TABLE IF NOT EXISTS distributor_roles (
  role_name TEXT PRIMARY KEY,                      -- 角色名（如 'l1_gold'、'l2_default'）
  tier TEXT NOT NULL,                              -- 'l1' | 'l2'（标识该角色属于哪级）
  level1_bps INTEGER NOT NULL,                    -- L1 比例（分佣用户作为直接归属人时的比例）
  level2_bps INTEGER NOT NULL,                    -- L2 比例（分佣用户的下线产生购买时，该用户拿的比例）
  scope TEXT NOT NULL DEFAULT '["base","membership"]',
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 分佣申请（一级申请 / 二级升级申请）
CREATE TABLE IF NOT EXISTS distributor_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,                              -- 'new'(直接申请一级) | 'upgrade'(二级升级)
  current_tier TEXT,                               -- 申请时的身份（null | 'l2'）
  applied_tier TEXT NOT NULL DEFAULT 'l1',
  status TEXT NOT NULL DEFAULT 'pending',           -- pending | approved | rejected
  reason TEXT NOT NULL DEFAULT '',
  order_count INTEGER,                             -- 升级时的累计订单数快照
  reviewed_by TEXT,
  reviewed_at INTEGER,
  review_note TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_user ON distributor_applications(user_id, status);

-- 绑定（两种类型：distributor 分销关系 | buyer 购买归属）
CREATE TABLE IF NOT EXISTS bindings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  inviter_user_id TEXT NOT NULL,
  binding_type TEXT NOT NULL DEFAULT 'buyer',       -- 'distributor'(L2→L1 分销，永久) | 'buyer'(购买归属，锁客期内有效)
  visitor_id TEXT,
  source_type TEXT NOT NULL DEFAULT 'scan',       -- scan | manual
  source_ref TEXT NOT NULL DEFAULT '',
  first_source_at INTEGER NOT NULL,
  bound_at INTEGER NOT NULL,
  expires_at INTEGER,                              -- buyer 类型的过期时间（锁客期）；distributor 类型无过期
  created_at INTEGER NOT NULL
);
-- 同一用户同一类型只能有一条绑定（buyer 过期后可重新绑定）
CREATE UNIQUE INDEX IF NOT EXISTS idx_bindings_user_type ON bindings(user_id, binding_type);
CREATE INDEX IF NOT EXISTS idx_bindings_inviter ON bindings(inviter_user_id, binding_type);

-- 绑定尝试留痕
CREATE TABLE IF NOT EXISTS binding_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  inviter_user_id TEXT NOT NULL,
  binding_type TEXT NOT NULL DEFAULT 'buyer',
  result TEXT NOT NULL,                           -- created | kept_existing | rejected | expired_rebind
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- 扫码事件（记录扫码行为；user_id = 物料码/邀请码的主人）
CREATE TABLE IF NOT EXISTS scan_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,                           -- 码的主人
  visitor_id TEXT NOT NULL,                        -- 扫码者访客 ID
  code TEXT NOT NULL,                              -- 扫的码
  code_type TEXT NOT NULL DEFAULT 'material',      -- 'material' | 'invite'
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scan_user_ts ON scan_events(user_id, ts);
CREATE INDEX IF NOT EXISTS idx_scan_ts ON scan_events(ts);

-- 注册事件
CREATE TABLE IF NOT EXISTS registration_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inviter_user_id TEXT,
  user_id TEXT NOT NULL UNIQUE,
  visitor_id TEXT,
  ts INTEGER NOT NULL
);

-- 全局设置
CREATE TABLE IF NOT EXISTS global_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 订单快照
CREATE TABLE IF NOT EXISTS order_snapshots (
  order_no TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  order_type TEXT NOT NULL,                       -- base | membership | theme
  goods_name TEXT NOT NULL DEFAULT '',
  scenic_name TEXT NOT NULL DEFAULT '',
  paid_fen INTEGER NOT NULL,
  channel TEXT NOT NULL DEFAULT 'wxpay',
  benefit_opened INTEGER NOT NULL DEFAULT 0,
  channel_settled INTEGER NOT NULL DEFAULT 0,
  listening_started INTEGER NOT NULL DEFAULT 0,
  transaction_id TEXT,
  valid_deal INTEGER NOT NULL DEFAULT 1,
  refund_fen INTEGER NOT NULL DEFAULT 0,
  no_commission_reason TEXT NOT NULL DEFAULT '',
  paid_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON order_snapshots(user_id, paid_at);

-- 佣金（一单最多两条：-L1 一级 / -L2 二级；按受益人角色比例计算）
CREATE TABLE IF NOT EXISTS commissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commission_no TEXT NOT NULL UNIQUE,             -- 订单号-L1/-L2（分账幂等键）
  order_no TEXT NOT NULL,
  level INTEGER NOT NULL,                          -- 1 | 2
  beneficiary_user_id TEXT NOT NULL,
  beneficiary_role TEXT,                          -- 受益人的角色名（快照）
  base_fen INTEGER NOT NULL,
  level_bps INTEGER NOT NULL,                      -- 该条适用的比例
  amount_fen INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_settle',  -- pending_settle | sharing | shared | share_failed | frozen | revoked | pending_deduct
  frozen_reason TEXT NOT NULL DEFAULT '',
  prev_status TEXT,
  frozen_fen INTEGER NOT NULL DEFAULT 0,
  deduct_left_fen INTEGER NOT NULL DEFAULT 0,
  expected_settle_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_commissions_user ON commissions(beneficiary_user_id, status);
CREATE INDEX IF NOT EXISTS idx_commissions_order ON commissions(order_no);

-- 佣金流水
CREATE TABLE IF NOT EXISTS commission_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commission_id INTEGER NOT NULL,
  commission_no TEXT NOT NULL,
  beneficiary_user_id TEXT NOT NULL,
  order_no TEXT NOT NULL,
  level INTEGER NOT NULL,
  type TEXT NOT NULL,
  amount_fen INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  ref_type TEXT NOT NULL DEFAULT '',
  ref_id INTEGER,
  operator TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ce_user ON commission_events(beneficiary_user_id, created_at);

-- 用户余额
CREATE TABLE IF NOT EXISTS user_balances (
  user_id TEXT PRIMARY KEY,
  pending_settle_fen INTEGER NOT NULL DEFAULT 0,
  sharing_fen INTEGER NOT NULL DEFAULT 0,
  shared_fen INTEGER NOT NULL DEFAULT 0,
  frozen_fen INTEGER NOT NULL DEFAULT 0,
  pending_deduct_fen INTEGER NOT NULL DEFAULT 0,
  revoked_fen INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- 售后
CREATE TABLE IF NOT EXISTS after_sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL,
  type TEXT NOT NULL,
  refund_fen INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'processing',
  reason TEXT NOT NULL DEFAULT '',
  registered_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE TABLE IF NOT EXISTS feedbacks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER NOT NULL,
  category TEXT NOT NULL,
  content TEXT NOT NULL,
  order_no TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  reply TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operator TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
