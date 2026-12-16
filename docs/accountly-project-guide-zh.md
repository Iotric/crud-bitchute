# Accountly 技术说明书

## 钱包认证、浏览器端加密与 DataXX 持久化

**文档目的：** 说明当前实现方案、端到端工作流程、技术组件、部署拓扑、安全边界以及后续生产化工作。

**实现基线：** 当前 `crud-bitchute` 源代码及已部署的 Accountly 概念验证系统。本说明书以实际实现为依据，不沿用旧 README 中的 MongoDB 架构描述。

---

## 1. 目的与读者

Accountly 是一个演示应用，将传统账户管理、EVM 钱包认证、浏览器端公钥加密，以及通过 DataXX 实现的服务端密文持久化结合在一起。

项目旨在展示：

1. 用户可以通过邮箱和密码，或者通过 EVM 钱包创建账户。
2. 钱包用户可以签署一次性 SIWE 消息来证明对地址的控制权，无需提交区块链交易，也无需支付 Gas。
3. 在钱包注册过程中，浏览器可以使用已发布的 KeyXX 公钥和 WebAssembly 加密组件，对规范化钱包地址进行加密。
4. 后端可以校验注册密文封装，通过 DataXX 持久化密文，并协调密文写入与普通 PostgreSQL 账户事务。
5. 钱包登录可以在后端加密已验签的签名者地址，通过 DataXX FHE 密文等值匹配识别用户，无需明文查询或解密。
6. 已登录用户可以查看自己的账户、钱包绑定和密文记录。
7. 管理员可以查看全部演示用户及密文记录，但不会进行解密。

本说明书面向需要理解、扩展或运维该演示系统的开发人员、技术评估人员、集成人员和运维人员。

> **重要说明：** 这是一个可运行的概念验证系统，不是经过生产加固的资产托管、密钥管理或隐私保护系统。钱包登录已使用 DataXX 密文等值匹配，但双写设计仍保留明文规范化地址，用于注册重复检查和钱包再认证。

---

## 2. 总体概述

应用由三个主要层次组成：

- **前端：** 部署在 Vercel 上的 Next.js 应用，保留现有 Accountly 用户界面，通过 Reown AppKit 连接钱包、完成 SIWE 签名，并按需加载 KeyXX WASM 加密组件。
- **应用后端：** 独立运行的 Node.js/Express 服务，公网地址为 `https://api.afhe.io`。负责认证、会话、CSRF 校验、钱包挑战验证、注册密文校验、绑定签名身份的登录加密、DataXX 匹配、业务事务和演示数据查看接口。
- **数据层：** PostgreSQL 通过 Prisma 保存普通应用记录；另一条 DataXX 访问路径通过 MySQL wire protocol，将加密钱包地址保存到 `secure.wallet_address_ciphertexts`。

本设计明确区分两个容易混淆的操作：

- **钱包认证**证明用户掌握某个 EVM 地址对应的私钥，使用签名挑战完成。
- **钱包地址加密**将地址转换成密文，用于受保护存储和登录匹配。注册时由浏览器执行；登录时由后端根据已验证 SIWE 签名恢复出的地址执行。

钱包登录通过 DataXX FHE 等值匹配查询 `secure.wallet_address_ciphertexts.address_ciphertext`，不会解密已保存的密文，也不会把客户端提交的密文作为身份凭据。

### 公网入口

| 层次 | 当前地址 |
| --- | --- |
| 前端 | `https://crud-bitchute.vercel.app` |
| 后端 API | `https://api.afhe.io` |
| Express 监听地址 | `127.0.0.1:5050`，位于服务端 TLS 反向代理之后 |
| DataXX 演示监听地址 | `127.0.0.1:4101`，不对公网开放 |

---

## 3. 当前实现状态

| 能力 | 当前状态 |
| --- | --- |
| 邮箱/密码注册与登录 | 已实现，使用 bcrypt 进行密码哈希 |
| 统一应用用户模型 | 已通过 Prisma 在 PostgreSQL 中实现 |
| EVM 钱包连接 | 已通过 Reown AppKit 和 WalletConnect 实现 |
| 支持的钱包网络 | 仅支持 EVM Sepolia，链 ID 为 `11155111` |
| SIWE 挑战与签名验证 | 已用于注册、登录和钱包再认证 |
| 浏览器端钱包地址加密 | 已通过按需加载的 KeyXX WASM 实现，用于注册 |
| 服务端已验签地址加密 | 已使用同一套经过完整性检查的 KeyXX WASM 实现，用于登录 |
| 公钥与 WASM 完整性检查 | 已通过预期长度和 SHA-256 摘要实现 |
| DataXX 密文持久化与匹配 | 已用于钱包注册和基于 FHE 等值匹配的登录 |
| PostgreSQL/DataXX 写入协调 | 已实现预写、幂等和补偿删除 |
| 明文地址移除 | **尚未实现**；当前模式为 `dual_write` |
| 基于密文的登录 | **已实现**；不查询 `normalized_address`，也不回退到明文 |
| 当前用户数据库视图 | 已在 `/profile/database` 实现 |
| 管理员全用户数据库视图 | 已在 `/admin/database` 实现 |
| 应用内解密 | 不提供 |
| 生产级 DataXX 服务管理 | 尚未完成；当前演示使用受控 tmux 进程 |
| 生产级高可用、监控、备份恢复和告警 | 当前实现不承诺具备这些能力 |

