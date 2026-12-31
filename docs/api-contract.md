# guide-hub API 契约（v2）

> 版本：v2.0（2026-12-21，分佣用户统一模型 + 角色/规则 + 双码体系）
> Base URL：开发环境 `http://localhost:7100`。所有响应统一 `{ code, message, data }`，`code !== 0` 为失败。
> 金额单位一律为**分**（整数）；时间戳为毫秒。

## 通用约定

- 认证：`Authorization: Bearer <token>`（admin / guide[工作台]），或 `X-Api-Key`（integration）。
- 后台角色：`operator` 运营 / `finance` 财务 / `admin` 全部。标记 [财务] 的接口仅 finance、admin 可用。
- 佣金解析链：`用户 → distributor_roles.role_name → rule_id → commission_rules`（角色或规则停用/未绑定/范围不匹配 → 不计佣）。
- 日期口径：今日/近7日按北京时间（UTC+8）切天。

---

## 一、运营后台 /api/admin

### 认证
- `POST /auth/login` `{username, password}` → `{token, role, displayName}`
- `GET /me` → 当前用户

### 分佣用户
- `GET /users` → 用户列表（含 tier/role_name/cooperation_status/material_code/invite_code）
- `GET /users/:userId` → `{user, stats, buyerBinding, distributorBinding, downlines, commissions, applications, account, statusHistory}`
- `PATCH /users/:userId/role` `{roleName}` → 分配/变更角色（角色须启用；无层级限制；新订单起生效）
- `PATCH /users/:userId/tier` `{tier: 'l1'|'l2'}` → 调整分佣身份（**仅支持二级 → 一级**，一级不可降级为二级；免申请审批，留痕 `user.tier`）；默认角色随层级切换（l2_default → l1_default），自定义角色保留；普通用户不可调整（需走申请审批）；已产生的佣金不变
- `POST /users/:userId/account` `{username?}` → 开通工作台账号 `{account, initialPassword}`（**初始密码仅此一次返回**；登录名默认手机号）
- `POST /users/:userId/account/reset-password` → `{username, initialPassword}`
- `PATCH /users/:userId/account` `{status: enabled|disabled}` → 启停登录（停用仅不能登录，不影响计佣）
- `POST /users/:userId/cooperation-status` `{to: active|paused|terminated, reason}` → 合作状态变更（原因必填；active↔paused、→terminated 终态；暂停/终止后新订单不计佣）

### 角色（身份实体）
- `GET /roles` → 角色列表（JOIN 规则：`rule_title`/`level1_bps`/`level2_bps`）
- `POST /roles` `{roleName, description?, ruleId?}` → 新建角色（无层级、无比例）
- `PATCH /roles/:roleName` `{description?, ruleId?, status?}` → 编辑/绑定规则
- `DELETE /roles/:roleName` → 删除（被用户使用时拒绝）

### 规则（费率实体）
- `GET /rules` → 规则列表（含 `bound_roles` 逗号分隔）
- `POST /rules` `{title, level1Bps, level2Bps, scope[]?, description?}` → 新建规则（标题唯一）
- `PATCH /rules/:id` `{title?, level1Bps?, level2Bps?, scope[]?, description?, status?}` → 编辑/启停
- `DELETE /rules/:id` → 删除（被角色绑定时拒绝）
- `POST /rules/:id/bind` `{roleNames: string[]}` → 绑定到角色（覆盖所选角色的原绑定）

### 物料卡（预生成码池）
- `GET /material-cards/batches` → 批次列表（含 unclaimed_count/claimed_count/disabled_count）
- `POST /material-cards/batches` `{title, count(1-1000), note?}` → 预生成批次 `{batch, count, codes[]}`
- `GET /material-cards?batchId=&status=unclaimed|claimed|disabled` → 卡列表（含归属司机 name/phone）
- `GET /material-cards/:id/card.svg` → 单张卡片 SVG（二维码 + 物料码字符串，attachment）
- `GET /material-cards/export.zip?status=unclaimed|claimed|disabled&batchId=` → 按状态/批次批量导出 zip（均不传 = 全部；N 个 SVG + manifest.csv；无卡时 400）
- `GET /material-cards/batches/:batchId/cards.zip` → 按批次导出 zip（N 个 SVG + manifest.csv）
- `POST /material-cards/:id/void` → 作废（仅未关联卡）

