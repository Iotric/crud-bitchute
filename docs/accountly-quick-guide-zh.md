# Accountly 简明技术说明书

**钱包认证、KeyXX 地址加密，以及 DataXX 密文持久化与登录匹配**

**范围：** 当前 Sepolia 概念验证系统。钱包登录使用 DataXX FHE 密文等值匹配。双写存储仍保留明文规范化地址，用于注册重复检查和钱包再认证；明文尚未完全移除。

## 1. 应用实现什么功能

Accountly 演示两种认证方式和一条加密存储路径：

- **邮箱/密码：** 注册和登录使用 bcrypt 密码哈希，并与钱包用户共用 PostgreSQL 用户模型。
- **EVM 钱包：** Reown AppKit 连接钱包，通过一次性 SIWE 签名证明地址控制权，无需区块链交易或 Gas。
- **地址加密：** 注册时，浏览器使用 KeyXX WASM 和已发布公钥加密小写钱包地址；登录时，后端加密从已验证 SIWE 签名中恢复的地址。
- **安全持久化与匹配：** Express 校验注册密文并通过 DataXX 保存；登录对 `address_ciphertext` 执行 FHE 等值匹配，Prisma 管理普通账户事务。
- **数据查看：** 用户可查看本人记录；管理员可查看全部演示用户和密文，但不解密。

| 层次 | 当前部署 |
| --- | --- |
| 前端 | Vercel 上的 Next.js：`https://crud-bitchute.vercel.app` |
| 后端 | Express API：`https://api.afhe.io` |
| 钱包网络 | EVM Sepolia，命名空间 `eip155`，链 ID `11155111` |
| 内部服务 | Express：`127.0.0.1:5050`；DataXX PoC：`127.0.0.1:4101` |

## 2. 组件与架构

| 组件 | 职责 |
| --- | --- |
| Next.js 16、React 19、Tailwind CSS 4 | 现有 Accountly 界面和客户端工作流程 |
| Reown AppKit、WalletConnect、Ethers、SIWE | 钱包连接、身份提取和消息签名 |
| KeyXX WASM、JavaScript glue、WebCrypto | 注册时在浏览器公钥加密，登录时在后端生成绑定签名身份的查询密文 |
| Node.js、Express 5 | 认证、挑战、会话、校验、已验签地址加密和流程协调 |
| Prisma 6、PostgreSQL | 用户、钱包绑定、挑战、幂等、会话和审计数据 |
| DataXX、mysql2 | 通过 MySQL wire protocol 持久化密文并执行概率性 CipherString 的 FHE 等值匹配 |
| HttpOnly 会话、Origin/CSRF 检查 | 浏览器会话和状态变更请求保护 |

```text
Browser: Accountly UI + AppKit + SIWE + KeyXX WASM
                         │ HTTPS
                         ▼
              Express API at api.afhe.io
              SIWE 验签 → 加密已验签地址
                         │
             ┌───────────┴────────────┐
             │                        │
        Prisma ORM              mysql2 protocol
             │                        │
             ▼                        ▼
       PostgreSQL tables          DataXX PoC
       users, bindings,                  │
       challenges, sessions              ▼
                            secure.wallet_address_ciphertexts
```

浏览器不直接连接 PostgreSQL 或 DataXX。所有应用组件均不持有 FHE 私钥。

## 3. 钱包注册主流程

1. **连接：** 用户在 Sepolia 上连接钱包。更换钱包、网络或模式会重置待处理尝试。
2. **挑战：** 前端携带 `register` 意图调用 `POST /api/wallet-auth/challenges`。后端将五分钟 SIWE 挑战绑定到预认证会话、钱包、链和意图。
3. **签名：** 钱包签署准确消息，已签名草稿获得 `crypto.randomUUID()` 生成的幂等键。
4. **预检：** `POST /api/wallet-auth/verify-registration` 验证签名并检查已有绑定，不创建用户，也不消费挑战。
5. **加密：** 用户选择 **Complete registration** 后，浏览器按需初始化 KeyXX，加密小写地址，详见第 4 节。
6. **注册：** `POST /api/wallet-auth/register` 提交挑战 ID、签名、加密钱包对象和同一幂等键。
7. **验证与保存：** 后端再次验签、校验密文，通过 DataXX 预写密文，并执行 Prisma 账户事务。
8. **建立会话：** 成功后消费挑战、轮换会话/CSRF 状态并返回公开用户，前端进入 onboarding。

签名用于证明钱包控制权，加密用于保护存储表示，两者是不同的安全操作。

## 4. 钱包地址加密

### 4.1 加密什么、何时加密

加密输入是**小写 EVM 钱包地址**。注册时在浏览器加密后安全存储；登录时在 SIWE 验签后由后端单独加密。邮箱认证不使用钱包加密。

登录请求只包含挑战 ID、签名和幂等键。查询密文由后端根据已验证的签名者地址生成，而不是由客户端提交。任何组件都不会解密已保存的值。

### 4.2 浏览器加密步骤

1. 通过 `GET /api/wallet-crypto/config` 读取当前加密配置。
2. 通过 `GET /api/wallet-crypto/pkb/:generation` 获取所选代次的公钥。
3. 从前端 `/wallet-crypto/` 加载 `keyxx-wallet.mjs`、`keyxx-wallet.wasm` 和 `manifest.json`。
4. 校验预期字节长度和 SHA-256 哈希，并要求 WASM ABI 版本为 `1`；不匹配时失败关闭。
5. 使用当前公钥代次初始化 KeyXX 加密器。
6. 将地址规范化为小写，使用公钥和 WebCrypto 随机源加密。
7. 返回 `encryptedWallet` 对象，包含 Base64URL 密文及密钥代次、格式和算法。