管理员视图及其 API 已实现并部署。管理员登录后的全量数据表仍需单独记录最终线上交互验收结果，不能仅凭自动化测试认定该验收已经完成。

---

## 4. 系统架构

```text
┌─────────────────────────────────────────────────────────────────────┐
│ Browser                                                             │
│                                                                     │
│  Accountly React UI                                                 │
│  ├── Email/password forms                                           │
│  ├── Reown AppKit wallet connection                                 │
│  ├── SIWE message signing                                           │
│  └── KeyXX WASM + public key                                        │
│       └── Encrypts lowercase wallet address during registration     │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ HTTPS
                               ▼
┌─────────────────────────────────────────────────────────────────────┐
│ Vercel                                                              │
│ Next.js 16 frontend: https://crud-bitchute.vercel.app               │
│ Static encryption assets: /wallet-crypto/*                          │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ HTTPS API requests
                               ▼
┌─────────────────────────────────────────────────────────────────────┐
│ Public API: https://api.afhe.io                                     │
│ TLS reverse proxy                                                   │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ 127.0.0.1:5050
                               ▼
┌─────────────────────────────────────────────────────────────────────┐
│ accountly.service — Node.js, Express 5, Prisma 6                    │
│                                                                     │
│  Authentication and sessions                                        │
│  SIWE challenge and signature verification                          │
│  Idempotency and wallet registration orchestration                  │
│  Ciphertext envelope and ASN.1 DER validation                       │
│  User/admin database-view APIs                                      │
└───────────────────────┬───────────────────────┬─────────────────────┘
                        │                       │
                 Prisma │                       │ mysql2
                        │                       │ MySQL wire protocol
                        ▼                       ▼
             ┌──────────────────┐    ┌───────────────────────────────┐
             │ PostgreSQL       │    │ DataXX controlled PoC         │
             │                  │    │ 127.0.0.1:4101                │
             │ users            │    └───────────────┬───────────────┘
             │ wallet_bindings  │                    │
             │ auth_challenges  │                    ▼
             │ auth_requests    │    ┌───────────────────────────────┐
             │ sessions         │    │ secure schema                 │
             │ audit_logs       │    │ wallet_address_ciphertexts    │
             └──────────────────┘    │ PostgreSQL BYTEA storage      │
                                     └───────────────────────────────┘
```

### 信任与网络边界

- 浏览器与 Accountly 公网 API 通信，不直接连接 PostgreSQL 或 DataXX。
- PostgreSQL 和 DataXX 监听地址应保持在私网或回环接口。
- 当前部署中，Express 服务由 `accountly.service` 管理，运行目录为 `/opt/accountly/releases/v2/server`。
- DataXX 业务实例是受控演示进程，尚不是生产级 systemd 服务。
- 应用、DataXX 演示服务和浏览器均不持有 FHE 私钥。独立信任域中的受控解密测试不属于 Accountly 应用功能。

---

## 5. 技术与组件清单

| 组件 | 在 Accountly 中的作用 | 实现说明 |
| --- | --- | --- |
| **Next.js 16 App Router** | 前端页面、布局和客户端导航 | 部署在 Vercel |
| **React 19** | 交互表单、钱包状态、状态消息和数据视图 | 钱包界面以客户端组件实现 |
| **Tailwind CSS 4** | 视觉样式 | 保留现有 Accountly 界面 |
| **Reown AppKit / WalletConnect** | 钱包发现与连接 | 支持浏览器钱包及 WalletConnect 兼容钱包 |
| **Ethers / SIWE** | 钱包身份处理和 Sign-In with Ethereum 消息 | 仅签名，不提交交易，不支付 Gas |
| **EVM Sepolia** | 当前支持的演示网络 | 命名空间 `eip155`，链 ID `11155111` |
| **KeyXX Core WASM** | 对规范化钱包地址进行公钥加密 | 注册时在浏览器按需加载，登录时在后端初始化并生成绑定签名身份的查询密文 |
| **WebAssembly JavaScript glue** | 浏览器/Node.js 与 WASM 之间的 ABI 集成 | ABI 版本必须匹配，当前要求为 `1` |
| **WebCrypto 随机源** | 提供加密所需随机输入 | 使用密码学随机源，而非普通伪随机函数 |
| **Node.js / Express 5** | 独立后端 API | 同时处理邮箱和钱包认证 |
| **Prisma 6** | 普通应用数据的 PostgreSQL ORM | 不对 DataXX 管理的密文表建模 |
| **PostgreSQL** | 持久化账户、会话、挑战、审计和密文数据 | 普通访问路径与安全访问路径相互分离 |
| **mysql2** | DataXX 协议客户端 | 通过 MySQL wire protocol 连接 DataXX，并不表示应用数据库是 MySQL |
| **DataXX** | 安全密文持久化与 FHE 等值匹配路径 | 保存 CipherString，并在无私钥条件下执行登录等值判断 |
| **bcrypt** | 密码哈希 | 用于邮箱/密码账户 |
| **PostgreSQL 会话存储** | 登录状态 | HttpOnly Cookie 配合服务端会话记录 |
| **CSRF 与 Origin 校验** | 浏览器请求保护 | 用于改变状态的请求 |
| **systemd** | Accountly 后端进程管理 | 运行 `accountly.service` |
| **tmux** | 受控 DataXX 演示运行环境 | 仅适用于当前 PoC，不是生产服务管理器 |

### 浏览器加密资源