### 申请审批
- `GET /applications?status=pending|approved|rejected` → 申请列表（含用户姓名/身份；driver 类型含 applicant_name/phone/material_code/code_type/promoter，并解析 `inviter_user_id`/`inviter_name`/`inviter_is_l1`——邀请人：邀请码注册 = 邀请码主人；兑换码注册 = `?p=` 指定的一级（可空））
- `POST /applications/:id/approve` `{note?}` → 通过：
  - new/upgrade：升为一级 + 默认角色 l1_default
  - **driver（注册登记）**：创建二级用户（`c-` 前缀 userId、tier=l2、role=l2_default）+ 工作台账号；响应含 `user_id`、`code_type`、`material_code`、`driverAccount {username, initialPassword}`（**初始密码仅本次返回**）
    - `code_type=material`（兑换码/预印物料卡）：`material_code` = 卡码（卡 claimed 关联到新用户）；（promoter 为一级 userId 时）建立分销关系
    - `code_type=invite`（一级邀请码）：`material_code` = 邀请码；新用户自动建立分销关系挂到邀请码主人（一级）名下；自己的物料码自动生成
    - `code_type=none`（未填码，申请一级）：`material_code` 为空；创建**一级**分佣用户（tier=l1、role=l1_default、物料码自动生成、无上级/无分销关系）
- `POST /applications/:id/reject` `{note?}` → 拒绝

### 归属查询与绑定管理
- `GET /attribution?code=|userId=|orderNo=|visitorId=` → 归属链与扫码依据（任传其一；`code` = 物料码/邀请码 8 位码，自动识别并解析码主/物料卡）
  - 返回 `{queryType, user, code, codeType(material|invite), card, buyerBinding, distributorBinding, downlines[], lockedBuyers[], order, commissions[], scanEvents[], attempts[], scanSummary}`
- `POST /bindings/unbind-distributor` `{userId}` → 管理员解除 L2→L1 分销关系（永久关系仅此入口）
- `POST /bindings/clean-expired` → 清理过期 buyer 绑定（亦可自动触发）

### 全局设置
- `GET /settings` → `{lockInDays, upgradeOrderThreshold, ...}`
- `PUT /settings/lock_in_days` `{value: "90" | "permanent"}`
- `PUT /settings/upgrade_order_threshold` `{value: "500"}`

### 订单与售后
- `GET /orders?userId=&from=&to=` → 订单列表
- `GET /orders/:orderNo` → 订单详情（佣金、归属、售后）
- `POST /after-sales` `{orderNo, type: full|partial, refundFen?, reason}` → **登记即冻结涉单佣金**
- `PATCH /after-sales/:id/complete` `{refundFen}` → 退款完成：整单佣金撤销、订单不计有效成交
- `PATCH /after-sales/:id/cancel` → 取消退款申请：校验后解冻
- `GET /after-sales?status=`

### 佣金与分账 [财务]
- `GET /commissions?userId=` → 佣金流水（所有变动事件）
- `POST /settlement/run` `{userId?}` → 手动结算扫描（发起待分账指令 + 确认分账中结果）
- `POST /commissions/:id/share-retry` → 分账失败/结果不明的人工重试
- `POST /commissions/:id/risk-freeze` `{reason}` / `POST /commissions/:id/risk-unfreeze` `{reason}`

### 统计与导出
- `GET /stats/overview?range=today|last7|total|custom&from=&to=` → 全平台指标
- `GET /stats/users?range=` → 按用户列表统计（`tier`/`roleName`/`cooperationStatus`/`accountUsername`/`downlineCount`/`buyerCount`）
- `GET /stats/daily-visitors?days=14` → 每日扫码访客趋势
- `GET /export/orders.csv?range=` [财务] · `GET /export/commissions.csv?userId=` [财务]

### 反馈与审计
- `GET /feedbacks`（行含 `user_id`）| `PATCH /feedbacks/:id` `{reply?, resolve?}`
- `GET /audit-logs` → 操作留痕
- `GET /card-config` → 手卡链接前缀与模板版本

## 二、分佣工作台 /api/guide（仅本人数据）

