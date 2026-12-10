# guide-hub · 听着游导游合作管理与分成应用

独立于听着游小程序（gazeguide-miniapp）的导游推广体系应用：

- **运营后台**（PC）：导游档案、合作状态、二维码与手卡、归属查询、收益规则、订单与售后、佣金与提现、数据导出
- **导游工作台**（手机 H5）：钱包、我的手卡、推广效果、订单佣金、提现、合作规则、问题反馈
- **服务端**（Node + Express + SQLite）：归属绑定、佣金状态机、退款扣回、提现与对账，以及供听着游后端调用的 integration 接口

## 快速开始

```bash
pnpm install          # 安装依赖（workspace：server / admin / guide）
pnpm seed             # 初始化数据库 + 演示数据（重置：pnpm seed --force）
pnpm dev:server       # 服务端 http://localhost:7100
pnpm dev:admin        # 运营后台 http://localhost:7101（admin/admin123）
pnpm dev:guide        # 导游工作台 http://localhost:7102（见 seed 输出的导游账号）
pnpm acceptance       # A01–A11 验收自测（对临时库跑真实 HTTP，全绿即通过）
```

> `pnpm seed` 会打印演示账号与导游初始密码（仅创建时返回一次，请妥善保存）。

## 局域网访问（手机/其他电脑演示）

两个前端已配置 `host: true`（绑定 0.0.0.0），同一局域网设备可直接访问。查本机 IP：`ipconfig` 的 IPv4 地址（如 10.10.61.186）：

- 运营后台：`http://<本机IP>:7101`
- 导游工作台：`http://<本机IP>:7102`（手机连同一 WiFi，微信内打开即真实使用场景）
- API：`http://<本机IP>:7100/healthz`

若其他设备无法连接，以**管理员**身份运行一条防火墙放行命令：

```powershell
netsh advfirewall firewall add rule name="guide-hub LAN 7100-7102" dir=in action=allow protocol=TCP localport=7100-7102
```

注意：本机 IP 若为 DHCP 分配可能变化，连不上时重新 `ipconfig` 确认。

## 核心规则（实现于 src/domain/）

- **佣金** = 实付分 × 规则比例（默认 30%），四舍五入到分；下单时快照商品/实付/比例/规则版本
- **归属**：首次有效来源为准，未注册游客扫码先落访客来源，注册时正式绑定；不可覆盖、不可删除，全程留痕
- **结算**：支付成功记待结算；等待期（默认 7 天）+ 权益开通 + 渠道结算 + 无处理中售后 + 无风险冻结 → 转可提现
- **退款**：登记即冻结；退款成功（部分或全额）整单佣金撤销、不计有效成交；按资金实际位置扣回（待结算/可提现/提现占用/已打款），已打款部分形成**待抵扣**，后续新收益优先抵扣（FIFO 逐单留痕）
- **提现**：满 10 元全额申请，提交即占用；审核 → 打款 → 查询真实结果；成功扣减、明确失败释放、结果不明不自动退回（人工核验）；支付请求号防重复发款
- **资金池不变量**：`occupied == Σ进行中提现金额`；`pending_deduct == Σ佣金单 deduct_left`；一切变动新增流水，人工调整也走新流水，可随时由流水重算核对

## 目录结构

```
apps/
  server/            # 服务端（领域层 domain/ + 路由 routes/）
    src/
      schema.sql     # 全部表结构（金额一律为分）
      domain/        # guides / bindings / orders / commissions / afterSales / withdrawals / stats
      routes/        # admin / guide / integration
      seed.ts        # 种子数据（含演示全流程）
      acceptance.ts  # A01–A11 验收脚本
  admin/            # 运营后台（Vite + React + AntD）
  guide/             # 导游工作台（Vite + React + antd-mobile）
docs/
  api-contract.md        # 完整接口契约
  miniapp-integration.md # 听着游小程序/后端对接清单
```

## 打款适配器

当前为 mock（备注标记触发成功/失败/结果不明，见 api-contract.md 附录）。接入微信商家转账到零钱后，替换 `apps/server/src/domain/transferAdapter.ts` 的 wechat 实现；资质、限额、到账时效需支付侧确认。

## 配置

复制 `.env.example` 为 `.env`：端口、JWT 密钥（留空自动生成持久化）、听着游对接 API Key、手卡落地链接前缀、打款适配器模式。
