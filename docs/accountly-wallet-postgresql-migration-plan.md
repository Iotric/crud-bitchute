# Accountly 钱包认证与独立后端 PostgreSQL 改造方案及工作计划

> 文档状态：实施基准草案
> 编制日期：2026-12-15
> 适用项目：`crud-bitchute`（产品名 Accountly）
> 参考项目：`walletlogin`
> 估算口径：1 名熟悉 Node.js、React/Next.js、PostgreSQL 的全栈工程师；人日为工程估算，不等同于日历承诺。

---

## 1. 文档目的

本方案用于指导以下改造的设计、开发、测试、部署和验收：

1. 保留 Accountly 现有前台页面、视觉组件、用户资料及首次引导流程。
2. 将 `walletlogin` 的钱包连接、SIWE 挑战、验签、注册、登录、防重放、取消、幂等和会话轮换等后端逻辑迁移到 Accountly。
3. 同时保留邮箱密码注册和登录，使两种认证方式进入同一个 Accountly 用户体系。
4. 将后端迁移到独立服务器长期运行，不再依赖 Vercel Express Service。
5. 将 MongoDB/Mongoose 和 PoC SQLite 数据访问统一替换为 PostgreSQL。
6. 将平台登录态统一为 PostgreSQL 持久化的服务端会话和 HttpOnly Cookie，不再把平台 JWT 存入 `localStorage`。

本文既是技术设计，也是实施和验收的工作分解基准。若实际实现与本文存在偏差，应在开发前更新对应决策、接口和验收标准。

---

## 2. 现状与主要差异

### 2.1 Accountly 当前实现

- 前端：Next.js App Router、React、Tailwind。
- 后端：Express、Mongoose、MongoDB。
- 认证：邮箱密码注册和登录，bcrypt 保存密码散列。
- 登录态：JWT 存入浏览器 `localStorage`，通过 `Authorization: Bearer` 发送。
- 用户字段：`name`、`username`、`email`、`password` 均为必填。
- 业务功能：注册、登录、首次引导、资料查看和编辑、修改密码、注销账户。
- 部署：本地由 Next.js 代理 `/api`；原 Vercel 配置将前端和 Express 作为两个服务路由。

### 2.2 walletlogin 当前实现

- Reown AppKit 接入 WalletConnect，Ethers 负责账户读取和消息签名。
- 当前仅支持 EVM 普通账户及 Sepolia，链 ID 为 `11155111`。
- 后端通过 SIWE 消息验证钱包控制权，认证不发送交易、不消耗 Gas。
- 挑战绑定匿名预会话、注册／登录意图和过期时间，最终认证时一次性消费。
- 最终注册和登录要求幂等键，并检查请求摘要。
- 注册分为验签查重和确认建号两步；登录验签成功后直接建立会话。
- 使用 SQLite 保存用户、挑战、会话、幂等记录和管理日志。
- 使用 HttpOnly Cookie 和服务端会话，认证成功后轮换会话及 CSRF。
- 支持用户状态检查、退出、管理员登录、用户启停和删除。
- 地址当前按明文存储，AFHE、Solana、合约钱包和双因素不属于现有 PoC 实现。

### 2.3 必须解决的冲突

| 冲突 | 当前差异 | 改造决策 |
|---|---|---|
| 用户模型 | Accountly 强制邮箱和密码；钱包用户可能两者都没有 | 邮箱、密码散列改为可空；新增钱包绑定表 |
| 登录凭证 | JWT/localStorage 与 Cookie/Session 并存 | 统一为服务端 Session + HttpOnly Cookie |
| 数据库 | MongoDB 与 SQLite 两套模型 | 统一 PostgreSQL，使用 Prisma 管理 |
| 部署 | Vercel Service 与独立 Node 服务 | 前端与后端分离，后端独立部署 |
| 跨域 | 当前主要依赖同源代理 | 明确 CORS、Cookie、Origin、CSRF 配置 |
| 改密与注销 | 都依赖当前密码 | 为无密码钱包用户增加安全的钱包再认证流程 |
| 钱包与平台状态 | 钱包连接不等于平台登录 | 前端分离钱包连接状态和 Accountly 登录状态 |

---

## 3. 改造目标与范围

### 3.1 首期目标

1. 邮箱密码注册、登录能力保持可用。
2. 用户可通过 WalletConnect 连接钱包并使用 SIWE 注册、登录。
3. 同一钱包身份只能绑定一个 Accountly 用户。
4. 钱包注册成功后自动建立平台会话，并进入现有 onboarding。
5. 已绑定钱包登录后进入同一个 `users.id` 对应账户。
6. 邮箱和钱包认证共用会话、用户状态、资料及权限逻辑。
7. 所有持久化数据统一存入 PostgreSQL。
8. 后端可在一台独立 Linux 服务器或等价容器环境中运行。
9. 前台继续复用 Accountly 页面、卡片、输入框、按钮、提示和路由守卫。
10. 管理员可查询、停用、恢复和删除用户；管理 UI 可沿用 PoC 思路，但不作为首期前台美化范围。

### 3.2 非首期范围

- AFHE 密文身份、密态检索及内部密文认证服务。
- Solana/SIWS、合约钱包/EIP-1271。
- 钱包绑定、多钱包管理和账号合并界面；数据模型预留能力。
- 邮箱验证、找回密码、双因素认证。
- 将现有业务从 Accountly 用户模型迁入真实 BitChute ORM。
- 高可用多节点、读写分离和异地容灾；架构不得妨碍后续扩展。

---

## 4. 总体技术决策

### 4.1 决策清单

