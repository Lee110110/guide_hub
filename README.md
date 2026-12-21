# guide-hub · 听着游分佣管理应用

独立于听着游小程序（gazeguide-miniapp）的分佣体系应用：

- **运营后台**（PC）：分佣用户（身份/角色/双码/账号/合作状态）、角色与规则管理、申请审批、归属查询、订单与售后、佣金与分账、数据导出
- **分佣工作台**（手机 H5）：钱包、双码手卡、分佣身份（申请/升级）、推广效果、订单佣金、合作规则、问题反馈
- **服务端**（Node + Express + SQLite）：三级身份、双码绑定、角色规则驱动的佣金计算、微信支付分账状态机，以及供听着游后端调用的 integration 接口

## 快速开始

```bash
pnpm install          # 安装依赖（workspace：server / admin / guide）
pnpm seed             # 初始化数据库 + 演示数据（重置：pnpm seed --force）
pnpm dev:server       # 服务端 http://localhost:7100
pnpm dev:admin        # 运营后台 http://localhost:7101（admin/admin123）
pnpm dev:guide        # 分佣工作台 http://localhost:7102（见 seed 输出账号）
pnpm acceptance       # B01–B13 验收自测（对临时库跑真实 HTTP，全绿即通过）
```

> `pnpm seed` 会打印演示账号：后台 admin/admin123 等；工作台张伟 13800000001/hp5uuhh78u（一级金牌）、李婷 13800000002/lt123456（二级）。

## 局域网访问（手机/其他电脑演示）

两个前端已配置 `host: true`（绑定 0.0.0.0），同一局域网设备可直接访问。查本机 IP：`ipconfig` 的 IPv4 地址（如 10.10.61.186）：

- 运营后台：`http://<本机IP>:7101`
- 分佣工作台：`http://<本机IP>:7102`（手机连同一 WiFi，微信内打开即真实使用场景）
- API：`http://<本机IP>:7100/healthz`

若其他设备无法连接，以**管理员**身份运行一条防火墙放行命令：

```powershell
netsh advfirewall firewall add rule name="guide-hub LAN 7100-7102" dir=in action=allow protocol=TCP localport=7100-7102
```

注意：本机 IP 若为 DHCP 分配可能变化，连不上时重新 `ipconfig` 确认。

## 核心规则（实现于 src/domain/）

- **身份**：申请制三级——普通用户（不计佣）→ 二级（扫一级邀请码自动成为）→ 一级（工作台申请 + 后台审批）；二级累计有效订单达阈值（默认 500，可配）可申请升级
- **双码**：物料码（每人一个，买家扫码建立购买归属，锁客期默认 90 天到期自动失效）+ 邀请码（招募二级下线，永久，仅管理员可解绑）
- **佣金**：用户 → 角色 → 绑定规则 → 一级/二级比例（bps）；一单最多两条（-L1 归属人 / -L2 归属人的上级），每条独立按受益人角色解析；下单时快照比例与角色；归属人/上级合作暂停或终止不计佣
- **结算**：支付成功记待结算；等待期（7 天）+ 权益开通 + 渠道结算 + 无处理中售后 → 自动发起微信支付分账（接收方 = 受益用户小程序注册 openId）
- **退款**：登记即冻结；退款成功（部分或全额）整单佣金撤销、不计有效成交；已分账部分走分账回退，回退失败形成**待抵扣**，后续新收益 FIFO 优先抵扣
- **资金池不变量**：一切变动新增流水，人工调整也走新流水，可随时由流水重算核对

## 目录结构

```
apps/
  server/            # 服务端（领域层 domain/ + 路由 routes/）
    src/
      schema.sql     # 全部表结构（金额一律为分）
      domain/        # accounts / bindings / distributors / orders / commissions / afterSales / stats
      routes/        # admin / guide / integration
      seed.ts        # 种子数据（含演示全流程）
      acceptance.ts  # B01–B13 验收脚本
  admin/            # 运营后台（Vite + React + AntD）
  guide/             # 分佣工作台（Vite + React + antd-mobile）
docs/
  产品需求文档.md         # 产品基线与实现对照（v2.0）
  api-contract.md        # 完整接口契约（v2）
  miniapp-integration.md # 听着游小程序/后端对接清单（双码契约）
  分佣体系升级方案.md     # 本次重构方案 + 实施修订记录
```

## 分账适配器

当前为 mock（订单号控制标记触发成功/失败/结果不明，见 api-contract.md 附录）。接入微信支付分账后，替换 `apps/server/src/domain/profitSharingAdapter.ts` 的 wechat 实现；商户号开通、分账上限（当前业务比例合计 ≤ 10%）、证书密钥需支付侧确认。

## 配置

复制 `.env.example` 为 `.env`：端口、JWT 密钥（留空自动生成持久化）、听着游对接 API Key、手卡落地链接前缀（`?m=` 物料码 / `?i=` 邀请码）、分账适配器模式。
