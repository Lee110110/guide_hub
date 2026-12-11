-- 听着游 · 导游合作管理与分成 — 数据库结构
-- 金额单位一律为「分」（整数）；所有状态变更必须新增流水，不修改历史。

CREATE TABLE IF NOT EXISTS admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'operator',            -- operator | finance | admin
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS guides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_no TEXT NOT NULL UNIQUE,                    -- 导游编号，如 G0001
  display_name TEXT NOT NULL,                       -- 展示名
  phone TEXT NOT NULL DEFAULT '',                   -- 联系信息
  scenic_areas TEXT NOT NULL DEFAULT '[]',          -- 带团景区 JSON
  operator_name TEXT NOT NULL DEFAULT '',            -- 负责运营
  status TEXT NOT NULL DEFAULT 'active',            -- active | paused | terminated
  allow_withdrawal INTEGER NOT NULL DEFAULT 1,      -- 终止后是否保留提现权限
  cooperation_notes TEXT NOT NULL DEFAULT '[]',     -- 合作及规则记录 JSON
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS guide_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER NOT NULL UNIQUE REFERENCES guides(id),
  username TEXT NOT NULL UNIQUE,                   -- 登录名（默认手机号）
  password_hash TEXT NOT NULL,
  platform_user_id TEXT,                            -- 绑定的听着游用户内部编号（识别导游本人自购）
  wx_openid TEXT,                                   -- 收款微信 openId（提现打款至微信零钱的收款人）
  wx_name TEXT,                                     -- 收款实名（打款实名校验用）
  wx_bound_at INTEGER,                              -- 收款微信绑定时间（变更需走客服解绑）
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
  code TEXT NOT NULL UNIQUE,                       -- 专属码，如 gk3f9q
  template_version TEXT NOT NULL DEFAULT 'v1',
  created_at INTEGER NOT NULL,
  disabled_at INTEGER
);

-- 扫码事件（听着游后端上报；同一访客同一天多条也保留原始记录，统计时去重）
CREATE TABLE IF NOT EXISTS scan_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scan_guide_visitor_ts ON scan_events(guide_id, visitor_id, ts);
CREATE INDEX IF NOT EXISTS idx_scan_ts ON scan_events(ts);

-- 归属绑定（一个游客只有一条，首次归属，不可覆盖、不可删除）
CREATE TABLE IF NOT EXISTS bindings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL UNIQUE,                    -- 听着游用户内部编号
  guide_id INTEGER NOT NULL,
  guide_no TEXT NOT NULL,
  visitor_id TEXT,                                 -- 绑定来源访客 ID（可反查注册前扫码记录）
  source_type TEXT NOT NULL DEFAULT 'scan',       -- scan | manual
  source_ref TEXT NOT NULL DEFAULT '',             -- 依据（首次扫码的导游码与时间等）
  first_source_at INTEGER NOT NULL,                -- 首次有效来源时间
  bound_at INTEGER NOT NULL,                      -- 正式绑定时间
  created_at INTEGER NOT NULL
);

-- 绑定尝试留痕（重复扫码、后期改绑尝试均记录，便于归属查询与争议处理）
CREATE TABLE IF NOT EXISTS binding_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  guide_id INTEGER NOT NULL,
  result TEXT NOT NULL,                           -- created | kept_existing
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- 注册事件（听着游后端上报；按现有绑定/访客首次扫码归属到导游，与扫码、绑定分开统计）
CREATE TABLE IF NOT EXISTS registration_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER NOT NULL,
  user_id TEXT NOT NULL UNIQUE,                 -- 一人只记一次注册
  visitor_id TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reg_guide_ts ON registration_events(guide_id, ts);

CREATE TABLE IF NOT EXISTS rule_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER,                           -- NULL = 全局默认规则；指定导游 = 专属规则（优先于全局）
  rate_bps INTEGER NOT NULL,                      -- 3000 = 30%
  waiting_days INTEGER NOT NULL DEFAULT 7,        -- 结算等待期（天）
  attribute_days INTEGER,                        -- 计佣锁客期（天）：游客绑定后 N 天内的订单计佣，期外不计佣；NULL = 永久
  scope TEXT NOT NULL DEFAULT '["base","membership"]', -- 计佣商品范围 JSON
  channels TEXT NOT NULL DEFAULT '[]',             -- 适用渠道 JSON（空数组=全部）
  note TEXT NOT NULL DEFAULT '',
  effective_from INTEGER NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- 订单快照（听着游后端上报支付事件后落库；不归属本系统的订单也留档便于归属查询）