| 属性 | 当前值 |
| --- | --- |
| 密钥代次 | `keyxx-poc-modern-v1` |
| 算法 | `keyxx-cipherstring-public` |
| 业务格式 | `keyxx-cipherstring-asn1` |
| 传输格式 | ASN.1 DER CipherString 的 Base64URL（`asn1-base64url`） |

浏览器为同一已签名注册尝试保留密文。临时网络故障后重试时，无需重新初始化 WASM 或重新加密。

### 4.3 注册密文校验与存储格式

注册持久化之前，Express 检查：

- 仅包含支持的元数据字段；
- 密钥代次、格式和算法与当前配置一致；
- 密文为非空 Base64URL，且大小处于限制内；以及
- 解码值为结构可接受的 ASN.1 DER CipherString。

这些属于格式和协议校验，不是解密，也不能证明未来恢复出的明文。

密文表示形式如下：

```text
WASM: CipherString DER → Base64URL transport
Backend: Base64URL → DER validation → hexadecimal DER text
PostgreSQL BYTEA: UTF-8 bytes of that hexadecimal text
Display API: BYTEA → UTF-8 validation → complete ciphertext HEX
```

因此，`BYTEA` 字段保存的是十六进制文本字节，**不是原始 DER 字节**。应用只展示密文，不提供解密功能。

### 4.4 绑定签名身份的登录加密

后端加载同一套经过完整性校验的 `keyxx-wallet.mjs`、`keyxx-wallet.wasm`、manifest 和公钥，仅加密从已验证 SIWE 消息中恢复的规范化地址，并生成 DER `Buffer`。客户端提交的登录密文不会作为身份凭据：接受此类密文会让签名者替换为其他地址的密文，破坏签名与账户之间的绑定。

## 5. DataXX 持久化、幂等与重试

安全表 `secure.wallet_address_ciphertexts` 记录绑定 ID、命名空间、链 ID、密文、密钥代次、格式和时间戳。

注册协调两条存储路径：

1. 根据预认证会话和幂等键生成稳定的尝试身份。
2. 通过 DataXX 预写密文。
3. 在一个 Prisma 事务中创建用户和钱包绑定、消费挑战并保存幂等结果。
4. 如果事务失败，尝试删除本次尝试写入的密文；补偿失败时记录经过清理的安全错误。
5. 重试时复用有效的签名草稿、密文和幂等键，不创建新的逻辑尝试。

这**不是**分布式原子事务。生产使用必须增加对账、孤立记录检测、指标和补偿失败告警。

## 6. 登录、会话与数据视图

### 钱包登录

登录挑战使用独立的 `login` 意图。验签后，后端加密已验签地址，将生成的 DataXX 密文封装提交到以下聚合查询：

```sql
SELECT wallet_binding_id, COUNT(*) AS match_count
FROM wallet_address_ciphertexts
WHERE namespace = ? AND chain_id = ? AND address_ciphertext = ?
GROUP BY wallet_binding_id
```

CipherString 使用概率性加密，同一地址每次得到的密文字节通常不同。DataXX 执行的是 FHE 等值判断，而不是密文字节比较。聚合形态同时规避了当前部署曾出现的普通 SELECT 空结果问题。

零命中表示钱包未注册；命中多个不同绑定 ID 会被判定为歧义并拒绝；DataXX 错误会失败关闭。系统不会回退到 `normalized_address`。唯一命中后，再通过 Prisma 按绑定 ID 读取记录，检查用户/绑定状态，消费挑战，保存幂等结果并轮换会话。

### 会话安全

默认会话有效期为一小时。会话使用 HttpOnly Cookie 和服务端 PostgreSQL 记录，写请求执行 Origin 与 CSRF 校验。认证和退出时轮换会话/CSRF 状态。钱包再认证提供十分钟敏感操作窗口，例如为无密码钱包账户设置密码。

### 数据库展示页面

| 页面与 API | 可见数据 |
| --- | --- |
| `/profile/database` → `GET /api/users/me/database-view` | 仅当前用户的公开账户、绑定及密文元数据/HEX |
| `/admin/database` → `GET /api/admin/database-view` | 全部演示用户、绑定和完整密文 HEX；需要管理员会话 |

两个页面均不解密数据，也不返回密码哈希。宽松的管理员展示是演示需求，不是生产隐私模式。

## 7. 当前边界与下一步

- **明文仍存在：** `wallet_bindings.normalized_address` 仍用于注册重复检查和钱包再认证。登录已不再使用该字段，但当前仍属于双写，不是无明文存储。
- **PoC 运维：** DataXX 当前是受控 tmux 进程，生产服务监管和高可用尚未完成。
- **范围有限：** 仅启用 EVM Sepolia，应用不提供解密流程。
- **下一里程碑：** 对账现有密文记录，增加生产级唯一性/歧义控制，完成迁移和回滚验证后移除或严格限制明文。
- **生产加固：** 增加受监管服务、健康检查、备份恢复测试、密钥轮换、监控和持久化注册对账。

简而言之，Accountly 已演示钱包签名、浏览器注册加密、绑定签名身份的后端登录加密、DataXX 密文持久化，以及基于 FHE 等值匹配的用户识别。剩余关键架构工作是移除明文并补齐生产运维控制。
