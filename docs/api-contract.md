# guide-hub API 契约（v1）

> Base URL：开发环境 `http://localhost:7100`。所有响应统一 `{ code, message, data }`，`code !== 0` 为失败。
> 金额单位一律为**分**（整数）；时间戳为毫秒。

## 通用约定

- 认证方式：`Authorization: Bearer <token>`（admin / guide），或 `X-Api-Key`（integration）。
- 角色说明：`operator` 运营 / `finance` 财务 / `admin` 全部。标记 [财务] 的接口仅 finance、admin 可用。
- 状态枚举见附录。日期口径：今日/近7日按北京时间（UTC+8）切天。

---

## 一、运营后台 /api/admin

### 认证
- `POST /auth/login` `{username, password}` → `{token, role, displayName}`
- `GET /me` → 当前用户

### 导游档案
- `GET /guides?status=&q=` → 列表（含各资金池余额、状态）。q 匹配编号/展示名/手机号
- `POST /guides` `{displayName, phone, scenicAreas[], operatorName?, username?, platformUserId?, note?}` → `{guide, accountUsername, initialPassword, code}` — **初始密码仅此一次返回**
- `GET /guides/:id` → `{guide, account, card, balances, statusHistory, cooperationNotes}`
- `PATCH /guides/:id` `{displayName?, phone?, scenicAreas?, operatorName?, note?}` → 详情（note 追加合作记录）
- `POST /guides/:id/status` `{to: active|paused|terminated, reason, allowWithdrawal?}` → 详情（状态流转：active↔paused、→terminated 终态）
- `POST /guides/:id/reset-password` → `{username, initialPassword}`
- `PATCH /guides/:id/account` `{platformUserId}` → 绑定听着游用户内部编号（识别自购）
- `DELETE /guides/:id/wechat` — 客服解绑收款微信（申诉/被盗号处理路径，留痕）
- `GET /guides/:id/qrcode.png` → 专属码 PNG 图片
- `GET /guides/:id/stats?range=today|last7|total|custom&from=&to=` → 单导游统计

### 归属查询与留痕修正
- `POST /bindings` `{userId, guideId, reason}` → `{created, binding}` — 仅允许补录未绑定用户，已有绑定一律拒绝并留痕
- `GET /attribution?guideId=|userId=|orderNo=|visitorId=` → `{binding, attempts[], order?, commission?, bindings?, scanSummary?, scanEvents?}`
  - `visitorId`：返回该访客**注册前全部扫码记录**（scanEvents：时间/导游码/导游）及其已建立的绑定——争议处理时核"这个访客扫过谁的码"

### 收益规则
- `GET /rules` → 版本列表（含 `guide_id`/`guide_no`/`guide_name` 适用范围、`attribute_days` 锁客期字段）
- `POST /rules` `{rateBps, waitingDays, attributeDays?, scope[], channels?, note?, effectiveFrom?, guideId?}` → 新版本（仅对生效后的新订单生效）
  - `guideId` 不传 = **全局默认规则**；指定导游 = **专属规则**。计佣时先查该导游专属规则（生效时间 ≤ 支付时间的最新版），无专属再用全局默认。导游端规则页同样按本人规则解析。
  - `attributeDays` = **计佣锁客期（天）**：游客绑定后 N 天内（含）的订单（首购+复购）计佣，期满后该游客新订单不计佣（订单仍归属可查，原因显示"归属已过期"）；不传 = 永久计佣。**专属规则未填锁客期时继承全局默认值**。

### 订单与售后
- `GET /orders?guideId=&from=&to=&status=` — status: all/pending_settle/settled/frozen/revoked/pending_deduct/unattributed/refunded
- `GET /orders/:orderNo` → `{order, commission, binding, guide, afterSales[]}`（`guide` 为归属导游档案：编号/展示名/状态）
- `PATCH /orders/:orderNo` `{flag: benefit_opened|channel_settled|listening_started}` — 手工补条件位
- `POST /after-sales` `{orderNo, type: full|partial, refundFen?, reason}` → **登记即冻结涉单佣金**
- `PATCH /after-sales/:id/complete` `{refundFen}` → 退款完成：整单佣金撤销、订单不计有效成交
- `PATCH /after-sales/:id/cancel` → 取消退款申请：校验后解冻
- `GET /after-sales?status=&guideId=`

### 佣金与提现 [财务]
- `GET /commissions?guideId=` → 佣金流水（所有变动事件）
- `POST /settlement/run` `{guideId?}` → 手动结算扫描 `{settled}`
- `POST /commissions/:id/risk-freeze` `{reason}` / `POST /commissions/:id/risk-unfreeze` `{reason}`
- `GET /withdrawals?status=&guideId=` | `GET /withdrawals/:id`（含打款凭据 transfers）
- `POST /withdrawals/:id/approve` — 审核通过 → 转账处理中
- `POST /withdrawals/:id/reject` `{reason}` — 驳回 → 释放占用
- `POST /withdrawals/:id/pay` — 发起打款（mock 适配器；真实微信零钱转账接入后替换）
- `POST /withdrawals/:id/query` — 查询支付渠道真实结果
- `POST /withdrawals/:id/resolve` `{result: success|fail, detail}` — 结果不明时的人工核验
- `POST /withdrawals/:id/resume` — 暂停待复核申请复核后继续