CREATE TABLE IF NOT EXISTS order_snapshots (
  order_no TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  guide_id INTEGER,                               -- 归属导游（未绑定/不计佣时仍尽量记录归属）
  order_type TEXT NOT NULL,                       -- base | membership | theme
  goods_name TEXT NOT NULL DEFAULT '',
  scenic_name TEXT NOT NULL DEFAULT '',
  paid_fen INTEGER NOT NULL,                      -- 实付（分，已扣优惠）
  channel TEXT NOT NULL DEFAULT 'wxpay',
  rate_bps INTEGER,
  rule_version_id INTEGER,
  benefit_opened INTEGER NOT NULL DEFAULT 0,      -- 权益正常开通
  channel_settled INTEGER NOT NULL DEFAULT 0,     -- 支付渠道已结算
  listening_started INTEGER NOT NULL DEFAULT 0,   -- 购买后是否开始收听
  valid_deal INTEGER NOT NULL DEFAULT 1,          -- 是否有效成交（退款成功后置 0）
  refund_fen INTEGER NOT NULL DEFAULT 0,
  no_commission_reason TEXT NOT NULL DEFAULT '',   -- 未计佣原因
  paid_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_guide ON order_snapshots(guide_id, paid_at);

-- 佣金记录（每条订单最多一条）
CREATE TABLE IF NOT EXISTS commissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE REFERENCES order_snapshots(order_no),
  guide_id INTEGER NOT NULL,
  base_fen INTEGER NOT NULL,                      -- 计佣基数（=订单分摊实付）
  rate_bps INTEGER NOT NULL,
  amount_fen INTEGER NOT NULL,                    -- 佣金 = round(基数 × 比例)
  status TEXT NOT NULL DEFAULT 'pending_settle',  -- pending_settle | settled | frozen | revoked | pending_deduct
  frozen_reason TEXT NOT NULL DEFAULT '',         -- after_sale | risk
  prev_status TEXT,                               -- 冻结前状态（解冻恢复用）
  frozen_fen INTEGER NOT NULL DEFAULT 0,          -- 当前实际冻入冻结池的金额（完成扣回时按此解冻）
  deduct_left_fen INTEGER NOT NULL DEFAULT 0,     -- 待抵扣剩余（pending_deduct 状态时的逐单债务）
  expected_settle_at INTEGER NOT NULL,             -- 预计可结算时间
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_commissions_guide ON commissions(guide_id, status);

-- 佣金流水（一切变动只增不改，人工调整也走新流水）
CREATE TABLE IF NOT EXISTS commission_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commission_id INTEGER NOT NULL,
  guide_id INTEGER NOT NULL,
  order_no TEXT NOT NULL,
  type TEXT NOT NULL,                             -- created | settled | frozen | unfrozen | revoked | to_pending_deduct | deducted
  amount_fen INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  ref_type TEXT NOT NULL DEFAULT '',              -- after_sale | withdrawal | manual | risk | settlement
  ref_id INTEGER,
  operator TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ce_guide ON commission_events(guide_id, created_at);

-- 导游余额（与流水同一事务更新，随时可由流水重算核对）
CREATE TABLE IF NOT EXISTS guide_balances (
  guide_id INTEGER PRIMARY KEY,
  pending_settle_fen INTEGER NOT NULL DEFAULT 0,  -- 待结算
  withdrawable_fen INTEGER NOT NULL DEFAULT 0,    -- 可提现
  frozen_fen INTEGER NOT NULL DEFAULT 0,           -- 冻结
  pending_deduct_fen INTEGER NOT NULL DEFAULT 0,  -- 待抵扣
  occupied_fen INTEGER NOT NULL DEFAULT 0,         -- 提现占用
  paid_out_fen INTEGER NOT NULL DEFAULT 0,          -- 已打款
  revoked_fen INTEGER NOT NULL DEFAULT 0,           -- 已撤销（累计）
  updated_at INTEGER NOT NULL
);

-- 售后（客服登记即触发涉单佣金冻结）
CREATE TABLE IF NOT EXISTS after_sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL,
  guide_id INTEGER,
  type TEXT NOT NULL,                              -- full | partial
  refund_fen INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'processing',       -- processing | completed | cancelled
  reason TEXT NOT NULL DEFAULT '',
  registered_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE TABLE IF NOT EXISTS withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  withdraw_no TEXT NOT NULL UNIQUE,
  guide_id INTEGER NOT NULL,
  amount_fen INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'reviewing',       -- reviewing | transferring | paid | failed | unknown | on_hold
  note TEXT NOT NULL DEFAULT '',
  reject_reason TEXT NOT NULL DEFAULT '',
  payment_no TEXT UNIQUE,                         -- 支付请求号，防重复发款
  reviewed_by TEXT,
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  transferred_at INTEGER,
  resolved_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_wd_guide ON withdrawals(guide_id, created_at);

-- 打款凭据（申请、打款、查询可互查）
CREATE TABLE IF NOT EXISTS withdrawal_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  withdrawal_id INTEGER NOT NULL,
  withdraw_no TEXT NOT NULL,
  payment_no TEXT NOT NULL,
  action TEXT NOT NULL,                            -- pay | query | resolve
  result TEXT NOT NULL,                            -- success | fail | unknown
  detail TEXT NOT NULL DEFAULT '',
  operator TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS feedbacks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER NOT NULL,
  category TEXT NOT NULL,                          -- commission | withdrawal | other
  content TEXT NOT NULL,
  order_no TEXT NOT NULL DEFAULT '',
  withdrawal_id INTEGER,
  status TEXT NOT NULL DEFAULT 'open',            -- open | resolved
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