- `POST /auth/login` `{username, password}` → `{token, mustChangePassword, userId, displayName}`（workbench_accounts）
- `POST /auth/change-password` `{oldPassword, newPassword}`
- `GET /me` → `{userId, displayName, status, distributorTier, roleName, materialCode, inviteCode, hasOpenid}`
- `GET /me/wallet` → `{balances{...}, todayValidDeals, totalValidDeals}`
- `GET /me/stats?range=today|last7|total` → 推广数据（扫码/注册/绑定/支付/有效成交/收听/退款）
- `GET /me/card` → `{userId, displayName, materialCode, materialUrl, inviteCode, inviteUrl, distributorTier}`（双码）
- `GET /me/card/qrcode.png?code=material|invite&token=` → 二维码 PNG（img 标签用 ?token=）
- `GET /me/distributor` → `{tier, roleName, ruleTitle, level1Bps, level2Bps, totalOrders, upgradeThreshold, pendingApplication}`（身份+升级进度）
- `POST /me/apply-l1` `{reason?}` → 普通用户申请一级
- `POST /me/apply-upgrade` `{reason?}` → 二级申请升级（达阈值）
- `GET /me/applications` → 申请记录
- `GET /me/upline` → `{upline: {userId, name, roleName} | null}`
- `GET /me/orders?range=today|last7|total` → 佣金订单（含 expectedSettleAt、noCommissionReason）
- `GET /me/rules` → 当前角色绑定规则的说明（比例、锁客期、规则文本）
- `GET /me/feedbacks` | `POST /me/feedbacks` `{category, content, orderNo?}`

## 三、公开接口 /api/public（免登录）

- `POST /sms-code` `{phone}` → 发送短信验证码（6 位，10 分钟有效，60 秒冷却；mock 模式响应含 `mockCode` 便于联调；`SMS_MODE=provider` 接短信服务商）
- `POST /apply-card` `{name, phone, smsCode, materialCode?, promoter?}` → 地推员 H5 用户注册登记 `{id, status: 'pending', followToken}`；进入【申请审批】等待审核；`materialCode` **选填**（兑换码 / 邀请码 / 留空=申请一级，自动识别为 `code_type=material|invite|none`，`applied_tier=l2|l2|l1`）；`promoter` = 链接 `?p=` 的邀请人标识（可空，为一级 userId 时兑换码注册审批后挂靠其名下）
  - `materialCode` 为**兑换码或邀请码或留空**（自动识别 `code_type`：命中 material_cards = 兑换码；否则为一级用户的邀请码；**留空 = 申请一级分佣用户**）
  - 校验：短信验证码（一次性，验证后失效）、用户名≥2 字、11 位手机号、兑换码存在且未关联/未作废（或邀请码存在且主人为一级）、同手机号/同码无待审申请；同 IP 10 分钟限 20 次
- `GET /follow-qr?token=<followToken>` → `{bound: false, mode: 'mock'|'wechat', qrUrl}` 关注服务号二维码（已关注返回 `{bound: true}`）
- `GET /apply-status?token=<followToken>` → `{status, openidBound}`（H5 轮询用）
- `GET /mock-follow-qr.png?token=`（mock 模式：模拟关注二维码 PNG）
- `GET /mock-follow?token=`（mock 模式：模拟已关注，回写 mock openId 并返回 HTML）
- `GET /wechat/mp-callback?signature&timestamp&nonce&echostr`（公众号 URL 验证，原样返回 echostr）
- `POST /wechat/mp-callback`（公众号事件 XML：subscribe / SCAN，EventKey `qrscene_apply_<token>` / `apply_<token>` → 按 token 回写 openId；配置 WECHAT_MP_TOKEN 后启用签名校验）

## 四、听着游对接 /api/integration（X-Api-Key）