| 编号 | 决策 |
|---|---|
| D-01 | `users.id` 是唯一业务用户标识，钱包地址不作为业务主键或外键 |
| D-02 | 钱包是认证方式，不与平台登录状态混为一谈 |
| D-03 | 使用独立 `wallet_bindings` 表，为用户未来绑定多个钱包预留结构 |
| D-04 | 邮箱密码与钱包认证统一使用 PostgreSQL 服务端会话 |
| D-05 | 平台认证 Cookie 使用 HttpOnly；生产环境使用 HTTPS 和 Secure |
| D-06 | 所有认证及账户写请求校验 Origin 和 CSRF；CORS 不替代 CSRF |
| D-07 | SIWE 挑战有效期 5 分钟，最终认证原子消费，取消或成功后不可再次使用 |
| D-08 | 注册和登录使用幂等键；同键同请求可重试，同键异请求返回 409 |
| D-09 | Prisma 负责 Schema、迁移和事务；禁止在业务代码中拼接不受控 SQL |
| D-10 | 注册事务内完成用户、钱包绑定、挑战消费及幂等结果写入 |
| D-11 | 前端通过 `/api/users/me` 判断平台登录状态，不再依据本地令牌猜测 |
| D-12 | 生产日志不得记录密码、签名、Cookie、CSRF、会话密钥和完整认证请求体 |

### 4.2 目标架构

```text
用户浏览器
  │
  ├── Accountly 前端
  │     ├── 邮箱密码注册/登录页面
  │     ├── 钱包注册/登录组件
  │     ├── onboarding、资料、改密、注销页面
  │     └── AuthContext + API Client + WalletAuth Service
  │
  └── HTTPS
        ↓
独立后端服务器
  ├── Nginx/Caddy：TLS、反向代理、请求大小和基础访问日志
  ├── Node.js/Express
  │     ├── 配置与预会话
  │     ├── 邮箱密码认证
  │     ├── SIWE 钱包认证
  │     ├── 会话、Origin、CSRF、限流
  │     ├── 用户资料、密码和注销
  │     └── 管理接口
  ↓
PostgreSQL
  ├── users / wallet_bindings
  ├── auth_challenges / auth_requests
  ├── sessions
  └── audit_logs
```

推荐公开地址：

```text
FRONTEND_ORIGIN=https://app.example.com
API_ORIGIN=https://api.example.com
```

PostgreSQL 仅允许后端服务器或受控内网访问，不向浏览器开放。

---

## 5. 目标目录与文件改造

### 5.1 后端建议结构

```text
server/
├── prisma/
│   ├── schema.prisma
│   └── migrations/
├── index.js                 # 独立服务入口
├── app.js                   # Express 中间件和路由装配
├── config.js                # 环境变量读取与启动校验
├── lib/
│   ├── prisma.js            # Prisma Client 单例
│   ├── password.js          # bcrypt 散列与校验
│   ├── session.js           # express-session 与 PostgreSQL Store
│   └── errors.js            # 统一业务错误
├── middleware/
│   ├── auth.js              # 用户会话和 active 状态检查
│   ├── admin.js             # 管理员权限检查
│   ├── origin-csrf.js       # Origin 与 CSRF
│   └── rate-limit.js        # 分接口限流
├── routes/
│   ├── auth.js              # 邮箱注册、登录、统一退出
│   ├── wallet-auth.js       # 钱包挑战、验签、注册、登录
│   ├── users.js             # 当前用户资料、密码、注销
│   └── admin.js             # 用户管理
├── services/
│   ├── user-service.js
│   ├── wallet-auth-service.js
│   └── audit-service.js
└── test/
    ├── auth.integration.test.js
    ├── wallet-auth.integration.test.js
    └── security.integration.test.js
```

### 5.2 现有后端文件处理

| 现有文件 | 处理方式 |
|---|---|
| `server/config.js` | 重写配置项，增加 PostgreSQL、公开 Origin、Cookie、代理等配置 |
| `server/db.js` | 删除 Mongoose 连接，改为 Prisma Client 生命周期管理 |
| `server/models/User.js` | 数据定义迁入 Prisma；密码散列移到显式服务方法 |
| `server/middleware/auth.js` | 从 JWT 验证改为会话验证，并逐请求检查用户状态 |
| `server/routes/auth.js` | 保留邮箱认证业务，改为 PostgreSQL 和 Cookie 会话 |
| `server/routes/users.js` | 保留资料业务，增加无密码账户处理 |
| `server/utils.js` | JWT 签发逻辑删除；通用错误和重复值处理按 Prisma 重写 |
| `server/validate.js` | 保留规则，补充密码可空模型的服务层校验 |
| `server/app.js` | 增加 CORS、会话、CSRF、健康检查及统一错误映射 |

### 5.3 前端建议新增或调整

```text
client/
├── lib/
│   ├── api.js               # API Base URL、credentials、CSRF、错误处理
│   ├── AuthContext.js       # 不再保存 token；统一用户和会话状态
│   └── walletAuth.js        # AppKit 初始化、连接、挑战、签名和提交
├── components/
│   └── WalletAuthPanel.js   # 复用现有按钮、卡片和状态样式
├── app/signup/page.js       # 邮箱注册 + 钱包注册
├── app/login/page.js        # 邮箱登录 + 钱包登录
├── app/profile/password/page.js
└── app/profile/page.js      # 注销方式及可选钱包信息
```

开始修改 Next.js 代码前，应先阅读项目安装的 Next.js 版本随包文档，遵循当前版本的 App Router 和客户端组件约束。AppKit 只能在客户端初始化，不应在服务端渲染阶段访问浏览器对象。

---

## 6. PostgreSQL 数据设计

以下为逻辑模型，最终字段类型和默认值以 Prisma Schema 为准。

### 6.1 `users`

