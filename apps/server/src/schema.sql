-- 听着游 · 全员二级分销 — 数据库结构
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

-- 导游档案（运营物料与重点推广者管理；与分成资格解耦——分成只认用户邀请链）
CREATE TABLE IF NOT EXISTS guides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_no TEXT NOT NULL UNIQUE,                    -- 导游编号，如 G0001
  display_name TEXT NOT NULL,                       -- 展示名
  phone TEXT NOT NULL DEFAULT '',                   -- 联系信息
  scenic_areas TEXT NOT NULL DEFAULT '[]',          -- 带团景区 JSON
  operator_name TEXT NOT NULL DEFAULT '',            -- 负责运营
  status TEXT NOT NULL DEFAULT 'active',            -- active | paused | terminated
  allow_withdrawal INTEGER NOT NULL DEFAULT 1,      -- 保留字段（分账模式下无提现）
  cooperation_notes TEXT NOT NULL DEFAULT '[]',     -- 合作及规则记录 JSON
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS guide_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER NOT NULL UNIQUE REFERENCES guides(id),
  username TEXT NOT NULL UNIQUE,                   -- 登录名（默认手机号）
  password_hash TEXT NOT NULL,
  platform_user_id TEXT,                            -- 关联的用户内部编号（工作台数据源；导游也是分销用户）
  must_change_password INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'enabled',           -- enabled | disabled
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
  code TEXT NOT NULL UNIQUE,                       -- 手卡码（= 该导游关联用户的邀请码，一码一名义用户）
  template_version TEXT NOT NULL DEFAULT 'v1',
  created_at INTEGER NOT NULL,
  disabled_at INTEGER
);

-- ---------- 全员分销主体 ----------

-- 用户（人人自动参与：注册即有邀请码；openid 为分账接收方）
CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,                        -- 听着游用户内部编号
  openid TEXT,                                     -- 小程序 openId（分账接收方）
  name TEXT,                                       -- 姓名（分账实名校验，可空）
  invite_code TEXT NOT NULL UNIQUE,                -- 邀请码（注册自动生成）
  registered_at INTEGER,                           -- 注册时间
  created_at INTEGER NOT NULL
);

-- 扫码事件（user_id = 被扫的邀请人；同一访客同日多条保留，统计时去重）
CREATE TABLE IF NOT EXISTS scan_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  code TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scan_user_visitor_ts ON scan_events(user_id, visitor_id, ts);
CREATE INDEX IF NOT EXISTS idx_scan_ts ON scan_events(ts);

-- 邀请绑定（一个用户一条：user → 邀请人；首次归属，不可覆盖、不可自绑、不可删除）
CREATE TABLE IF NOT EXISTS bindings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL UNIQUE,                    -- 被邀请人（购买者）
  inviter_user_id TEXT NOT NULL,                   -- 一级邀请人
  visitor_id TEXT,
  source_type TEXT NOT NULL DEFAULT 'scan',       -- scan | manual
  source_ref TEXT NOT NULL DEFAULT '',
  first_source_at INTEGER NOT NULL,
  bound_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- 绑定尝试留痕（重复扫码、自绑尝试、改绑尝试均记录）
CREATE TABLE IF NOT EXISTS binding_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  inviter_user_id TEXT NOT NULL,
  result TEXT NOT NULL,                           -- created | kept_existing | rejected
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- 注册事件（听着游上报；带 openid 建立用户身份；按邀请人归属统计）
CREATE TABLE IF NOT EXISTS registration_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inviter_user_id TEXT,                           -- 归属邀请人（可空 = 无归属）
  user_id TEXT NOT NULL UNIQUE,
  visitor_id TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reg_inviter_ts ON registration_events(inviter_user_id, ts);