| 端点 | 时机 | 说明 |
|---|---|---|
| `POST /scan` `{code, visitorId, codeType: material\|invite, ts?}` | 扫码进入 | 记原始扫码事件（区分双码） |
| `POST /bind` `{userId, materialCode, visitorId?}` | 扫物料码 | 建立购买归属（锁客期内计佣；已有归属按首次保留；**不能绑定自己的物料码**——同 userId 或同手机号） |
| ~~`POST /distributor-bind`~~ | — | **已下线**：一级拉二级只能走地推员 H5 注册申请 + 审批（`/api/public/apply-card` 填邀请码），不存在扫码即时成为二级 |
| `POST /user-registered` `{userId, visitorId?, openid?, phone?, ts?}` | 注册成功 | 幂等；**openid 为分账接收方必需**；**phone 可选**（用于识别分佣用户自购） |
| `POST /order-paid` `{orderNo, transactionId, userId, orderType, goodsName?, scenicName?, paidFen, channel?, paidAt?, benefitOpened?, channelSettled?}` | 支付回调 | 幂等；落快照并按角色规则计佣；**自购规则**：买家本人是分佣用户（本 userId 或手机号匹配本地分佣用户）且无指向他人的购买归属 → 本人不拿 L1，有分销上级时上级拿 L2（commissionNo 为 -L2），无上级则「自购不计佣」 |
| `POST /order-benefit-opened` / `order-channel-settled` / `order-listen-started` `{orderNo}` | 各标记事件 | 触发结算评估/推荐质量口径 |
| `POST /order-refund` `{orderNo, type, refundFen, reason}` | 退款成功 | 冻结+整单撤销+分账回退 |
| `GET /order/:orderNo` | 归属核对 | 订单归属与佣金 |
| `GET /commissions?orderNo=` | 佣金回读（只读） | 单笔订单佣金视图：`{orderNo, order(快照), status(订单级合并状态), commissionTotalFen(应付=非撤销佣金合计), commissionPaidFen(已付=已分账合计), items[{commissionNo, level, beneficiaryUserId, beneficiaryRole, baseFen, levelBps, amountFen, status, rawStatus, frozenReason, updatedAt}]}` |
| `GET /commissions/summary?from=&to=&orderNos=&page=&pageSize=` | 佣金回读（只读） | 区间（`paid_at` 毫秒，`from` 含/`to` 不含）或指定订单号集合（`orderNos` 逗号分隔，≤200）的佣金汇总：`{summary:{orderCount, byStatus:{状态:{count,amountFen}}, payableFen, paidFen}, list[订单级视图同单笔], total, page, pageSize}`；按状态汇总覆盖全部筛选订单，列表分页（pageSize 默认 50，最大 200） |
> 佣金只读回读接口供听着游运营后台「收支概览」定时拉取，**只读不写**，不改变任何佣金状态。状态映射：`pending_settle→PENDING / sharing→SETTLING / shared→SETTLED / share_failed→FAILED / frozen→FROZEN / revoked→REVOKED / pending_deduct→OFFSET`；订单级状态合并优先级 OFFSET > FAILED > FROZEN > SETTLING > PENDING > SETTLED，全撤销=REVOKED，无佣金=NONE。

## 附录：状态枚举

| 域 | 枚举 |
|---|---|
| 用户身份 | `null` 普通用户 / `l1` 一级 / `l2` 二级 |
| 合作状态 | `active` / `paused` 暂停推广（新订单不计佣）/ `terminated` 终态 |
| 工作台账号 | `enabled` / `disabled` |
| 绑定类型 | `buyer` 购买归属（锁客期）/ `distributor` 分销关系（永久） |
| 角色/规则状态 | `active` / `inactive` |
| 申请 | `pending` / `approved` / `rejected`；类型 `new`（工作台直接申请一级）/ `upgrade`（二级升级）/ `driver`（注册登记，地推员 H5 提交，`code_type` = `material` 兑换码 / `invite` 邀请码 / `none` 无码申请一级） |
| 佣金状态 | `pending_settle` 待结算 / `sharing` 分账中 / `shared` 已分账 / `share_failed` 分账失败 / `frozen` 冻结 / `revoked` 已撤销 / `pending_deduct` 待抵扣 |
| 售后状态 | `processing` / `completed` / `cancelled` |
| 商品类型 | `base` 单景区导览 / `membership` 全国会员 / `theme` 主题讲解 |

## mock 分账适配器约定（演示/验收用）

订单号包含控制符时 mock 适配器返回对应结果；接微信支付分账后移除：
- `[ps-fail]` 发起分账失败（仅失败一次，重试恢复）
- `[ps-unknown]` 分账结果不明（停在分账中）
- `[rf]` 分账回退失败（形成待抵扣追缴）