| 字段 | 类型/约束 | 说明 |
|---|---|---|
| `id` | UUID，主键 | 系统生成，所有业务关系统一使用 |
| `name` | varchar(50)，非空 | 钱包注册可暂用 `Wallet User` |
| `username` | varchar(20)，非空，唯一 | 统一小写；邮箱用户填写，钱包用户系统生成 |
| `email` | varchar(320)，可空，唯一 | 统一小写；多个钱包用户可同时为 NULL |
| `password_hash` | text，可空 | 仅保存 bcrypt 散列；纯钱包用户为 NULL |
| `avatar_url` | text，非空，默认空串 | 仅允许 HTTP(S) URL |
| `bio` | varchar(300)，非空，默认空串 | 保留现有规则 |
| `country` | varchar(100)，非空，默认空串 | 保留国家列表校验 |
| `onboarded` | boolean，默认 false | 控制首次引导 |
| `status` | enum，默认 active | `active` / `disabled` |
| `legacy_mongo_id` | varchar(24)，可空，唯一 | 数据迁移对账使用，稳定后可删除 |
| `created_at` | timestamptz | 创建时间 |
| `updated_at` | timestamptz | 更新时间 |
| `last_login_at` | timestamptz，可空 | 最近一次成功认证时间 |

索引与约束：

- `username` 唯一索引。
- `email` 唯一索引，允许 NULL。
- `status` 普通索引，用于管理查询。
- `created_at` 索引，用于管理列表排序。
- 钱包用户名必须符合现有 3–20 位规则；生成随机 `wc_` 前缀用户名，发生碰撞时重试，不能直接拼接超出长度限制的完整 UUID。

### 6.2 `wallet_bindings`

| 字段 | 类型/约束 | 说明 |
|---|---|---|
| `id` | UUID，主键 | 绑定记录 ID |
| `user_id` | UUID，外键 | 关联 `users.id` |
| `namespace` | text | 当前为 `eip155` |
| `chain_id` | text | 当前为 `11155111`，字符串类型便于未来扩展 CAIP 链 |
| `normalized_address` | text | EVM 地址转小写后存储 |
| `status` | enum，默认 active | 停用绑定不释放钱包归属 |
| `created_at` | timestamptz | 绑定时间 |
| `updated_at` | timestamptz | 更新时间 |

约束：

- 唯一索引：`(namespace, chain_id, normalized_address)`。
- 外键：`user_id → users.id`。
- 用户删除时按业务事务显式删除绑定；不建议无条件依赖级联删除。
- 查询索引：`(user_id, status)`。
- 地址规范化必须由链适配逻辑执行，不能对所有未来链统一转小写。

### 6.3 `auth_challenges`

| 字段 | 类型/约束 | 说明 |
|---|---|---|
| `id` | UUID，主键 | 挑战 ID |
| `pre_session_id` | text，索引 | 绑定匿名预会话或已登录会话 |
| `user_id` | UUID，可空，外键 | 再认证挑战绑定当前用户；注册/登录挑战为空 |
| `intent` | enum | `register` / `login` / `reauthenticate` |
| `message` | text | 后端生成并保存的完整 SIWE 消息 |
| `nonce` | text | 同时独立保存，便于审计和检查 |
| `expires_at` | timestamptz，索引 | 签发后 5 分钟 |
| `used_at` | timestamptz，可空 | 非空表示已消费或取消 |
| `created_at` | timestamptz | 创建时间 |

约束与处理：

- 最终验签使用数据库保存的消息，而不是客户端重新提交的消息。
- 认证时必须匹配 `id`、`pre_session_id`、`intent`、有效期和未使用状态。
- 消费采用原子条件更新；受影响行数不为 1 即视为失败。
- 通过定时任务清理已过期且长期无用途的挑战，不依赖数据库 TTL 特性。

### 6.4 `auth_requests`

| 字段 | 类型/约束 | 说明 |
|---|---|---|
| `pre_session_id` | text | 匿名预会话 ID |
| `idempotency_key` | varchar(100) | 客户端本次认证生成的 UUID |
| `request_digest` | char(64) | 规范化请求体 SHA-256 |
| `response_result` | jsonb | 已提交的认证结果 |
| `created_at` | timestamptz | 创建时间 |

约束：

- 主键或唯一约束：`(pre_session_id, idempotency_key)`。
- 同键同摘要返回已保存结果；同键不同摘要返回 HTTP 409。
- 认证成功轮换会话后，不能假设旧预会话的幂等结果可在新会话下恢复。
- 客户端丢失最终认证响应时，先查询 `/api/users/me`，再决定是否申请新挑战。

### 6.5 `sessions`

| 字段 | 类型/约束 | 说明 |
|---|---|---|
| `sid` | text，主键 | 服务端随机会话 ID |
| `data` | jsonb | `userId`、`admin`、`csrf`、认证方式和时间等 |
| `expires_at` | timestamptz，索引 | 默认 1 小时 |

要求：

- 登录、管理员认证成功必须轮换 SID。
- 退出必须删除服务端记录并清除 Cookie。
- Cookie 不保存可信权限；每次管理请求仍以服务端 Session 数据为准。
- 用户停用后，现有会话在下一次受保护请求时被拒绝。
- 用户删除时清理关联用户会话、挑战和幂等数据。

### 6.6 `audit_logs`

记录管理员操作和必要安全事件：

- `id`
- `actor_type`
- `actor_id`
- `target_user_id`
- `action`
- `metadata`（jsonb，禁止敏感值）
- `created_at`

---

## 7. 后端详细设计

### 7.1 启动和配置

独立后端启动时校验：

- `DATABASE_URL`
- `SESSION_SECRET`
- `FRONTEND_ORIGIN`
- `API_ORIGIN`
- `ADMIN_PASSWORD`（启用管理入口时必填）
- `PORT`
- `TRUST_PROXY`
- Cookie 名称、SameSite、Secure 和可选 Domain 配置

`SESSION_SECRET` 必须使用稳定的高熵随机值并安全保存，不能使用每次启动随机生成的默认值，否则重启会导致所有会话失效。

健康检查分为：

- 存活检查：Node 进程可响应。
- 就绪检查：数据库可连接且必要 Schema 可用。