前端在 `client/public/wallet-crypto/` 下发布以下资源：

| 资源 | 用途 |
| --- | --- |
| `keyxx-wallet.mjs` | JavaScript 集成模块 |
| `keyxx-wallet.wasm` | KeyXX WebAssembly 二进制文件 |
| `manifest.json` | 预期资源元数据、长度、哈希、ABI 和加密参数 |

后端另行发布当前适用的加密配置，以及指定密钥代次对应的公钥材料。

---

## 6. PostgreSQL 与安全数据模型

### 6.1 Prisma 管理的普通数据表

| 数据表 | 用途 |
| --- | --- |
| `users` | 邮箱用户和钱包用户共用的应用身份，包括资料和账户状态 |
| `wallet_bindings` | 将用户与钱包命名空间、链和地址关联起来 |
| `auth_challenges` | 保存一次性 SIWE 挑战、意图、过期时间及使用/取消状态 |
| `auth_requests` | 记录幂等钱包注册/登录请求及其稳定结果 |
| `sessions` | 保存与浏览器会话标识关联的服务端会话状态 |
| `audit_logs` | 记录安全相关事件和管理员事件 |

邮箱和钱包认证共用 `users.id` 身份模型。钱包注册会创建用户及对应的钱包绑定。邮箱账户使用 bcrypt 密码哈希；无密码的钱包账户可以在敏感操作中使用钱包再认证。

### 6.2 当前明文绑定字段

`wallet_bindings.normalized_address` 当前保存小写钱包地址，用于：

- 注册时检查钱包是否重复；以及
- 钱包再认证时验证绑定关系。

该字段不再用于钱包登录时的账户查询。登录改为根据已验证 SIWE 地址生成查询密文，并使用 DataXX FHE 等值匹配。该字段仍是当前 `dual_write` 阶段的有意设计，因此演示系统**尚未从普通数据库中移除明文钱包地址**。

### 6.3 DataXX 管理的密文表

安全数据表为：

```text
secure.wallet_address_ciphertexts
```

字段如下：

| 字段 | 含义 |
| --- | --- |
| `id` | 稳定的密文记录标识 |
| `wallet_binding_id` | 关联钱包绑定的标识 |
| `namespace` | 钱包命名空间，当前为 `eip155` |
| `chain_id` | EVM 链 ID，当前为 `11155111` |
| `address_ciphertext` | PostgreSQL `BYTEA` 中的加密钱包地址载荷 |
| `key_generation` | 加密所用密钥代次 |
| `cipher_format` | 密文容器格式 |
| `created_at` | 创建时间 |
| `updated_at` | 更新时间 |

该表有意通过 DataXX 查询路径访问，而不是添加为 Prisma 模型。

### 6.4 密文表示形式

同一加密值会经历多种表示形式：

1. **WASM 输出：** CipherString 编码为 ASN.1 DER，再使用 Base64URL 编码以便传输。
2. **后端校验输入：** Base64URL 字符串及其元数据。
3. **安全存储：** 后端将 CipherString DER 值的十六进制文本转换为 UTF-8 字节，保存到 PostgreSQL `BYTEA` 字段。
4. **数据库展示：** 用户/管理员 API 将 `BYTEA` 值按 UTF-8 解码，校验其为长度合法且大小可接受的十六进制文本，并返回完整密文 HEX 字符串。

因此，`address_ciphertext` **并不直接保存原始 DER 字节**，而是保存 DER 十六进制文本的 UTF-8 字节。

登录使用单独生成的新查询值。后端把已验签地址加密为 DER `Buffer`，将其十六进制表示放入 DataXX 传输封装，不依赖浏览器提供登录密文。

当前加密元数据：

| 属性 | 当前值 |
| --- | --- |
| 密钥代次 | `keyxx-poc-modern-v1` |
| 业务密文格式 | `keyxx-cipherstring-asn1` |
| 公网传输格式 | `asn1-base64url` |
| 算法标识 | `keyxx-cipherstring-public` |

---

## 7. 端到端工作流程

### 7.1 邮箱/密码注册

1. 用户提交现有 Accountly 注册表单。
2. 前端将请求发送到 `POST /api/auth/signup`。
3. 后端校验输入并检查账户唯一性。
4. 使用 bcrypt 对密码进行哈希，不保存明文密码。
5. 在 `users` 中创建记录。
6. 后端建立已认证会话并返回公开用户表示。
7. 前端进入已认证应用流程。

该路径不涉及钱包、SIWE 签名、WASM 模块或 DataXX 密文。

### 7.2 邮箱/密码登录

1. 用户向 `POST /api/auth/login` 提交凭据。
2. 后端查找用户，并将密码与其 bcrypt 哈希进行比较。
3. 在授予访问权限之前检查账户状态。
4. 建立新的已认证会话。
5. 前端加载返回的公开用户数据。

登录后的会话与钱包认证使用同一套服务端会话模型。

### 7.3 钱包注册

钱包注册采用明确的两阶段设计：**先验证可注册性，再加密并创建账户**。

#### 阶段 A——连接并建立钱包身份

1. 用户打开 `/signup`，选择钱包注册面板。
2. Reown AppKit 打开钱包连接界面。
3. 前端提取钱包命名空间、链 ID 和地址。
4. 钱包必须连接到 EVM Sepolia（`eip155:11155111`）。
5. 更换账户、网络或注册模式时，会重置待处理尝试，并在适用时取消未完成挑战。

