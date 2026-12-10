# 听着游小程序 / 后端对接清单（导游推广归属链路）

> 前提：guide-hub 已部署，`INTEGRATION_API_KEY` 已配置。听着游后端新增对 guide-hub 的服务端调用（游客小程序端不直接访问 guide-hub）。

## 1. 小程序端改动（gazeguide-miniapp）

| # | 改动 | 说明 |
|---|---|---|
| 1 | 启动参数解析导游码 | `app.tsx` 的 `useLaunch/useDidShow` 中解析 `options.query.scene`（小程序码 `wxacode.getUnlimited`，scene 形如 `g=k3f9q2`）。现全代码无 scene 解析；现有 `channel.ts` 仅处理普通 query 参数，可复用其存储位置但**归属必须以服务端为准** |
| 2 | 扫码上报 | 解析到导游码后调听着游后端新接口 `POST /promo/scan`，由后端转发 guide-hub `POST /api/integration/scan`（`code`, `visitorId`）。visitorId 使用埋点方案的匿名 `user_id`（未注册也能报） |
| 3 | 注册建立绑定 | 手机号登录成功后（`usePhoneLogin`），后端在用户创建/登录成功时调 guide-hub `POST /api/integration/bind`（`userId`=听着游用户内部编号，`visitorId`=本地匿名 ID，后端可查 `wx.login` 的 openId 归属）；**同一次注册再调 `POST /api/integration/user-registered`**（`userId`、`visitorId`），注册作为独立指标与扫码、绑定分开统计（幂等，一人一次） |
| 4 | 支付回调计佣 | 听着游支付成功回调中调 guide-hub `POST /api/integration/order-paid`，携带 `orderNo/userId/orderType(base|membership)/goodsName/scenicName/paidFen(实付分)/channel`。**paidFen 必须是扣优惠后的实付** |
| 5 | 权益开通/渠道结算/收听 | 分别调 `order-benefit-opened`、`order-channel-settled`、`order-listen-started`（事件幂等） |
| 6 | 退款回调 | 退款成功（部分或全额）调 `order-refund`，guide-hub 冻结并整单撤销佣金 |
| 7 | 导游码入口落地页 | 手卡二维码指向小程序首页（`pages/home/index`），scene 带 `g=码`；游客自行搜索景区——不需要落到具体景区页 |

## 2. 听着游后端改动

| # | 改动 | 说明 |
|---|---|---|
| 1 | 转发服务 | 新增 `/promo/*` 内部接口转发至 guide-hub integration 接口，统一持有 API Key；小程序端不接触 guide-hub |
| 2 | 归属数据缓存（可选） | `bind` 返回绑定结果后，可在听着游用户表记录 `guide_id`，便于风控与自购识别（guide-hub 侧已按 platform_user_id 识别导游自购） |
| 3 | 订单事件补发机制 | 支付/退款/权益/渠道结算/收听五类事件建议落本地 outbox 表后转发，避免回调重试丢失（guide-hub 侧 order-paid 幂等，可安全重发） |
| 4 | 老数据回溯（可选） | 如需为已绑定导游补历史订单，可按 order-paid 幂等特性批量补发 |

## 3. 上线顺序

1. guide-hub 部署 + 运营建档（拿到导游码，手卡印刷）
2. 听着游后端转发接口 + 小程序 scene 解析发版
3. 验证：内部账号扫码 → 注册 → 支付一分钱测试单 → guide-hub 后台出现订单佣金 → 退款走一遍扣回
4. 跑 guide-hub 验收脚本 `pnpm acceptance`（A01–A11）确认资金链路

## 4. 明确不做（本期边界）

- 导游制作讲解（theme）的内容收入分成：订单类型预留，规则待定，暂不计佣
- 提现到微信零钱：当前为 mock 打款适配器，接入微信商家转账到零钱需先确认资质/限额/到账时效，替换 `src/domain/transferAdapter.ts`
- 导游端登录方式：首期为运营建档 + 初始密码，后续可升级公众号网页授权