### 7.2 会话和 Cookie

建议会话数据至少包含：

```json
{
  "userId": "可选，平台用户 UUID",
  "admin": false,
  "csrf": "随机 CSRF",
  "authMethod": "password | wallet | admin | null",
  "authenticatedAt": "认证时间",
  "walletReauthenticatedAt": "可选，钱包再认证时间"
}
```

要求：

- `GET /api/auth/config` 创建匿名预会话并返回 CSRF。
- 匿名状态不代表已登录。
- 登录成功后调用 `regenerate`，再写入用户 ID 和新 CSRF。
- Cookie 设置 HttpOnly；生产 HTTPS 设置 Secure。
- 跨站部署时使用与浏览器兼容的 SameSite 配置，通常需要 `SameSite=None; Secure`。
- 同站子域名或同源反向代理部署时，可使用更严格策略，但必须通过真实浏览器验证。
- 反向代理后正确配置 `trust proxy` 和限流 IP 来源。

### 7.3 Origin、CORS 和 CSRF

- CORS 仅允许明确的 `FRONTEND_ORIGIN`，并允许 credentials。
- 所有认证、资料、密码、注销、退出和管理写请求校验 Origin。
- 写请求同时校验 `x-csrf-token` 与当前 Session 中的 CSRF。
- CORS 预检请求由 CORS 中间件正确处理，不误判为业务写请求。
- 所有认证响应设置 `Cache-Control: no-store`。
- CSRF 在登录、管理员认证和会话轮换后更新，前端重新获取。

### 7.4 邮箱注册

流程：

1. 前端取得预会话和 CSRF。
2. 校验姓名、用户名、邮箱、密码及确认密码。
3. 后端校验 Origin、CSRF 和输入。
4. 邮箱、用户名统一 trim 和小写。
5. 在事务中检查并创建用户；密码使用 bcrypt 散列。
6. 唯一约束处理并发冲突，返回字段级 409。
7. 默认 `onboarded=false`、`status=active`。
8. 轮换会话，写入 `userId`，返回 `{ user }`，不返回 token。
9. 前端更新 `AuthContext`，进入 onboarding。

### 7.5 邮箱登录

1. 按小写邮箱查询用户。
2. 用户不存在、无密码散列或密码错误时，不泄露多余账户信息。
3. 无密码钱包账户可提示使用钱包登录，但外部错误文案应避免形成批量账户枚举能力。
4. 用户不是 `active` 时拒绝登录。
5. 更新 `last_login_at`，轮换会话并返回 `{ user }`。
6. 前端按 `onboarded` 跳转。

### 7.6 钱包注册

#### 第一步：连接和准备签名

1. 用户选择“钱包注册”。
2. 前端初始化或打开 AppKit，连接 WalletConnect。
3. 检查命名空间、Sepolia 链和地址。
4. 获取预会话和 CSRF。
5. `POST /api/wallet-auth/challenges`，提交 `intent=register`、链 ID 和地址。
6. 后端生成包含 domain、URI、地址、链、nonce、签发和过期时间的 SIWE 消息。
7. 前端调用 `signMessage(challenge.message)`。
8. 保存本次注册草稿：挑战 ID、签名、幂等键、attempt 标识。

#### 第二步：验签查重

1. `POST /api/wallet-auth/verify-registration`。
2. 后端检查 Origin、CSRF、预会话、挑战意图、时效和状态。
3. 验证 SIWE 签名、域名和 nonce。
4. 从已验签消息读取地址和链，查询钱包绑定。
5. 已存在绑定时提示切换登录，不自动改走登录接口。
6. 不存在时返回 `canRegister=true`；本步骤不创建用户、不消费挑战。

#### 第三步：确认注册

1. 用户点击完成注册。
2. `POST /api/wallet-auth/register`，提交挑战 ID、签名和幂等键。
3. 后端再次验签，防止只依赖查重结果。
4. 开启数据库事务：原子锁定/消费挑战、重新查绑定、创建用户、创建绑定、写幂等结果。
5. 用户名由系统生成并处理唯一冲突；邮箱和密码散列为 NULL。
6. 提交事务后轮换会话并保存。
7. 返回 `{ user, wallet }`；前端刷新 CSRF 并查询 `/api/users/me`。
8. 进入现有 onboarding。

若会话创建失败，接口必须返回明确错误；客户端不得仅凭钱包签名成功判定注册登录成功。

### 7.7 钱包登录

1. 使用独立 `intent=login` 挑战，不复用注册挑战。
2. 用户签署后端保存的原始 SIWE 消息。
3. `POST /api/wallet-auth/login`，携带挑战 ID、签名和幂等键。
4. 后端验签后按 `(namespace, chainId, normalizedAddress)` 查绑定。
5. 无绑定：提示先注册。
6. 绑定或用户停用：拒绝登录。
7. 在事务中再次检查挑战、更新 `last_login_at`、消费挑战、写幂等结果。
8. 轮换会话并关联 `users.id`。
9. 前端刷新 CSRF，调用 `/api/users/me`，再按 onboarding 状态跳转。
10. 请求参数中的任何 `userId` 均不得影响登录目标。

### 7.8 取消和状态竞争

以下行为必须递增前端 `attempt`、清空认证草稿并尽力取消挑战：

- 切换钱包账户。
- 切换网络。
- 切换注册/登录模式。
- 用户主动取消。
- 开始新的认证尝试。

所有异步响应提交界面前必须检查 attempt；旧响应不得覆盖新钱包或新流程状态。挑战取消接口只能取消属于当前预会话的挑战。

### 7.9 当前用户、退出和停用