仅仅连接钱包不会被视为已经认证，必须验证有效签名。

#### 阶段 B——创建并签署一次性挑战

1. 前端携带钱包身份和 `register` 意图，请求 `POST /api/wallet-auth/challenges`。
2. 后端创建 SIWE 挑战，并绑定：
   - 预认证会话；
   - 注册意图；
   - 钱包命名空间、链和规范化地址；以及
   - 五分钟有效期。
3. 前端要求钱包签署准确的挑战消息。
4. 已签名草稿通过 `crypto.randomUUID()` 获得客户端生成的幂等键。

签名用于证明钱包控制权，不授权区块链转账或智能合约交易。

#### 阶段 C——验证注册可用性

1. 前端将挑战 ID 和签名提交到 `POST /api/wallet-auth/verify-registration`。
2. 后端验证 SIWE 消息、签名、钱包身份、意图、会话绑定和挑战有效性。
3. 后端检查该钱包是否已经注册。
4. 接口返回是否可以继续注册。

该预检步骤**不会**创建用户，也不会消费挑战。保留挑战可用状态，使最终注册请求能够再次验证同一已签名意图。

如果钱包已经存在，界面会要求用户切换到登录流程。

#### 阶段 D——在浏览器中加密地址

用户选择 **Complete registration** 后：

1. 前端按需加载加密配置和资源。
2. 根据 manifest 中预期的字节长度和 SHA-256 哈希，校验 JavaScript glue、WASM 二进制和公钥材料。
3. 检查 WASM ABI 版本是否为要求的版本 `1`。
4. 使用已发布的密钥代次初始化 KeyXX 加密器。
5. 将钱包地址规范化为小写。
6. 使用已发布公钥和 WebCrypto 随机源加密规范化地址。
7. 返回 `encryptedWallet` 对象，其中包含密文及其密钥代次、格式和算法元数据。

同一注册尝试重试时会保留密文草稿。最终请求发生临时失败后，无需重新初始化 WASM 或重新加密。

#### 阶段 E——最终注册

1. 前端发送 `POST /api/wallet-auth/register`，携带：
   - `challengeId`；
   - `signature`；
   - `encryptedWallet`；以及
   - 草稿的 `Idempotency-Key`。
2. 后端再次验证签名和挑战。
3. 后端校验加密钱包封装：
   - 仅接受支持的元数据字段；
   - 密钥代次必须与已发布代次一致；
   - 密文格式和算法必须与当前配置一致；
   - 密文必须是非空 Base64URL；
   - 编码及解码后的大小必须处于配置限制内；并且
   - 解码值必须是结构可接受的 ASN.1 DER CipherString。
4. 后端根据预认证会话和幂等键生成稳定的请求身份。
5. 通过 DataXX 预写密文记录。
6. Prisma 事务创建用户、创建钱包绑定、消费挑战，并保存幂等请求结果。
7. 如果 PostgreSQL 事务失败，后端尝试删除本次尝试创建的密文记录。
8. 如果补偿本身失败，后端记录经过清理的安全错误，不会将注册伪装为成功。
9. 成功后，后端轮换会话标识和 CSRF 令牌，建立带 HttpOnly Cookie 的已认证会话，并返回公开用户对象。
10. 前端完成登录并进入 onboarding。

#### 重试与一致性行为

- 重复同一注册尝试时使用相同幂等键。
- 在仍然有效的情况下，复用同一已签名草稿和已加密值。
- 稳定的密文身份可避免重试时有意创建互不相关的密文记录。
- 更换钱包、链、模式或取消挑战会开始新的尝试。
- Prisma/PostgreSQL 与 DataXX 之间不存在分布式原子事务。预写加补偿删除属于尽力而为的一致性机制，在生产演进中必须配套监控。

### 7.4 钱包登录

1. 用户打开 `/login`，连接钱包并选择 Sepolia。
2. 前端以独立的 `login` 意图请求挑战。
3. 用户签署 SIWE 消息。
4. 前端仅携带挑战 ID、签名和幂等键调用 `POST /api/wallet-auth/login`。
5. 后端验证签名、会话绑定、意图、有效期和一次性挑战状态。登录验签路径不执行明文绑定查询。
6. 后端初始化经过完整性检查的 KeyXX WASM 加密器，加密从已验证签名中恢复的规范化地址。
7. 后端把 DER `Buffer` 包装为 DataXX 密文传输封装，在 `wallet_address_ciphertexts` 上执行聚合查询，以命名空间、链 ID 和 `address_ciphertext = ?` 为条件，并按 `wallet_binding_id` 分组。
8. DataXX 执行 CipherString FHE 等值判断。由于采用概率性加密，这不是对相同密文字节的比较。聚合形态用于规避当前部署曾出现的普通 SELECT 空结果行为。
9. 零命中返回钱包未注册；多个不同绑定 ID 返回歧义错误；DataXX 错误失败关闭。这些情况都不会回退到 `normalized_address`。
10. 唯一命中后，Prisma 按返回的绑定 ID 读取记录。后端检查用户/绑定状态，消费挑战，更新登录元数据并保存幂等结果。
11. 轮换会话和 CSRF 状态，并返回公开用户数据。

客户端不提供登录查询密文。这一点至关重要：公钥密文本身不能证明 SIWE 签名者控制哪个地址。后端加密已验签地址，可确保签名和 DataXX 身份查询绑定到同一钱包。整个流程不发生解密。