-- 收益规则（版本化：比例/范围/等待期；锁客期已独立到 global_settings）
CREATE TABLE IF NOT EXISTS rule_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  audience TEXT NOT NULL DEFAULT 'default',       -- 适用人群：default 全体用户 | guide 导游（关联导游档案的用户）
  level1_bps INTEGER NOT NULL,                    -- 一级（直接邀请人）比例，700 = 7%
  level2_bps INTEGER NOT NULL,                    -- 二级（邀请人的邀请人）比例，300 = 3%；邀请人无上级时并入一级拿满
  waiting_days INTEGER NOT NULL DEFAULT 7,        -- 结算等待期（天）
  attribute_days INTEGER,                        -- 【已废弃】锁客期迁移到 global_settings.lock_in_days；此列仅兼容旧数据
  status TEXT NOT NULL DEFAULT 'active',          -- active 生效 | inactive 停用（新建时可选；停用后不参与规则解析）
  scope TEXT NOT NULL DEFAULT '["base","membership"]',
  channels TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT '',
  effective_from INTEGER NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- 全局设置（独立于规则版本的键值配置：锁客期等业务政策）
CREATE TABLE IF NOT EXISTS global_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 订单快照（听着游上报支付事件后落库；不归属本系统的订单也留档便于归属查询）
CREATE TABLE IF NOT EXISTS order_snapshots (
  order_no TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  order_type TEXT NOT NULL,                       -- base | membership | theme
  goods_name TEXT NOT NULL DEFAULT '',
  scenic_name TEXT NOT NULL DEFAULT '',
  paid_fen INTEGER NOT NULL,                      -- 实付（分，已扣优惠）
  channel TEXT NOT NULL DEFAULT 'wxpay',
  benefit_opened INTEGER NOT NULL DEFAULT 0,
  channel_settled INTEGER NOT NULL DEFAULT 0,
  listening_started INTEGER NOT NULL DEFAULT 0,
  transaction_id TEXT,                             -- 微信支付订单号（分账指令必填）
  valid_deal INTEGER NOT NULL DEFAULT 1,
  refund_fen INTEGER NOT NULL DEFAULT 0,
  no_commission_reason TEXT NOT NULL DEFAULT '',
  paid_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON order_snapshots(user_id, paid_at);

-- 佣金（一单最多两条：-L1 一级 / -L2 二级；顶端拿满时只有 -L1 且金额为合并比例）
CREATE TABLE IF NOT EXISTS commissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commission_no TEXT NOT NULL UNIQUE,             -- 佣金单号 = 订单号-L1/-L2（分账指令幂等键）
  order_no TEXT NOT NULL,
  level INTEGER NOT NULL,                          -- 1 | 2
  beneficiary_user_id TEXT NOT NULL,               -- 受益用户（一级=邀请人；二级=邀请人的邀请人）
  base_fen INTEGER NOT NULL,
  level_bps INTEGER NOT NULL,                      -- 该条适用的比例（顶端拿满为 level1+level2）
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

-- 佣金流水（一切变动只增不改）
CREATE TABLE IF NOT EXISTS commission_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commission_id INTEGER NOT NULL,
  commission_no TEXT NOT NULL,
  beneficiary_user_id TEXT NOT NULL,
  order_no TEXT NOT NULL,
  level INTEGER NOT NULL,
  type TEXT NOT NULL,                             -- created | share_requested | share_succeeded | share_failed | share_retry | frozen | unfrozen | revoked | return_requested | return_succeeded | return_failed | deducted
  amount_fen INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  ref_type TEXT NOT NULL DEFAULT '',
  ref_id INTEGER,
  operator TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ce_user ON commission_events(beneficiary_user_id, created_at);

-- 用户余额（受益人维度；与流水同一事务更新）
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

-- 售后（登记即冻结涉单全部佣金——一单最多两条各自冻结）
CREATE TABLE IF NOT EXISTS after_sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL,
  type TEXT NOT NULL,                              -- full | partial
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
  guide_id INTEGER NOT NULL,                       -- 提交者（工作台用户=导游）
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