- `GET /api/users/me`：从 Session 取用户 ID，再查询用户和有效状态。
- `GET /api/protected`：保留 walletlogin 的服务端验证演示能力，可作为集成检查接口。
- `POST /api/auth/logout`：销毁会话、清除 Cookie；前端清空用户状态。
- 停用用户：管理操作立即写库；现有会话在下一次请求时失效。
- 删除用户：清理绑定、会话和相关认证数据，记录审计日志。

### 7.10 设置/修改密码

- 有密码账户：沿用“当前密码 + 新密码 + 确认密码”。
- 无密码钱包账户：页面显示“设置密码”，不伪造当前密码校验。
- 初次设置密码必须要求有效钱包会话及近期 SIWE 再认证，避免仅凭被盗会话添加新登录方式。
- 新密码至少 8 个字符，服务层显式执行 bcrypt。
- 成功后保持当前会话；是否强制其他会话退出作为安全增强项单独评估。

### 7.11 钱包再认证与注销账户

钱包再认证规则：

- 已登录用户通过挑战接口申请 `intent=reauthenticate` 挑战；该挑战必须绑定当前用户 ID、当前会话和已绑定钱包。
- `POST /api/wallet-auth/reauthenticate` 验签后，必须确认签名钱包属于当前用户，不能认证成其他账户。
- 成功后原子消费挑战，轮换 SID 和 CSRF，保留原 `userId`，并写入 `walletReauthenticatedAt`。
- 再认证有效期为 10 分钟；设置初始密码和注销均需服务端检查该时间戳，前端不能自行声明已通过。

注销账户规则：

- 已设置密码：允许密码确认。
- 无密码钱包用户：要求上述近期 SIWE 再认证，不复用登录挑战。
- 同时支持两种方式的账户：可允许任一有效确认方式。
- 注销事务删除用户、钱包绑定、相关会话和认证数据。
- 前端成功后清空用户状态并返回首页。
- 若首期不实现敏感操作挑战，则必须暂缓“无密码用户注销”，不能跳过身份确认直接删除。

### 7.12 管理员

- 管理员密码来自服务端安全配置，不提供公开管理员注册。
- 使用常量时间比较和独立严格限流。
- 管理员认证成功轮换 Session，并清除普通用户身份，避免同一 Session 同时具有两种身份。
- 普通用户访问管理接口返回 403，匿名预会话返回 401。
- 用户列表默认最多 200 条；正式使用前应补充分页。
- 停用、恢复和删除均记录审计日志。

---

## 8. API 设计

统一约定：

- 写请求使用 JSON、Origin 校验和 `x-csrf-token`。
- 钱包最终注册/登录额外使用 `Idempotency-Key`。
- 登录接口成功返回用户对象，不返回平台 JWT。
- 未认证返回 401；已认证但无权限返回 403；字段冲突返回 409。

| 方法 | 路径 | 会话要求 | 用途 |
|---|---|---|---|
| GET | `/api/health/live` | 无 | 存活检查 |
| GET | `/api/health/ready` | 无 | 数据库就绪检查 |
| GET | `/api/auth/config` | 匿名预会话 | 获取 CSRF、链和钱包模式 |
| POST | `/api/auth/signup` | 预会话 | 邮箱注册并建立用户会话 |
| POST | `/api/auth/login` | 预会话 | 邮箱登录并建立用户会话 |
| POST | `/api/auth/logout` | 当前会话 | 销毁会话 |
| POST | `/api/wallet-auth/challenges` | 预会话或用户会话 | 创建注册、登录或当前用户再认证挑战 |
| POST | `/api/wallet-auth/challenges/:id/cancel` | 对应会话 | 取消属于当前会话的挑战 |
| POST | `/api/wallet-auth/verify-registration` | 预会话 | 验签查重，不建号、不消费 |
| POST | `/api/wallet-auth/register` | 预会话 | 验签、建号、绑定和登录 |
| POST | `/api/wallet-auth/login` | 预会话 | 验签并登录已有用户 |
| POST | `/api/wallet-auth/reauthenticate` | 用户会话 | 设置初始密码、注销等敏感操作再认证 |
| GET | `/api/users/me` | 用户会话 | 获取当前用户及可选钱包摘要 |
| PATCH | `/api/users/me` | 用户会话 | 修改允许的资料字段 |
| PATCH | `/api/users/me/password` | 用户会话 | 设置或修改密码 |
| DELETE | `/api/users/me` | 用户会话 | 密码或钱包再认证后注销 |
| GET | `/api/protected` | 用户会话 | 服务端身份验证演示 |
| POST | `/api/admin/login` | 预会话 | 管理员认证并轮换会话 |
| GET | `/api/admin/users` | 管理员 | 查询用户列表 |
| PATCH | `/api/admin/users/:id/status` | 管理员 | 停用或恢复用户 |
| DELETE | `/api/admin/users/:id` | 管理员 | 删除用户并清理关联状态 |

通用资料接口不得再允许客户端随意修改 `onboarded` 以外的内部字段；`status`、`password_hash`、钱包绑定和用户 ID 必须保持服务端控制。onboarding 的 `onboarded` 修改继续保留，其他内部状态使用专用接口。

---

## 9. 前端详细改造

### 9.1 API Client

`client/lib/api.js` 调整：

- 使用 `NEXT_PUBLIC_API_BASE_URL`，开发环境默认可走本地代理。
- 所有请求设置 `credentials: 'include'`。
- 删除 `Authorization: Bearer` 和 `localStorage token`。
- 写请求自动附加最新 CSRF。
- 保留统一错误消息和 `error.status`。
- 保留 `skipAuthRedirect`，用于启动恢复、当前密码错误和注销确认等场景。
- 处理 CSRF 失效：允许配置化刷新后重试一次，禁止无限重试。
- 网络错误后不得直接推断未登录。

### 9.2 AuthContext

状态建议：

```text
user             Accountly 用户或 null
loading          首次会话恢复中
authConfig       CSRF、支持链和模式
```

行为：