### 7.5 会话生命周期与请求保护

- 除非另行配置 `SESSION_TTL_MS`，默认会话有效期为一小时。
- 浏览器接收 HttpOnly 会话 Cookie。
- 认证和退出时轮换会话/CSRF 状态，降低会话固定和过期令牌风险。
- 改变状态的浏览器请求受 Origin 检查和 CSRF 校验保护。
- 公开用户响应不包含密码哈希；在相关场景中仅返回 `hasPassword` 等布尔值。

### 7.6 资料与敏感操作

已认证用户可以访问 `/profile` 下的标准资料功能。

账户安全方面：

- 邮箱/密码用户可以通过 `PATCH /api/users/me/password` 提供当前密码和有效新密码来修改密码。
- 无密码钱包用户可以通过钱包再认证流程设置密码。
- 钱包再认证使用新的签名挑战，并开启十分钟的敏感操作窗口。
- 为无密码账户设置密码、注销账户等敏感操作，在适用时使用该再认证边界。
- 账户删除通过 Prisma 事务删除用户，并按当前 schema 要求显式清理相关会话/认证请求状态。在将账户删除视为完整数据清除流程之前，必须单独验证外部密文清理。

### 7.7 当前用户数据库视图

页面 `/profile/database` 调用：

```text
GET /api/users/me/database-view
```

仅展示当前已认证用户的：

- 公开账户字段；
- 钱包绑定元数据；
- 密钥代次和密文格式；
- 存储类型和密文字节长度；以及
- 存在密文时的完整存储密文 HEX 值。

服务端会验证返回的密文记录是否属于当前用户的钱包绑定。缺失、畸形、过大或不匹配的密文数据会作为明确状态/错误处理，而不会静默显示为其他用户的值。

该页面不执行解密。

### 7.8 管理员数据库视图

页面 `/admin/database` 调用：

```text
GET /api/admin/database-view
```

该接口沿用现有管理员认证边界，展示：

- 全部演示用户；
- 用户的公开账户和状态字段；
- 所有关联钱包绑定；以及
- 每个绑定的完整密文 HEX 和存储元数据。

与旧 `/api/admin/users` 列表不同，该演示数据库视图没有 200 条记录限制。接口不返回 `passwordHash`，而是返回 `hasPassword`。

其他演示行为：

- 管理员登录会替换当前普通用户会话。
- 顶部导航中的 **Admin** 链接始终可见，便于评估人员发现页面。
- 管理员页面不会解密密文。
- 宽松的全用户展示是本演示的有意设计，不是推荐的生产隐私模式。

---

## 8. KeyXX WASM 加密与完整性验证

### 8.1 浏览器与后端加载

浏览器只在新钱包注册进入加密步骤时按需加载 KeyXX。钱包连接、预检验证和普通邮箱认证不依赖浏览器 WASM。钱包登录改用后端自己的、经过完整性检查的组件副本，因此浏览器无需在登录时初始化 WASM 或提交加密材料。

### 8.2 完整性检查

使用前，加密加载器会检查：

- 下载材料的预期字节长度；
- manifest 配置的 JavaScript/WASM/公钥材料 SHA-256 摘要；
- 预期 WASM ABI 版本；以及
- 当前服务端加密配置和密钥代次。

这些检查可防止意外损坏、资源版本不匹配和异常密钥材料，但不能替代正常 HTTPS、发布签名、依赖审查或完整软件供应链体系。

### 8.3 注册校验与登录身份绑定

注册时，后端校验确保提交对象符合预期封装，并包含大小限制内、可接受的 DER CipherString。后端不会解密该值，也不能独立证明未来使用私钥解密后一定会恢复出某个特定地址。

登录时，后端不依赖客户端密文校验，而是根据 SIWE 验签确定的地址生成新密文。这可以防止签名者保留自己的有效签名，同时替换为其他地址的密文。

因此，应用将注册密文校验视为**格式和协议校验**，将登录加密视为签名身份绑定步骤，而不是明文恢复。

### 8.4 私钥边界

以下组件均不需要 FHE 私钥：

- 浏览器；
- Express 后端；
- PostgreSQL；以及
- DataXX 应用路径。

独立测试信任域中的受控解密测试仅用于证明密码学可用性，不作为 Accountly 页面或 API 对外提供。

---

## 9. DataXX 预写、幂等、补偿与重试

注册协调器面对两个不同的存储系统：

1. DataXX 安全密文路径；以及
2. Prisma 管理的账户事务。

执行顺序如下：

```text
Verify signed intent
        │
        ▼
Validate ciphertext
        │
        ▼
Derive stable attempt identity
        │
        ▼
Prewrite ciphertext through DataXX
        │
        ▼
PostgreSQL transaction:
user + binding + challenge consumption + idempotency result
        │
        ├── Success ──► rotate session and return user
        │
        └── Failure ──► compensate by deleting this attempt's ciphertext
```

### 幂等键的重要性

网络故障可能使客户端无法确定服务端是否已经提交请求。幂等键将重试绑定到同一个逻辑尝试，使后端能够返回或保留稳定结果，而不是创建重复账户和密文记录。

### 运维注意事项

补偿不等同于分布式事务。生产加固还应增加：

- 持久化对账任务；
- 孤立密文检测；
- 日志和指标中的结构化尝试标识；
- 重试/退避策略；
- 补偿失败告警；以及
- 明确的恢复程序。

---

## 10. 前端路由与后端 API 参考