### 统计与导出
- `GET /stats/overview?range=today|last7|total|custom&from=&to=` → 全平台指标（口径见需求文档第 7 节）
- `GET /stats/guides?range=&from=&to=` → 按导游列表统计（口径与导游端一致）
- `GET /stats/daily-visitors?days=14` → 每日扫码访客趋势
- `GET /export/orders.csv?guideId=&range=&from=&to=` [财务]
- `GET /export/commissions.csv?guideId=` [财务]
- `GET /export/withdrawals.csv?guideId=` [财务]

### 反馈与审计
- `GET /feedbacks` | `PATCH /feedbacks/:id` `{reply?, resolve?}`
- `GET /audit-logs` → 操作留痕
- `GET /card-config` → 手卡链接前缀与模板版本

## 二、导游端 /api/guide（仅本人数据，A10）

- `POST /auth/login` `{username, password}` → `{token, mustChangePassword, guideNo, displayName}`
- `POST /auth/change-password` `{oldPassword, newPassword}`
- `GET /me` → `{guideNo, displayName, status, operatorName}`
- `GET /me/wechat` → `{bound, wxName?, wxOpenidMasked?, boundAt?}` — 收款微信状态
- `POST /me/wechat` `{name, code?}` → 绑定收款微信（实名姓名 + 授权码）。已绑定一律拒绝（变更走客服解绑）；正式模式 `WECHAT_AUTH_MODE=wechat` 时 code 换 openId，mock 模式生成模拟 openId
- `GET /me/wallet` → `{balances{pendingSettleFen,withdrawableFen,frozenFen,pendingDeductFen,occupiedFen,paidOutFen}, todayValidDeals, totalValidDeals}`
- `GET /me/stats?range=today|last7|total`
- `GET /me/card` → `{code, url, guideNo, displayName}` | `GET /me/card/qrcode.png`
- `GET /me/orders?range=today|last7|total` → 匿名订单佣金列表（含 expectedSettleAt、refundFen、noCommissionReason）
- `POST /me/withdrawals` `{note?}` → 满足 10 元全额申请；存在进行中申请则 400
- `GET /me/withdrawals` → 申请记录（含处理时限说明、失败原因、打款凭据）
- `GET /me/rules` → 当前合作规则（比例、等待期、规则文本）
- `POST /me/feedbacks` `{category, content, orderNo?, withdrawalId?}` | `GET /me/feedbacks`

## 三、听着游对接 /api/integration（X-Api-Key）

| 端点 | 时机 | 说明 |
|---|---|---|
| `POST /scan` `{code, visitorId, ts?}` | 扫导游码进入小程序 | 记原始扫码事件（统计去重口径用） |
| `POST /bind` `{userId, visitorId?, guideCode?}` | 注册成功 | 正式建立邀请关系；已有绑定按首次归属保留 |
| `POST /user-registered` `{userId, visitorId?, ts?}` | 注册成功（注册作为独立指标） | 幂等（一人一次）；按已有绑定/访客首次扫码归属导游，与扫码、绑定分开统计 |
| `POST /order-paid` `{orderNo, userId, orderType, goodsName?, scenicName?, paidFen, channel?, paidAt?, benefitOpened?, channelSettled?}` | 支付成功回调 | 幂等；落订单快照并计佣 |
| `POST /order-benefit-opened` `{orderNo}` | 权益开通 | 触发结算评估 |
| `POST /order-channel-settled` `{orderNo}` | 支付渠道结算确认 | 触发结算评估 |
| `POST /order-listen-started` `{orderNo}` | 购买后首次收听 | 推荐质量口径 |
| `POST /order-refund` `{orderNo, type, refundFen, reason}` | 退款成功回调 | 登记并完成：冻结+整单佣金撤销+扣回/待抵扣 |
| `GET /order/:orderNo` | 归属核对 | 查询该订单的归属与佣金 |

## 附录：状态枚举

| 域 | 枚举 |
|---|---|
| 导游合作状态 | `active` 开通 / `paused` 暂停新增推广 / `terminated` 终止（终态） |
| 佣金状态 | `pending_settle` 待结算 / `settled` 可提现 / `frozen` 冻结 / `revoked` 已撤销 / `pending_deduct` 待抵扣 |
| 佣金流水类型 | `created` / `settled` / `frozen` / `unfrozen` / `revoked` / `to_pending_deduct` / `deducted` |
| 提现状态 | `reviewing` 审核中 / `transferring` 转账处理中 / `paid` 打款成功 / `failed` 明确失败或驳回 / `unknown` 结果不明 / `on_hold` 暂停待复核 |
| 售后状态 | `processing` 处理中 / `completed` 已完成 / `cancelled` 已取消 |
| 商品类型 | `base` 单景区导览 / `membership` 全国会员 / `theme` 主题讲解 |

## mock 打款适配器约定（演示/验收用）

提现申请备注（note）包含以下标记时，mock 适配器返回对应结果；接入微信商家转账到零钱后移除：
- `[fail]` 打款明确失败
- `[unknown]` 打款后结果不明，查询也不解决（需人工核验）
- `[unknown-fail]` 打款后结果不明，第二次查询确认失败
- `[unknown-success]` 打款后结果不明，第二次查询确认成功