- 应用启动调用 `/api/users/me`；401 表示匿名，其他错误显示可重试状态。
- `login(user)` 只更新用户，不再接收 token。
- `logout()` 先调用后端退出，再清空用户并导航。
- 钱包连接状态不写入 `user`。
- `GuestOnly` 继续按 `onboarded` 分流。
- `ProtectedRoute` 继续负责页面体验，服务端仍是实际安全边界。

### 9.3 WalletAuth Service

封装以下能力：

- 客户端惰性初始化 AppKit。
- 打开钱包连接。
- 订阅账户和网络变化。
- 提取并规范化 EVM/Sepolia 身份。
- 获取配置、申请挑战、请求签名。
- 管理 registration/login draft、幂等键和 attempt。
- 取消挑战和清理旧状态。
- 提交查重、注册、登录和再认证。

不得把 walletlogin 的整页 HTML 和 PoC 管理界面复制到 Accountly。

### 9.4 注册和登录页面

- 使用现有 Card、Button、Input、Toast 和 Spinner。
- 增加“邮箱/钱包”选项卡或分隔区域，保持现有视觉语言。
- 邮箱表单保留即时校验。
- 钱包区域展示连接状态、地址、网络和当前认证步骤。
- 签名拒绝、链错误、未注册、已注册、停用、挑战过期均有明确提示。
- 认证按钮在忙时禁用，避免重复提交。
- 登录成功只依据服务端会话和 `/api/users/me`。

### 9.5 资料、密码和注销

- 个人资料展示可选的钱包缩略地址和链信息。
- 编辑资料继续通过 `/api/users/me`。
- 钱包用户可补充邮箱；邮箱唯一规则不变。
- 密码页面根据 `hasPassword` 切换设置/修改模式。
- 注销弹窗根据可用认证方式显示密码或钱包确认。
- onboarding 继续只负责头像、简介和完成状态。

---

## 10. MongoDB 到 PostgreSQL 数据迁移

若仅为新环境且无生产数据，可跳过 10.2–10.5，但仍需完成空库初始化和验证。

### 10.1 迁移原则

- 保留原用户的 bcrypt 密码散列，用户无需因数据库迁移重置密码。
- 原 JWT 会话不迁移，切换后要求重新登录。
- 原 Mongo `_id` 保存到 `legacy_mongo_id`，用于对账和问题定位。
- 新 PostgreSQL 用户主键使用 UUID；当前账户项目没有其他业务外键，若后续存在关联数据，必须使用 ID 映射同步迁移。
- 迁移前清洗邮箱和用户名大小写，并预先处理重复值。

### 10.2 迁移步骤

1. 开启维护窗口或暂停旧后端写入。
2. 备份 MongoDB，记录备份版本和恢复方法。
3. 导出用户数据，不在日志中输出密码散列。
4. 转换字段：`_id → legacy_mongo_id`、时间字符串、可选邮箱等。
5. 生成 PostgreSQL UUID 和 ID 映射。
6. 在事务或受控批次中导入。
7. 校验总数、用户名/邮箱唯一性、抽样资料及密码散列一致性。
8. 执行 Prisma 迁移和最终增量同步。
9. 切换前端 API 地址并启动新后端。
10. 验证登录、资料、改密和注销后解除维护。

### 10.3 迁移校验

- 源用户数与目标用户数一致。
- `legacy_mongo_id` 无重复、无缺失。
- 非空邮箱和用户名无意外冲突。
- 随机抽样用户可使用旧密码重新登录。
- `createdAt` 等时间正确转换为带时区时间。
- 原 JWT 不再被新接口接受。

### 10.4 回滚限制

- 切换前回滚：停止新服务，恢复原前端配置和 MongoDB 服务。
- 新系统产生写入后不能简单切回旧库，否则新数据会丢失。
- 上线后回滚必须停止写入并执行反向数据同步，或恢复至明确的数据时间点。
- 首期不建议为简化回滚引入 MongoDB/PostgreSQL 双写，双写会显著增加一致性和故障处理复杂度。

---

## 11. 独立服务器部署方案

### 11.1 环境

- Linux 服务器或容器运行环境。
- 受支持的 Node.js LTS 版本。
- PostgreSQL 可使用同机受控实例或托管数据库。
- Nginx/Caddy 提供 HTTPS 和反向代理。
- systemd 或容器编排负责进程守护、重启和资源限制。

### 11.2 环境变量

```text
DATABASE_URL=postgresql://...
SESSION_SECRET=<高熵随机值>
FRONTEND_ORIGIN=https://app.example.com
API_ORIGIN=https://api.example.com
ADMIN_PASSWORD=<独立高熵密码>
PORT=3001
TRUST_PROXY=1
COOKIE_NAME=accountly_sid
COOKIE_SAMESITE=none
COOKIE_SECURE=true
NEXT_PUBLIC_API_BASE_URL=https://api.example.com
NEXT_PUBLIC_REOWN_PROJECT_ID=<Reown Project ID>
```

AppKit 通过 `NEXT_PUBLIC_REOWN_PROJECT_ID` 读取 Project ID，避免沿用 Vite 的 `import.meta.env` 访问方式。Reown 控制台必须允许真实前端 Origin。

### 11.3 部署顺序

1. 创建 PostgreSQL 数据库和最小权限账号。
2. 配置后端环境变量和密钥。
3. 执行 `prisma migrate deploy`。
4. 启动后端并检查存活、就绪和数据库连接。
5. 配置 TLS、反向代理和可信代理。
6. 配置前端 API 地址并部署。
7. 验证 CORS、Cookie、CSRF 和 SIWE domain/URI。
8. 执行邮箱和真实钱包冒烟测试。
9. 恢复流量并观察错误率、延迟和数据库状态。

### 11.4 运维要求