### 10.1 主要前端路由

| 路由 | 功能 |
| --- | --- |
| `/` | Accountly 首页 |
| `/signup` | 邮箱注册和钱包注册 |
| `/login` | 邮箱登录和钱包登录 |
| `/onboarding` | 初始已认证引导流程 |
| `/profile` | 当前用户资料和账户功能 |
| `/profile/password` | 密码修改流程 |
| `/profile/database` | 当前用户账户、绑定和密文展示 |
| `/admin/database` | 管理员全用户和密文展示 |

### 10.2 主要 API 接口

以下路径均相对于所配置的 API base URL。

| 方法与路径 | 用途 | 访问权限 |
| --- | --- | --- |
| `POST /api/auth/signup` | 创建邮箱/密码账户 | 公开 |
| `POST /api/auth/login` | 使用邮箱/密码登录 | 公开，限流 |
| `GET /api/wallet-crypto/config` | 读取当前浏览器加密配置 | 公开 |
| `GET /api/wallet-crypto/pkb/:generation` | 获取指定代次的公钥材料 | 公开 |
| `POST /api/wallet-auth/challenges` | 创建注册/登录 SIWE 挑战 | 预认证会话 |
| `POST /api/wallet-auth/challenges/:id/cancel` | 取消待处理挑战 | 所属预认证会话 |
| `POST /api/wallet-auth/verify-registration` | 验证签名及钱包可注册性 | 预认证会话 |
| `POST /api/wallet-auth/register` | 创建钱包用户并持久化密文 | 已签名注册挑战 |
| `POST /api/wallet-auth/login` | 使用钱包签名登录 | 已签名登录挑战 |
| `POST /api/wallet-auth/reauthenticate` | 开启敏感操作窗口 | 已认证用户 |
| `GET /api/users/me` | 读取当前公开用户数据 | 已认证用户 |
| `PATCH /api/users/me` | 更新当前用户资料 | 已认证用户 |
| `PATCH /api/users/me/password` | 修改或设置密码 | 按要求认证/再认证 |
| `DELETE /api/users/me` | 删除当前账户 | 按要求认证/再认证 |
| `GET /api/users/me/database-view` | 仅读取当前用户的演示存储视图 | 已认证用户 |
| `POST /api/admin/login` | 建立管理员会话 | 管理员凭据，限流 |
| `GET /api/admin/database-view` | 读取全部演示用户和密文记录 | 管理员 |
| `GET /api/admin/users` | 管理员用户列表 | 管理员 |
| `PATCH /api/admin/users/:id/status` | 修改用户状态 | 管理员 |
| `DELETE /api/admin/users/:id` | 以管理员身份删除用户 | 管理员 |

该表列出与本说明书最相关的路由，不替代源代码中的路由定义。

---

## 11. 部署拓扑与配置

### 11.1 前端

前端部署在 Vercel，使用现有 Accountly 界面。

相关公开构建变量：

| 变量 | 用途 |
| --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | 后端 base URL，当前已部署前端使用 `https://api.afhe.io` |
| `NEXT_PUBLIC_REOWN_PROJECT_ID` | Reown/WalletConnect 项目配置 |

源代码包含演示用 Reown project ID 回退值，但对于持续维护的部署，建议显式管理项目配置。

### 11.2 后端服务

当前服务布局：

| 设置 | 当前值 |
| --- | --- |
| systemd 单元 | `accountly.service` |
| 当前工作版本 | `/opt/accountly/releases/v2/server` |
| 监听地址 | `127.0.0.1:5050` |
| 公网 API origin | `https://api.afhe.io` |

以下仅列出相关服务端变量名称。秘密值必须通过服务器受保护的环境配置提供。

| 变量 | 用途 |
| --- | --- |
| `HOST` | 绑定地址；在反向代理后使用回环地址 |
| `PORT` | Express 监听端口，当前为 `5050` |
| `API_ORIGIN` | 用于安全默认值的公网 API origin |
| `DATABASE_URL` | Prisma 的 PostgreSQL 连接字符串 |
| `SESSION_SECRET` | 会话层使用的秘密值 |
| `FRONTEND_ORIGIN` | 允许的前端 origin，当前为 Vercel 部署地址 |
| `CLIENT_URL` | 前端 origin 的向后兼容回退配置 |
| `ADMIN_PASSWORD` | 管理员登录凭据 |
| `TRUST_PROXY` | 当可信反向代理终止 TLS 时设置为 `1` |
| `COOKIE_NAME` | 会话 Cookie 名称 |
| `COOKIE_SAMESITE` | Cookie SameSite 策略 |
| `COOKIE_SECURE` | Secure Cookie 覆盖配置；HTTPS origin 默认启用安全设置 |
| `SESSION_TTL_MS` | 以毫秒表示的会话有效期 |
| `WALLET_PRIVACY_MODE` | `plaintext` 或 `dual_write`；当前密文演示使用 `dual_write` |
| `WALLET_CRYPTO_KEY_GENERATION` | 当前密钥代次 |
| `WALLET_CRYPTO_PUBLIC_KEY_PATH` | 已发布公钥的服务端路径 |
| `WALLET_CRYPTO_MANIFEST_PATH` | 加密 manifest 元数据的服务端路径 |
| `DATAXX_DSN` | DataXX wire protocol 连接字符串 |
| `DATAXX_CONNECTION_LIMIT` | DataXX 连接池大小，由应用限制范围 |
| `DATAXX_QUERY_TIMEOUT_MS` | DataXX 查询超时，由应用限制范围 |

