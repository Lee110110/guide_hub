# 听着游小程序 / 后端对接清单（申请制三级身份 + 双码体系）

> 前提：guide-hub 已部署，`INTEGRATION_API_KEY` 已配置。听着游后端新增对 guide-hub 的服务端调用（小程序端不直接访问 guide-hub）。
> 2026-12-21 更新：申请制三级身份（普通/二级/一级）+ 双码体系（物料码 `m=` 锁客 / 邀请码招募二级）；佣金按用户「角色绑定的规则」计算。
> 2026-12-24 更新：**一级拉二级只能走地推员 H5 注册申请 + 管理员审批**（被邀请人在 H5 表单填写一级的邀请码）——`/api/integration/distributor-bind` 扫码即时绑定接口已下线，小程序端不再处理邀请码扫码/绑定。

## 0. 双码约定（本链路核心）

| | 物料码 | 邀请码 |
|---|---|---|
| 二维码/分享参数 | `scene=m=物料码` 或 path `?m=物料码` | 不用于小程序扫码（工作台手卡展示邀请码字符串，填在地推员 H5 注册表单） |
| 扫码效果 | 买家与码主建立**购买归属**（锁客期内订单计佣给码主及其上级） | 无小程序即时绑定：**H5 注册申请 → 管理员审批通过 → 成为该一级的二级** |
| 对接接口 | `POST /api/integration/bind` `{userId, materialCode}` | 无（地推员 H5 `/apply` 由 guide-hub 自身承接） |
| 扫码上报 | `POST /api/integration/scan` `{code, visitorId, codeType: 'material'}` | 不需要 |

- 分佣用户的手卡（物料码+邀请码）由 guide-hub 工作台生成；物料码二维码指向 `${CARD_LINK_PREFIX}?m=码`
- 普通用户也可有邀请码（注册即生成），但**仅一级分佣用户的邀请码**能被 H5 注册表单接受（填其他邀请码会被拒）

## 1. 小程序端改动（gazeguide-miniapp）

| # | 改动 | 说明 |
|---|---|---|
| 1 | 启动参数解析物料码 | `app.tsx` 的 `useLaunch/useDidShow` 中解析 `options.query.scene`（scene 形如 `m=物料码`）。现全代码无 scene 解析；现有 `channel.ts` 仅处理普通 query 参数，可复用其存储位置，**归属必须以服务端为准** |
| 2 | 扫码上报 | 解析到码后调听着游后端 `POST /promo/scan`，由后端转发 guide-hub `POST /api/integration/scan`（`code`、`visitorId`、`codeType: material`）。visitorId 用埋点方案的匿名 `user_id`（未注册也能报） |
| 3 | 扫物料码 → 购买归属 | 授权登录后（`usePhoneLogin`）后端调 guide-hub `POST /api/integration/bind`（`userId`、`materialCode`）。锁客期（默认 90 天，guide-hub 全局配置）内订单计佣；到期自动失效 |
| 4 | 注册上报 | 同一次注册调 `POST /api/integration/user-registered`（`userId`、`visitorId`、**`openid`**——分账接收方必需、可选 `phone` 用于自购识别），注册作为独立指标（幂等，一人一次） |
| 5 | 支付回调计佣 | 支付成功回调中调 `POST /api/integration/order-paid`，携带 `orderNo/transactionId(微信支付单号)/userId/orderType(base|membership|theme)/goodsName/scenicName/paidFen(实付分)/channel`。**paidFen 必须是扣优惠后的实付**。guide-hub 按归属人的角色规则计算 L1/L2 两条佣金 |
| 6 | 权益开通/渠道结算/收听 | 分别调 `order-benefit-opened`、`order-channel-settled`、`order-listen-started`（事件幂等） |
| 7 | 退款回调 | 退款成功（部分或全额）调 `order-refund`，guide-hub 冻结并整单撤销一/二级佣金，已分账发起回退 |
| 8 | **支付下单加分账标记** | 小程序支付下单参数加 `settle_info.settle_flag=1`（微信支付分账必填，**不加此参数的订单永远无法分账**） |

## 2. 听着游后端改动

| # | 改动 | 说明 |
|---|---|---|
| 1 | 转发服务 | 新增 `/promo/*` 内部接口转发至 guide-hub integration 接口，统一持有 API Key；小程序端不接触 guide-hub |
| 2 | 用户身份映射 | 注册时调 `user-registered` 带 `openid`（guide-hub 建立 user→openId 映射，分账接收方依据） |
| 3 | 双码查询 | 用户登录后可查自己的双码：guide-hub `GET /api/guide/me` 返回 `inviteCode`/`materialCode`（需先在后台为其开通工作台账号） |
| 4 | 订单事件补发机制 | 支付/退款/权益/渠道结算/收听五类事件建议落本地 outbox 表后转发，避免回调重试丢失（guide-hub 侧 order-paid 幂等，可安全重发） |
| 5 | 运营后台「收支概览」定时拉取佣金 | 调 guide-hub 只读接口 `GET /api/integration/commissions?orderNo=`（单笔）与 `GET /api/integration/commissions/summary?from=&to=&orderNos=`（区间/指定订单汇总）；只读，不改任何状态 |

## 3. 上线顺序

1. guide-hub 部署（验收 `pnpm acceptance` 全绿，当前 B01-B13 共 17 项）
2. 听着游后端转发接口 + 小程序 scene 双码解析/分享带码发版
3. 验证：分佣用户手卡（物料码）→ 内部账号扫码 → 注册（带 openid）→ 支付一分钱测试单 → guide-hub 后台出现一/二级佣金（按角色规则）→ 退款走一遍回退
4. 跑 guide-hub 验收脚本确认资金链路

## 4. 明确不做（本期边界）

- 主题讲解（theme）的内容收入分成：订单类型预留，规则待定，暂不计佣（规则 scope 可配置包含）
- 分账模式：当前为 mock 适配器，接入微信支付分账需商户号开通+证书密钥，替换 `src/domain/profitSharingAdapter.ts`
- 工作台登录方式：首期为运营开通账号 + 初始密码（用户详情页开通），后续可升级公众号网页授权