- PostgreSQL 定期备份并实际演练恢复。
- 会话和挑战定期清理。
- 日志脱敏，认证请求正文默认不记录。
- 记录认证结果、错误码、耗时和限流命中，但不记录签名和 Cookie。
- 对数据库连接失败、磁盘、证书到期和异常 401/403/429 增长配置告警。
- 密钥通过服务器密钥管理或受限环境变量注入，不提交 `.env`。

---

## 12. 测试与验收方案

### 12.1 单元测试

- 姓名、用户名、邮箱、密码、头像、简介、国家校验。
- 钱包用户名生成、长度、唯一冲突重试。
- EVM 地址规范化。
- 密码散列与无密码账户判断。
- 请求摘要和幂等键规则。
- 挑战过期、取消和消费状态判断。
- 用户状态和管理员权限判断。

### 12.2 PostgreSQL 集成测试

- 邮箱注册、登录、错误密码、重复邮箱和用户名。
- 钱包验签查重不创建用户。
- 随机测试钱包真实 SIWE 签名注册和登录，不模拟验签。
- 未注册钱包登录、重复注册、停用绑定和停用用户。
- 错误签名、错误域名、错误 nonce、错误意图和错误预会话。
- 过期、取消、已消费挑战和重放请求。
- 同幂等键同请求、同键异请求和并发提交。
- 并发钱包注册只生成一个用户和一个绑定。
- 注册事务失败时不留下半完成用户或绑定。
- 登录后 SID 和 CSRF 已轮换。
- 刷新页面后会话保留，退出后受保护接口返回 401。
- 停用用户后旧会话不能继续访问。
- 删除用户后会话、绑定和相关挑战被清理。
- 无密码用户设置密码及钱包再认证注销。
- 普通用户访问管理接口返回 403。

### 12.3 前端测试

- 钱包连接成功但未签名时仍为匿名。
- 拒绝签名、取消、切换账户和网络会清理旧草稿。
- 旧请求响应不会覆盖新流程。
- 邮箱和钱包登录均正确进入 onboarding/profile。
- 401 只对合适请求触发全局退出。
- CSRF 更新后页面可继续操作。
- 跨域 Cookie 在目标浏览器真实生效。
- 资料、设置密码、修改密码和注销流程可用。

### 12.4 人工验收

至少使用两个兼容钱包客户端验证：

- 桌面二维码连接。
- 移动端钱包跳转和返回。
- Sepolia 签名，无交易和 Gas。
- 同一钱包从不同客户端登录得到同一用户 ID。
- 弱网、拒绝签名和响应丢失后的恢复提示。

### 12.5 上线验收标准

1. 所有自动化测试通过，无未处理的高优先级缺陷。
2. PostgreSQL 中无重复钱包绑定和半完成注册。
3. 两种认证方式共用同一用户、资料和 onboarding。
4. 平台认证凭证不出现在 `localStorage`。
5. 生产 HTTPS、Cookie、CORS、Origin 和 CSRF 均通过真实浏览器验证。
6. 挑战重放、跨预会话使用和停用用户访问均被拒绝。
7. 数据迁移数量、唯一约束和抽样登录对账通过。
8. 备份、恢复、日志脱敏和回滚步骤经过演练。
9. README、部署说明和环境变量示例同步更新。

---

## 13. 工作计划

### 13.1 总体排期

基线估算约 **18 人日**，合理区间为 **16–21 人日**。按 1 名工程师并包含代码评审、测试修正和上线窗口，建议预留约 **4 个自然周**。真实钱包设备协调、生产数据清洗和外部审批等待不计入纯开发人日。

| 阶段 | 主要工作 | 估算 | 阶段交付物 |
|---|---|---:|---|
| P0 设计冻结 | 决策确认、依赖与 Next 文档核对、接口和 Schema 评审 | 1 人日 | 可实施设计、任务清单 |
| P1 数据与独立服务 | Prisma、PostgreSQL Schema、独立 Express、配置和健康检查 | 2 人日 | 空库可运行的后端骨架 |
| P2 账户与会话 | 邮箱认证、资料、PostgreSQL Session、CSRF、CORS、退出 | 3 人日 | 无钱包的完整 Accountly 新后端 |
| P3 钱包认证 | AppKit 服务、SIWE、挑战、注册、登录、幂等、取消、状态 | 4 人日 | 钱包注册登录闭环 |
| P4 前端整合 | API/AuthContext、注册登录页、onboarding 衔接、密码和注销 | 3 人日 | 保留原 UI 的完整前端流程 |
| P5 测试与安全 | 单元、集成、并发、重放、权限、跨域和真实钱包测试 | 3 人日 | 测试报告和缺陷修复 |
| P6 部署与切换 | 数据迁移、HTTPS、备份、监控、上线和回滚演练 | 2 人日 | 生产发布与验收记录 |
| **合计** |  | **18 人日** |  |

### 13.2 详细任务分解

#### P0：设计冻结

- 确认 D-01 至 D-12。
- 确认域名、前后端是否跨站、Cookie SameSite 策略。
- 确认是否有 MongoDB 生产数据及维护窗口。
- 核对安装版 Next.js、AppKit、SIWE、Prisma 的兼容要求。
- 评审 API 错误码和前端状态机。
- 输出测试环境、测试钱包和 Reown 配置清单。

退出条件：不存在影响 Schema 或会话方案的未决决策。

#### P1：数据与独立服务

- 初始化 Prisma 和 PostgreSQL 连接。
- 建立用户、绑定、挑战、幂等、会话和审计表。
- 编写唯一索引、外键和必要检查约束。
- 将 Express 改为独立服务入口。
- 增加配置校验、存活/就绪检查和统一错误格式。
- 建立测试 PostgreSQL 数据库和迁移命令。

退出条件：空库迁移可重复执行，后端独立启动并通过就绪检查。

#### P2：账户与会话