### 11.3 DataXX 演示进程

当前 DataXX 业务监听地址为 `127.0.0.1:4101`，作为受控 tmux PoC 运行。不得将其直接暴露到公网。

生产迁移时，应将其改为受监管服务，配置明确的启动依赖、健康检查、重启策略、资源限制、秘密值归属、日志轮转以及升级/回滚程序。

### 11.4 网络暴露

当前拓扑建议的暴露方式：

| 服务 | 暴露方式 |
| --- | --- |
| Vercel 前端 | 公网 HTTPS |
| `api.afhe.io` 反向代理 | 公网 HTTPS |
| Express | 仅回环地址 |
| DataXX | 仅回环/私网 |
| PostgreSQL | 仅回环/私网 |
| PostgreSQL/DataXX 管理端口 | 本演示中绝不对公网开放 |

### 11.5 发布协调

前端静态加密资源、后端对应的 WASM 资源、后端 manifest、当前密钥代次和 WASM ABI 必须作为兼容集合发布。哈希或 ABI 不匹配时必须失败关闭，不能静默使用异常材料加密。

不得将私钥解密材料加入前端环境、后端环境、DataXX 配置或部署脚本。

---

## 12. 测试与已验证行为

当前实现最近一次记录的验证结果包括：

- **19 项后端测试通过**；
- **15 项前端测试通过**；以及
- **前端生产构建通过**。

测试覆盖的行为包括：

- 钱包注册/登录服务行为，包括登录验签后明文绑定查询次数为零；
- 真实服务端 WASM 加密及随机 DER `Buffer` 输出；
- DataXX 等值匹配、未命中与歧义处理，以及故障时不回退明文；
- 密文配置与校验；
- 当前用户数据库视图隔离；
- 管理员数据库视图行为；
- 畸形和过大存储密文处理；
- 防止跨绑定密文暴露；以及
- 前端钱包和数据视图交互。

已部署的当前用户视图也已使用真实加密钱包注册进行验证。一条实测记录包含 **4,870 个有效十六进制字符**。该数字是实测样例，不是固定的密文长度保证。

此外，已使用现有绑定地址通过线上生产加密器生成新密文，并调用真实 DataXX 路径，成功返回同一绑定 ID；后端健康/就绪检查也已通过。这验证了密码学匹配路径，但不能替代最终的浏览器签名登录人工验收。

### 验收边界

- 钱包注册/登录成功证明 Accountly 应用路径可用，不代表覆盖所有钱包或浏览器组合。
- CipherString 存储和受控测试解密成功不能替代完整的 KeyXX/DataXX 上游回归测试。
- 上游完整 Go 测试套件并未记录为全部通过。
- 管理员全用户页面应在管理员登录后接受明确的最终线上人工验收，本说明书不假定该验收已经完成。

---

## 13. 安全边界与当前 PoC 限制

### 13.1 当前设计提供的能力

- 用于钱包注册和登录的 SIWE 钱包控制权证明。
- 一次性、短时有效且绑定意图的挑战。
- 邮箱/密码账户的 bcrypt 密码哈希。
- 带 HttpOnly Cookie 的服务端会话。
- 认证边界上的会话和 CSRF 轮换。
- 状态变更请求的 Origin 和 CSRF 检查。
- 钱包地址提交安全存储之前的公钥加密。
- 加密模式下，每次登录都由后端加密已验证的 SIWE 地址。
- DataXX 对密文字段执行 FHE 等值匹配，且不回退到明文。
- 拒绝多账户歧义匹配，并明确处理 DataXX 故障。
- 加密资源和注册密文提交的完整性及大小检查。
- 普通 Prisma 访问与 DataXX 密文访问的分离。
- 当前用户数据库视图的用户级过滤。
- 全用户演示视图的管理员访问限制。
- 应用不持有 FHE 私钥。

### 13.2 尚未提供的能力

1. **明文消除：** `wallet_bindings.normalized_address` 仍保存明文小写地址。
2. **无明文注册与再认证：** 尽管钱包登录已不再使用 `normalized_address`，这些流程仍使用该字段进行绑定检查。
3. **应用内解密：** 按本演示设计，不提供用户/管理员解密功能。
4. **生产级 DataXX 监管：** 当前 tmux 进程不是高可用服务。
5. **分布式事务保证：** 补偿和幂等可降低不一致，但不能替代对账。
6. **完整生产密钥生命周期：** 自动轮换、迁移、撤销和长期密钥保管尚未完成。
7. **生产可观测性：** 不承诺已具备全面监控、追踪、安全告警和运维看板。
8. **经过验证的灾难恢复：** 不承诺备份、恢复和恢复演练已经完成。
9. **每条内部链路的生产级 TLS/mTLS 加固：** 当前受控拓扑不能被理解为已完成的零信任部署。
10. **多链支持：** 当前钱包流程仅启用 EVM Sepolia。
11. **管理员视图的生产隐私语义：** 全用户密文展示是为了演示而有意放宽。

### 13.3 如何理解本演示中的加密

加密记录证明 DataXX 能够在真实账户流程中接收、保存、返回并对 KeyXX 密文执行 FHE 等值匹配。登录现已通过密文字段识别用户。由于注册和再认证仍保留明文绑定检查，当前系统应描述为**具有密文登录能力的双写加密持久化**，而不是完全隐私保护的账户数据库。

