-- 听着游 · 分佣体系（申请制三级身份 + 角色 + 物料码）— 数据库结构
-- 金额单位一律为「分」（整数）；所有状态变更必须新增流水，不修改历史。
-- 系统只维护「分佣用户」一个主体：工作台账号、合作状态、物料全部挂在用户上。

-- 后台账号
CREATE TABLE IF NOT EXISTS admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'operator',            -- operator | finance | admin
  created_at INTEGER NOT NULL
);

-- ---------- 分佣体系 ----------

-- 用户（注册即有；openid 为分账接收方；分佣身份由 distributor_tier 决定）
CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,                        -- 听着游用户内部编号
  openid TEXT,                                     -- 小程序 openId（分账接收方）
  name TEXT,                                       -- 姓名（分账实名校验，可空）
  phone TEXT,                                      -- 联系手机号
  invite_code TEXT NOT NULL UNIQUE,                -- 邀请码（仅一级用户用于招募二级）
  material_code TEXT UNIQUE,                       -- 物料码（每个分佣用户一个，购买归因用）
  distributor_tier TEXT,                           -- null(普通) | 'l1'(一级) | 'l2'(二级)
  role_name TEXT,                                  -- 角色（决定 L1/L2 比例；null = 默认角色）
  cooperation_status TEXT NOT NULL DEFAULT 'active', -- active | paused | terminated（暂停/终止后新订单不计佣）
  registered_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_material_code ON users(material_code);
CREATE INDEX IF NOT EXISTS idx_users_tier ON users(distributor_tier);

-- 工作台账号（H5 登录；直接挂用户，一个用户一个账号）
CREATE TABLE IF NOT EXISTS workbench_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(user_id),
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'enabled',          -- enabled | disabled（停用后无法登录）
  last_login_at INTEGER,
  created_at INTEGER NOT NULL
);

-- 用户合作状态历史（开通/暂停/恢复/终止留痕）
CREATE TABLE IF NOT EXISTS user_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  operator TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- 分佣规则（费率实体：标题 + L1/L2 比例 + 计佣范围；可被多个角色绑定复用）
CREATE TABLE IF NOT EXISTS commission_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL UNIQUE,                       -- 规则标题（如「金牌比例」「双11促销」）
  level1_bps INTEGER NOT NULL,                     -- L1 比例（分佣用户作为直接归属人时的比例）
  level2_bps INTEGER NOT NULL,                     -- L2 比例（分佣用户的下线产生购买时，该用户拿的比例）
  scope TEXT NOT NULL DEFAULT '["base","membership"]',
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 分佣角色（身份实体：绑定一条规则；分配给用户）
CREATE TABLE IF NOT EXISTS distributor_roles (
  role_name TEXT PRIMARY KEY,                      -- 角色名（如 'l1_gold'、'l2_default'）
  description TEXT NOT NULL DEFAULT '',
  rule_id INTEGER REFERENCES commission_rules(id), -- 绑定的计佣规则（null = 未绑定，不计佣）
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 分佣申请（一级申请 / 二级升级申请 / 司机领卡申请）
CREATE TABLE IF NOT EXISTS distributor_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,                           -- 已有用户；司机领卡申请提交时为空串，审批通过后回填新用户
  type TEXT NOT NULL,                              -- 'new'(直接申请一级) | 'upgrade'(二级升级) | 'driver'(司机领卡)
  current_tier TEXT,                               -- 申请时的身份（null | 'l2'）
  applied_tier TEXT NOT NULL DEFAULT 'l1',
  status TEXT NOT NULL DEFAULT 'pending',           -- pending | approved | rejected
  reason TEXT NOT NULL DEFAULT '',
  order_count INTEGER,                             -- 升级时的累计订单数快照
  applicant_name TEXT,                             -- 司机领卡：司机姓名
  applicant_phone TEXT,                            -- 司机领卡：司机手机号
  material_code TEXT,                              -- 司机领卡：预生成物料卡的码 / 邀请码注册：一级分佣者的邀请码
  code_type TEXT NOT NULL DEFAULT 'material',      -- material=兑换码（预印物料卡） | invite=邀请码（一级招募二级）
  promoter TEXT,                                   -- 司机领卡：地推员标识（H5 链接 ?p= 传入）
  follow_token TEXT,                               -- 司机领卡：关注服务号带参二维码的 token
  openid TEXT,                                     -- 司机领卡：关注服务号后获取的 openId（已关注则直接写入）
  reviewed_by TEXT,
  reviewed_at INTEGER,
  review_note TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_user ON distributor_applications(user_id, status);

-- 预生成物料卡批次（一次印刷一批；空数据的标题/数量/备注）
CREATE TABLE IF NOT EXISTS material_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  count INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- 预生成物料卡（无主码池）：审批通过关联司机后，码写入 users.material_code，乘客扫码走现有归属链路
CREATE TABLE IF NOT EXISTS material_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,                       -- 8 位物料码（与 users.material_code 同命名空间，联合查重）
  batch_id INTEGER NOT NULL REFERENCES material_batches(id),
  status TEXT NOT NULL DEFAULT 'unclaimed',        -- unclaimed 未关联 | claimed 已关联 | disabled 已作废
  owner_user_id TEXT,                              -- 关联后的司机用户
  created_at INTEGER NOT NULL,
  claimed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_cards_batch ON material_cards(batch_id);
CREATE INDEX IF NOT EXISTS idx_cards_owner ON material_cards(owner_user_id);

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
  user_id TEXT,                                    -- 提交者（分佣用户）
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