- 迁移邮箱注册、登录和资料接口。
- 保留 bcrypt 散列兼容。
- 接入 PostgreSQL Session Store。
- 完成匿名预会话、CSRF、Origin、CORS 和限流。
- 改造当前用户、退出、资料、密码和注销。
- 改造前端 API Client 和 AuthContext，暂时仅验证邮箱流程。

退出条件：不使用 JWT/localStorage 的邮箱账户全流程通过。

#### P3：钱包认证

- 新增链身份提取和地址规范化模块。
- 实现配置、挑战、取消、验签查重、注册和登录接口。
- 实现 SIWE domain/URI/nonce/时效校验。
- 实现挑战原子消费、注册事务和幂等处理。
- 实现用户状态、绑定状态、会话轮换和登录时间。
- 增加管理员接口及用户删除后的会话清理。
- 增加钱包再认证敏感操作接口。

退出条件：后端真实签名集成测试覆盖注册、登录、重放、并发和停用。

#### P4：前端整合

- 实现 WalletAuth Service 和 WalletAuthPanel。
- 改造注册、登录页，保留 Accountly 样式。
- 分离钱包连接状态和平台用户状态。
- 完成账户/网络切换、取消、attempt 和错误提示。
- 接入 onboarding 和会话恢复。
- 实现设置/修改密码及两种注销确认方式。
- 可选展示钱包缩略地址和链信息。

退出条件：所有页面核心流程可操作，无仅钱包连接即显示登录的状态错误。

#### P5：测试与安全

- 完成单元、PostgreSQL 集成和前端关键流程测试。
- 执行并发注册和挑战重放专项测试。
- 检查 CORS、CSRF、Cookie、代理和限流。
- 执行两种真实钱包客户端人工验收。
- 检查日志、错误响应和数据库记录是否泄露敏感数据。
- 修复缺陷并回归。

退出条件：达到第 12.5 节技术验收项。

#### P6：部署与切换

- 准备生产 PostgreSQL、后端和 HTTPS。
- 执行备份、迁移演练和回滚演练。
- 部署后端、前端和 Reown Origin 配置。
- 在维护窗口执行正式迁移和切换。
- 完成邮箱、钱包、资料、退出和管理员冒烟测试。
- 观察日志和指标，签署上线验收记录。

退出条件：生产验收通过，备份可用，回滚责任人和触发条件明确。

---

## 14. 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| 跨域 Cookie 被浏览器策略阻止 | 登录后仍显示匿名 | 优先同站子域名或同源代理；HTTPS；真实浏览器验收 |
| SIWE domain/URI 与公开前端不一致 | 验签失败或安全边界错误 | 统一由 `FRONTEND_ORIGIN` 生成，部署后专项检查 |
| PostgreSQL 事务使用不完整 | 半完成用户、重复绑定 | 注册事务、唯一约束、原子消费和故障注入测试 |
| 钱包用户无密码导致旧流程绕过 | 未授权改密或注销 | 设置初始密码和注销都要求近期钱包再认证 |
| 旧 JWT 与新 Session 混用 | 权限和退出语义不一致 | 一次性切换，后端不再接受 JWT，前端删除 token 逻辑 |
| 会话轮换后幂等结果无法恢复 | 弱网下状态不明确 | 客户端先查 `/users/me`，再决定是否重新挑战 |
| 管理员和用户身份混在同一 Session | 权限串用 | 认证轮换并清除另一身份，管理权限逐请求检查 |
| 生产代理配置错误 | Secure Cookie、限流和 IP 异常 | 明确可信代理层级，检查真实 Origin 和客户端 IP |
| 数据切换后需要回滚 | 新写入丢失 | 维护窗口、停止写入、备份和反向同步预案 |
| 依赖版本不兼容 | AppKit 或 Next 构建/运行失败 | 开发前核对随包和官方文档，锁定依赖并做最小集成验证 |
| 日志记录认证正文 | 地址、签名或会话信息泄露 | 默认关闭正文日志，字段脱敏和日志抽样审查 |

---

## 15. 交付物与完成定义

### 15.1 交付物

1. Accountly 保留原视觉体系的新注册、登录和账户页面。
2. 可独立部署的 Express 后端。
3. Prisma Schema、迁移文件和 PostgreSQL 初始化说明。
4. 邮箱密码及 SIWE 钱包双认证实现。
5. PostgreSQL 会话、CSRF、Origin、CORS、限流和管理员能力。
6. MongoDB 数据迁移与对账脚本（有历史数据时）。
7. 单元、集成、并发、安全和前端测试。
8. 环境变量示例、部署手册、备份恢复和回滚说明。
9. 测试报告、真实钱包人工验收记录和上线检查表。

### 15.2 Definition of Done

只有同时满足以下条件，改造才视为完成：

- 代码、数据库迁移和配置已评审。
- 自动化测试全部通过。
- 生产式独立服务器部署验证通过。
- 邮箱与钱包用户均可完成完整账户流程。
- 不存在绕过密码或钱包确认的改密、注销路径。
- 数据迁移和回滚已按实际数据规模演练。
- 文档与实际接口、配置和部署方式一致。
- 首期非目标未被误宣称为已实现，尤其是 AFHE、多链、合约钱包和双因素。

---

## 16. 开工前检查清单

- [ ] 前端、API 和数据库环境已确定。
- [ ] 已确认是否存在需要迁移的 MongoDB 数据。
- [ ] 已确认统一 Cookie Session，不再保留 JWT 主流程。
- [ ] 已确认 PostgreSQL 备份和恢复责任。
- [ ] 已准备 Reown Project ID 和测试 Origin。
- [ ] 已准备至少两个兼容钱包及 Sepolia 测试环境。
- [ ] 已确认无密码钱包用户的设置密码和注销策略。
- [ ] 已确认管理员入口是否随首期上线。
- [ ] 已确认维护窗口、上线负责人和回滚触发条件。
- [ ] 已将本方案中的接口、Schema 和排期评审结果写回文档。