---

## 14. 生产化路线

### 阶段 1——使演示具备可重复运维能力

- 将 DataXX 从 tmux 改为受监管服务。
- 为 Express、PostgreSQL 和 DataXX 增加健康/就绪检查。
- 在版本化发布 manifest 中固定并验证所有加密资源。
- 为邮箱认证、钱包认证、加密和两个数据视图增加部署冒烟测试。
- 记录备份和恢复程序。

### 阶段 2——加固密文登录

- 为关联到不同绑定的密文记录增加持久化重复检测和对账。
- 测量 FHE 查询延迟，建立超时、容量和可用性目标。
- 为新密文登录、错误钱包拒绝、禁用账户和 DataXX 故障处理增加部署冒烟测试。
- 验证密钥代次轮换，确保既有登录密文记录仍然可用。

### 阶段 3——迁移并移除明文

- 为每个现有钱包绑定回填并对账密文。
- 用合适的受保护机制替换注册/再认证中剩余的明文检查。
- 只有在满足迁移和回滚条件后，才移除或严格限制 `normalized_address`。
- 更新演示视图和文档，使其反映新的存储边界。

### 阶段 4——加强一致性与恢复

- 增加 outbox 或持久化注册尝试日志。
- 对账孤立或缺失的密文记录。
- 为预写、事务、幂等重放和补偿失败增加指标与告警。
- 为部分完成的注册定义运维恢复程序。

### 阶段 5——生产安全与生命周期

- 实现密钥代次轮换和历史版本支持。
- 如果未来需要解密，定义谁可以在何处、按照哪种可审计流程执行。
- 增加私网链路保护、适当场景下的 mTLS、集中日志和告警。
- 开展依赖、WASM 供应链、API 授权和基础设施安全审查。
- 执行负载、故障注入、备份恢复和灾难恢复测试。

---

## 15. 实现源码索引

以下文件是维护人员最合适的阅读起点：

| 领域 | 源码 |
| --- | --- |
| 钱包 UI 状态机 | `client/components/WalletAuthPanel.js` |
| 钱包连接与 SIWE 辅助函数 | `client/lib/walletAuth.js` |
| 浏览器加密加载器 | `client/lib/walletCrypto.js` |
| 浏览器加密资源 | `client/public/wallet-crypto/` |
| 钱包围由 | `server/routes/wallet-auth.js` |
| 钱包加密发布路由 | `server/routes/wallet-crypto.js` |
| 钱包注册/登录协调 | `server/services/wallet-auth-service.js` |
| 密文持久化 | `server/services/wallet-ciphertext-service.js` |
| 当前用户存储视图 | `server/services/wallet-database-view-service.js` |
| 加密配置与注册校验 | `server/lib/wallet-crypto-config.js` |
| 绑定签名身份的后端登录加密 | `server/lib/wallet-address-encryptor.js` |
| 会话辅助函数 | `server/lib/session.js` |
| DataXX 连接与查询 | `server/lib/dataxx.js` |
| 运行时配置 | `server/config.js` |
| Prisma 数据模型 | `server/prisma/schema.prisma` |
| 当前用户数据库页面 | `client/app/profile/database/page.js` |
| 管理员数据库页面 | `client/app/admin/database/page.js` |

---

## 16. 术语表

| 术语 | 本说明书中的含义 |
| --- | --- |
| **Accountly** | 本仓库实现的演示账户应用 |
| **DataXX** | 用于持久化钱包密文并执行 FHE 等值匹配的服务端安全数据路径 |
| **KeyXX** | 用于公钥加密的密码学库和 WASM 组件 |
| **CipherString** | 使用 ASN.1 DER 编码的结构化密文容器 |
| **SIWE** | Sign-In with Ethereum，一种签名认证消息标准 |
| **WASM** | WebAssembly，注册时在浏览器、登录时在后端运行 KeyXX 加密实现 |
| **ABI** | JavaScript/WASM 接口约定；当前要求版本为 `1` |
| **密钥代次** | 公钥加密材料及其关联元数据的命名版本 |
| **双写** | 明文绑定数据与加密存储并存的当前阶段 |
| **预写** | 在提交 PostgreSQL 账户事务之前写入密文 |
| **幂等键** | 使重试归属于同一个逻辑认证请求的稳定标识 |
| **补偿** | 账户事务失败时，删除本次尝试预写的密文 |
| **预认证会话** | 用于将挑战绑定到浏览器尝试的临时会话状态 |
| **再认证** | 通过新的签名检查开启短暂敏感操作窗口 |
| **规范化地址** | 保留用于注册/再认证，并在登录时根据已验签签名者地址加密的小写 EVM 地址 |
| **FHE 私钥** | 有意排除在应用部署之外的解密密钥 |

---

## 总结

Accountly 现已演示一条完整路径：从现有 Web 界面出发，经过邮箱或钱包认证、SIWE 验证、浏览器端注册加密、绑定签名身份的后端登录加密、独立 Express 协调、PostgreSQL 账户持久化、DataXX 密文持久化与 FHE 等值匹配，最终由用户/管理员查看已保存记录。

钱包认证与地址加密仍是独立的密码学操作，登录通过仅加密已验签签名者地址将两者安全绑定。当前剩余的主要存储限制是注册和再认证仍保留明文规范化地址。下一个工程里程碑是经过验证的迁移和最终明文移除，同时补齐生产服务监管、密钥生命周期管理和对账能力。
