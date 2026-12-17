# 听着游小程序 / 后端对接清单（全员二级分销链路）

> 前提：guide-hub 已部署，`INTEGRATION_API_KEY` 已配置。听着游后端新增对 guide-hub 的服务端调用（用户小程序端不直接访问 guide-hub）。
> 2026-12-17 更新：全员二级分销模型——人人参与（不需要导游建档门槛），一/二级佣金（7%+3%）。

## 1. 小程序端改动（gazeguide-miniapp）

| # | 改动 | 说明 |
|---|---|---|
| 1 | 启动参数解析邀请码 | `app.tsx` 的 `useLaunch/useDidShow` 中解析 `options.query.scene`（小程序码 `wxacode.getUnlimited`，scene 形如 `i=邀请码`）。现全代码无 scene 解析；现有 `channel.ts` 仅处理普通 query 参数，可复用其存储位置但**归属必须以服务端为准** |
| 2 | 扫码上报 | 解析到邀请码后调听着游后端新接口 `POST /promo/scan`，由后端转发 guide-hub `POST /api/integration/scan`（`code`, `visitorId`）。visitorId 使用埋点方案的匿名 `user_id`（未注册也能报）。**code 是邀请人的用户邀请码（不再是导游专属码）** |
| 3 | 注册建立绑定 | 手机号登录成功后（`usePhoneLogin`），后端在用户创建/登录成功时调 guide-hub `POST /api/integration/bind`（`userId`=听着游用户内部编号，`code`=邀请码 或 `visitorId`）；**同一次注册再调 `POST /api/integration/user-registered`**（`userId`、`visitorId`、**`openid`**——分账接收方必需），注册作为独立指标与扫码、绑定分开统计（幂等，一人一次） |
| 4 | 支付回调计佣 | 听着游支付成功回调中调 guide-hub `POST /api/integration/order-paid`，携带 `orderNo/transactionId(微信支付单号)/userId/orderType(base|membership)/goodsName/scenicName/paidFen(实付分)/channel`。**paidFen 必须是扣优惠后的实付** |
| 5 | 权益开通/渠道结算/收听 | 分别调 `order-benefit-opened`、`order-channel-settled`、`order-listen-started`（事件幂等） |
| 6 | 退款回调 | 退款成功（部分或全额）调 `order-refund`，guide-hub 冻结并整单撤销一/二级佣金 |
| 7 | 邀请码入口落地页 | 分享/二维码指向小程序首页（`pages/home/index`），scene 带 `i=邀请码`；游客自行搜索景区 |
| 8 | **全员分享带码** | **每个用户**的分享 path 都带自己的邀请码（`onShareAppMessage` path 加 `?i=邀请码`）——全员分享即拉新（原来只有导游） |
| 9 | **支付下单加分账标记** | 小程序支付下单参数加 `settle_info.settle_flag=1`（微信支付分账必填，**不加此参数的订单永远无法分账**） |

## 2. 听着游后端改动

| # | 改动 | 说明 |
|---|---|---|
| 1 | 转发服务 | 新增 `/promo/*` 内部接口转发至 guide-hub integration 接口，统一持有 API Key；小程序端不接触 guide-hub |
| 2 | 用户身份映射 | 注册时调 `user-registered` 带 `openid`（guide-hub 建立 user→openId 映射，分账接收方依据） |
| 3 | 邀请码管理 | 用户登录后可查询自己的邀请码（guide-hub `GET /api/guide/me` 返回 `inviteCode`），分享/二维码均使用此码 |
| 4 | 订单事件补发机制 | 支付/退款/权益/渠道结算/收听五类事件建议落本地 outbox 表后转发，避免回调重试丢失（guide-hub 侧 order-paid 幂等，可安全重发） |

## 3. 上线顺序

1. guide-hub 部署（验收 `pnpm acceptance` 全绿）
2. 听着游后端转发接口 + 小程序 scene 解析/全员分享带码发版
3. 验证：内部账号扫码 → 注册 → 支付一分钱测试单 → guide-hub 后台出现一/二级佣金 → 退款走一遍回退
4. 跑 guide-hub 验收脚本确认资金链路

## 4. 明确不做（本期边界）

- 导游制作讲解（theme）的内容收入分成：订单类型预留，规则待定，暂不计佣
- 分账模式：当前为 mock 适配器，接入微信支付分账需商户号开通+证书密钥，替换 `src/domain/profitSharingAdapter.ts`
- 导游端登录方式：首期为运营建档 + 初始密码，后续可升级公众号网页授权
