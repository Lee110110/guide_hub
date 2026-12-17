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

### 佣金与分账 [财务]
- `GET /commissions?guideId=` → 佣金流水（所有变动事件）
- `POST /settlement/run` `{guideId?}` → 手动结算扫描 `{settled}`（发起待分账指令 + 确认分账中结果）
- `POST /commissions/:id/share-retry` — 分账失败/结果不明的人工重试（指令幂等键不变，微信侧不重复分账）
- `POST /commissions/:id/risk-freeze` `{reason}` / `POST /commissions/:id/risk-unfreeze` `{reason}`
> 分账模式无提现：佣金经微信支付分账自动到导游零钱；已分账退款走分账回退，回退失败形成待抵扣追缴

### 统计与导出
- `GET /stats/overview?range=today|last7|total|custom&from=&to=` → 全平台指标（口径见需求文档第 7 节）
- `GET /stats/guides?range=&from=&to=` → 按导游列表统计（口径与导游端一致）
- `GET /stats/daily-visitors?days=14` → 每日扫码访客趋势
- `GET /export/orders.csv?guideId=&range=&from=&to=` [财务]
- `GET /export/commissions.csv?guideId=` [财务]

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
- `GET /me/wallet` → `{balances{pendingSettleFen,sharingFen,sharedFen,frozenFen,pendingDeductFen}, todayValidDeals, totalValidDeals}`
- `GET /me/stats?range=today|last7|total`
- `GET /me/card` → `{code, url, guideNo, displayName}` | `GET /me/card/qrcode.png`
- `GET /me/orders?range=today|last7|total` → 匿名订单佣金列表（含 expectedSettleAt、refundFen、noCommissionReason）
- `GET /me/rules` → 当前合作规则（比例、等待期、规则文本）
- `POST /me/feedbacks` `{category, content, orderNo?, withdrawalId?}` | `GET /me/feedbacks`

## 三、听着游对接 /api/integration（X-Api-Key）

| 端点 | 时机 | 说明 |
|---|---|---|
| `POST /scan` `{code, visitorId, ts?}` | 扫导游码进入小程序 | 记原始扫码事件（统计去重口径用） |
| `POST /bind` `{userId, visitorId?, guideCode?}` | 注册成功 | 正式建立邀请关系；已有绑定按首次归属保留 |
| `POST /user-registered` `{userId, visitorId?, ts?}` | 注册成功（注册作为独立指标） | 幂等（一人一次）；按已有绑定/访客首次扫码归属导游，与扫码、绑定分开统计 |
| `POST /order-paid` `{orderNo, transactionId, userId, orderType, goodsName?, scenicName?, paidFen, channel?, paidAt?, benefitOpened?, channelSettled?}` | 支付成功回调 | 幂等；落订单快照并计佣；**transactionId 为微信支付订单号（分账指令必填）** |
| `POST /order-benefit-opened` `{orderNo}` | 权益开通 | 触发结算评估 |
| `POST /order-channel-settled` `{orderNo}` | 支付渠道结算确认 | 触发结算评估 |
| `POST /order-listen-started` `{orderNo}` | 购买后首次收听 | 推荐质量口径 |
| `POST /order-refund` `{orderNo, type, refundFen, reason}` | 退款成功回调 | 登记并完成：冻结+整单佣金撤销+扣回/待抵扣 |
| `GET /order/:orderNo` | 归属核对 | 查询该订单的归属与佣金 |

## 附录：状态枚举

| 域 | 枚举 |
|---|---|
| 导游合作状态 | `active` 开通 / `paused` 暂停新增推广 / `terminated` 终止（终态） |
| 佣金状态 | `pending_settle` 待结算 / `sharing` 分账中 / `shared` 已分账 / `share_failed` 分账失败 / `frozen` 冻结 / `revoked` 已撤销 / `pending_deduct` 待抵扣 |
| 佣金流水类型 | `created` / `share_requested` 发起分账 / `share_succeeded` / `share_failed` / `share_retry` / `frozen` / `unfrozen` / `revoked` / `return_requested` 发起回退 / `return_succeeded` / `return_failed` / `deducted` |
| 售后状态 | `processing` 处理中 / `completed` 已完成 / `cancelled` 已取消 |
| 商品类型 | `base` 单景区导览 / `membership` 全国会员 / `theme` 主题讲解 |

## mock 分账适配器约定（演示/验收用）

订单号包含以下控制符时，mock 分账适配器返回对应结果；接微信支付分账后移除：
- `[ps-fail]` 发起分账失败（仅失败一次，人工重试后恢复——演示重试语义）
- `[ps-unknown]` 分账结果不明（停在分账中，查询不解决）
- `[rf]` 分账回退失败（已分账退款时形成待抵扣追缴）
