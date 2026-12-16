# Accountly 钱包地址 DataXX/FHE 密文化实施计划

> 文档状态：第一阶段浏览器端到端双写已验收；生产化与第二阶段待实施
>
> 编制日期：2026-12-16
>
> 适用项目：`crud-bitchute`（产品名 Accountly）
>
> 参考项目：DataXX、KeyXX Core
>
> 目标环境：Vercel 前台、独立 Accountly API 服务器、现有 PostgreSQL 实例
>
> 估算口径：1 名全栈工程师主导，1 名熟悉 C/Go/DataXX 的工程师提供阶段性支持；人日为工程估算，不等同于日历承诺。

---

## 0. 实施状态快照（2026-12-16）

### 0.1 已完成并通过实测

- 已确认服务器现有 Go 1.25.4、GNU Make 4.3，并安装 Clang 18.1.3 及所需构建工具。`make native` 和 `make -C keyxx.core.c test` 已通过，原生 smoke 与 ASN.1 兼容性检查成功。
- 已将排除密钥、`.env*` 和构建产物后的最小 DataXX 源码树上传到 `/opt/dataxx-poc/src/`。已使用当前核心重新构建 SDK v8 与 card 静态库，未混用旧核心动态库。
- 用户已分别上传旧、新两套非生产材料。新包位于 `/opt/dataxx-poc/fixtures/keyxx-core-modern/`。新 `pkb` 经当前核心原生加载确认 `has_pk2=1`；新 `dictb.kxxopt` 为格式版本 11，与当前核心要求一致。旧包失败原因分别为 `has_pk2=0` 和优化字典版本 8。
- 真实原生钱包地址 PoC 已通过，日志 `/opt/dataxx-poc/cipher-poc-modern.log` 返回 `WALLET_CIPHER_STRING_POC_OK`。同一地址的两次独立公钥加密、ASN.1 往返、受控测试解密、同地址等值及异地址非等值均成功。
- `sdk_types_test` 已通过，日志 `/opt/dataxx-poc/sdk-types-modern.log` 返回 `sdk v6 types ok`。已通过 Go overlay 应用当前核心链接参数和 `node_hook.c` 兼容补丁，不覆盖远端原始源码；全部 Go 包和测试目标已编译通过。
- 原 DataXX PoC 已在 `127.0.0.1:4100` 验证 PostgreSQL 写入、同地址等值和异地址非等值，并确认应用普通表未授权给 DataXX 角色。该实例继续与业务实例隔离。
- 已使用 Emscripten 3.1.74 构建浏览器目标 WASM。随机数强制来自 WebCrypto `getRandomValues`；导出表检查未发现私钥加载、解密或 `kxx_*` 接口。Node/WASM 测试返回 `WALLET_WASM_POC_OK`。
- 独立原生测试域已使用非生产 `skb` 验证 5 份 WASM 密文，全部解密正确；同地址 3 次等值比较全部相等，异地址比较均不相等，返回 `WALLET_WASM_NATIVE_VERIFY_OK`。私钥未进入 Accountly、DataXX 或浏览器发布目录。
- WASM 密文经 DataXX 直写 PostgreSQL 已通过，返回 `DATAXX_WASM_DIRECT_WRITE_OK`。实测确认 `code_type=0` 在 PostgreSQL `BYTEA` 中保存的是**密文十六进制文本的字节**，不是原始 ASN.1 DER；十六进制解码后与 WASM 输出逐字节一致，DataXX 等值运算会先解码。
- Accountly 的 Node.js `mysql2` 独立通道已实测写入隔离 PoC 记录并核验存储，返回 `ACCOUNTLY_DATAXX_WASM_WRITE_OK`。后端 4 项测试、前端 3 项测试均通过；Next.js 使用 Webpack 的完整生产构建通过。
- 已创建 `secure.wallet_address_ciphertexts`，字段与本计划 7.2 节一致。DataXX 角色仅具有该 Schema/表所需的最小权限；未修改 `public.wallet_bindings` 或现有用户表。
- 新业务 DataXX 实例仅监听 `127.0.0.1:4101`，只声明 `secure.wallet_address_ciphertexts`。为兼容当前 DataXX 的两个实际限制，独立实例固定使用 `secure` 作为启动 Schema，且逻辑表名与物理表名相同：当前 PostgreSQL 执行层会忽略按查询传入的 Schema，而客户端密文 INSERT 会绕过拓扑改名。未通过放宽校验或更换旧核心规避这些限制。
- 业务密文服务已完整通过固定 UUID 预写、固定 ID 重试复用、存储字节一致性和补偿删除，返回 `ACCOUNTLY_SECURE_WALLET_SERVICE_OK prewrite=yes retry_reused=yes byte_exact=yes compensation=yes`。
- Accountly v2 已部署并通过 systemd 切换，v1 文件和旧服务单元备份仍保留。当前后端以 `WALLET_PRIVACY_MODE=dual_write` 运行，本地及 `https://api.afhe.io/api/health/ready` 健康检查通过。
- 公钥发布已验证：13,050,571 字节，SHA-256 为 `8ecbb8f12d8f58b026299bdacfb41306dc5ed8e4dfd23f1dac19ad030d11346f`。WASM 发布清单配置有效，WASM 为 59,840 字节，JS glue 为 85,100 字节；服务器只发布公钥，不发布私钥。
- 提交 `5574d6b` 已推送到 `main`，Vercel 已发布新版前端和静态 WASM 资源。
- **线上浏览器端到端注册双写已通过。** 使用新的 Sepolia 测试钱包完成连接、真实签名、验签、公钥下载、浏览器 WASM 加密和注册，账户成功创建并进入 onboarding/profile。本次环境中，约 13 MB 公钥从下载到可提交注册约耗时 94 秒；这只是单次实测，不作为性能承诺。
- 数据库以管理身份只读核验：该钱包仅返回一条绑定，`wallet_binding_id = ciphertext_id`，`address_ciphertext` 的 `BYTEA` 存储长度为 4,846 字节，`key_generation = keyxx-poc-modern-v1`，`cipher_format = keyxx-cipherstring-asn1`；未输出密文内容。
- 已退出并使用同一新钱包重新登录，成功回到原账户资料页。登录请求只提交挑战 ID 和签名，不携带密文，也不需要重新初始化 WASM。
- 提交 `fb16294` 已推送到 `main`。Vercel 线上脚本已确认不再使用旧的 `Object.hasOwn` 空结果判断，新版钱包登录回归通过。
- 原空 `encryptedWallet` 草稿问题已修复：空结果不再作为已完成的加密尝试缓存，有效密文和幂等键在临时失败后继续复用。新增两项异常恢复测试后，前端 5 项测试全部通过，完整 Webpack 生产构建通过。
- **线上临时网络失败重试已通过。** 使用另一个未注册的 Sepolia 钱包完成真实签名和验签；第一次注册请求仅在浏览器内模拟网络失败、不到达服务器，第二次正常发送并成功建号。两次请求正文哈希及幂等键哈希分别完全一致，第二次未重新初始化 WASM 或生成新密文。测试拦截和哈希审计状态已清理。
- 重试注册账户的数据库只读核验通过：仅返回一条绑定，`wallet_binding_id = ciphertext_id`，`BYTEA` 存储长度为 4,870 字节，`key_generation = keyxx-poc-modern-v1`，`cipher_format = keyxx-cipherstring-asn1`；未输出签名、幂等键或密文内容。

### 0.2 尚未通过或尚未实施的项目

- 当前是第一阶段双写，`wallet_bindings.normalized_address` 仍保存明文地址；第二阶段 HMAC 登录索引、历史回填和明文移除尚未实施，因此不能宣称数据库已不再暴露钱包地址。
- DataXX 当前仍是受控 tmux 会话中的独立实例，不是生产 systemd 服务。生产 TLS/mTLS、持久化清理任务、监控、备份恢复和告警尚未完成。
- 完整 `go test ./... -count=1` 仍非全绿。已有记录包括 fraction 能力、pattern predicate、空字符串 NULL sentinel、fraction round 精度差异，以及部分测试进程被系统杀死。这些结果不能记为通过，也不得以本次 CipherString 链路成功替代上游完整回归。
- 本轮构建最初因本机 `process.execPath` 指向桌面程序而出现 Crashpad 工作进程异常；改用独立 Node 后又遇到内存分配失败。可用分页虚拟内存恢复至约 3.7 GB 后，使用独立 Node 和 4 GB 堆上限重新执行 Webpack 构建，编译、类型检查、页面数据收集、9 个静态页面生成及构建追踪全部通过。早期失败保留为环境诊断记录，不覆盖最终成功结论。

### 0.3 下一阶段入口

1. 将 DataXX 业务实例迁移为受控 systemd 服务，增加孤立记录清理、运行监控、备份和回滚演练。
2. 在双写稳定运行后实施 HMAC 登录索引、历史回填和明文移除，并重新执行完整隐私验收。
3. 将完整 Go 测试中的既有失败单列为上游兼容任务，不跳过失败包或混用旧核心库替代修复。

关键证据包括 `cipher-poc-modern.log`、`sdk-types-modern.log`、`go-compile-all-modern.log`、`wallet-proxy-client.log`、WASM/原生对照测试，以及 Accountly 业务密文服务的成功输出。旧失败证据仍保留，不计为当前成功结果。

---

## 1. 文档目的

本文用于指导 Accountly 在保留现有钱包注册、SIWE 验签、登录、资料管理和会话体系的前提下，完成以下改造：

1. 在现有服务器部署 DataXX 数据代理及必要的管理组件。
2. 让 DataXX 挂载当前 PostgreSQL 实例，但使用独立 Schema、数据库角色和最小权限。
3. 在 Accountly 前端增加按需加载的 WASM 加密组件。
4. 使用 DataXX/KeyXX 的 FHE 公钥材料，在浏览器端将钱包地址加密为标准 CipherString ASN.1 密文。
5. 由 Accountly 后端接收密文，通过 DataXX 的 MySQL 协议接口写入 PostgreSQL `BYTEA` 列。
6. 第一阶段保留现有明文登录链路，完成双写与密文能力验证；第二阶段通过 HMAC 查找索引移除明文地址持久化。
7. 建立密钥代次、格式版本、失败补偿、迁移、回滚、测试和运维验收机制。

本文不包含任何真实私钥、密码、DSN、Token 或生产密钥材料。

---

## 2. 当前基础与已确认约束

### 2.1 Accountly 当前基础

- 前台为 Next.js/React，部署于 Vercel。
- 独立后端为 Node.js/Express，通过 `https://api.afhe.io` 提供服务。
- 数据访问使用 Prisma，直接连接 PostgreSQL。
- 钱包认证使用 Reown AppKit、WalletConnect 和 SIWE。
- 当前仅支持 EVM 地址和 Sepolia，链 ID 为 `11155111`。
- 钱包注册和登录使用一次性挑战、验签、防重放、幂等键和服务端会话。
- `wallet_bindings.normalized_address` 当前保存规范化明文地址，并参与唯一约束和登录查询。
- 邮箱密码认证与钱包认证共用 `users.id` 用户体系。

### 2.2 DataXX 当前产品边界

- 当前活动组件为 `dataxx-mysql-server` 和 `keyxx.core.c`。
- `dataxx.v9` 与 `keyxx.sdk.v7` 仅作历史或独立 SDK 参考，不接入本次代理运行链路。
- DataXX 对应用提供 MySQL wire protocol，后端可连接 MySQL 或 PostgreSQL。
- PostgreSQL 通过 `BYTEA` 保存密文，不提供原生 PostgreSQL 客户端协议入口。
- KeyXX Core 提供 CipherString 公钥加密及 ASN.1 序列化接口。
- DataXX 中心代理严格运行于 SK-free 模式，不加载 FHE 私钥，不解密数据库值或结果。
- 密文能力必须同时满足原语、元数据授权、安全策略和回归测试，不能仅凭文档词汇认定可用。
- 公钥加密材料必须满足 DataXX 当前版本要求；是否包含所需的 `pk2` 及扩展材料必须通过 PoC 验证。

### 2.3 对方案的关键修正

1. **浏览器不得直接连接 DataXX。** 浏览器只访问 Accountly HTTPS API；DataXX 仅监听内网或本机地址。
2. **Prisma 不能直接改为连接 DataXX。** 现有 Prisma PostgreSQL 驱动与 DataXX 的 MySQL 前端协议不同，需要新增独立 MySQL 数据访问通道。
3. **公钥加密不等于现有后端完全看不到地址。** 当前 SIWE 流程仍需明文地址验签；首期安全目标是消除或隔离持久化明文，而不是重新定义 Accountly 后端的信任边界。
4. **不能对随机密文字节直接承担唯一约束。** 同一地址每次公钥加密可能产生不同密文。
5. **保留明文的双写阶段不是最终隐私目标。** 只有移除或真正隔离明文地址后，才能宣称降低了数据库泄露造成的地址暴露风险。
6. **DataXX 写入与 Prisma 事务不是同一个数据库事务。** 必须实现预写、补偿、幂等和清理机制，不能接受静默丢失密文。

---

## 3. 建设目标与非目标

### 3.1 第一阶段目标：密文链路可用

- DataXX 在现有服务器稳定运行，并挂载当前 PostgreSQL。
- WASM 能使用指定代次的公钥材料加密合法 EVM 地址。
- Accountly 后端能通过 DataXX 将 CipherString 密文写入 PostgreSQL。
- 能通过 DataXX 执行经过验证的密文等值查询。
- 现有钱包注册、登录、退出和资料流程不发生回归。
- 密文写入失败可观测、可重试、可补偿。
- 此阶段保留明文地址，仅用于验证和过渡，不作为最终隐私验收。

### 3.2 第二阶段目标：移除明文持久化

- 新增带密钥的地址查找摘要，维持快速登录和唯一约束。
- 数据库不再持久化明文钱包地址。
- Accountly 普通业务数据库角色不能读取密文安全 Schema。
- 历史明文地址完成迁移、核验和清理。
- 日志、审计、会话、幂等结果和 API 响应不新增明文或原始密文泄漏。
- 明文移除后可回滚至兼容版本，但不得要求恢复已删除明文才能登录。

### 3.3 非本期范围

- 不实现浏览器端 FHE 解密；如后续需要，必须单独评审私钥托管和浏览器安全风险。
- 不把 FHE 私钥部署到 Accountly、DataXX、Vercel 或公开 WASM 资源。
- 不改造邮箱密码字段、用户资料、会话内容为 FHE 密文。
- 不支持 Solana、合约钱包、跨链地址或多链统一身份。
- 不在首期实现多机高可用、跨地域容灾或 DataXX 多活。
- 不承诺所有 SQL 均可在密文上执行。
- 不在缺少真实材料、后端和目标负载测试的情况下作出生产性能承诺。

---

## 4. 总体技术决策

| 编号 | 决策 |
|---|---|
| D-01 | DataXX 使用当前活动 Go 模块与 `keyxx.core.c`，禁止接入历史 `dataxx.v9` 运行路径 |
| D-02 | 浏览器只访问 Accountly API，DataXX、PostgreSQL 和管理 Agent 均不向公网开放 |
| D-03 | Accountly 现有 Prisma 连接保持不变，新增 `mysql2` 或等价 MySQL 驱动访问 DataXX |
| D-04 | 钱包地址使用 CipherString，传输内容为 ASN.1 字节的 Base64URL 编码 |
| D-05 | 浏览器只获得公钥加密所需材料，不获得 `skb` 或任何服务端秘密 |
| D-06 | DataXX 与 Accountly 使用不同的 PostgreSQL 角色，密文数据放入独立 `secure` Schema |
| D-07 | 第一阶段保留 `normalized_address`，以双写方式验证链路，并明确其过渡性质 |
| D-08 | 第二阶段以 `address_lookup_hmac` 承担登录查找与唯一约束，不再持久化明文地址 |
| D-09 | HMAC 密钥与 FHE 私钥完全独立；HMAC 只用于索引，不用于加密或替代 SIWE |
| D-10 | 密文记录必须携带 `key_generation`、`cipher_format` 和算法标识 |
| D-11 | 公钥包和 WASM 文件必须具有版本、长度和 SHA-256 完整性元数据 |
| D-12 | 注册写入采用固定业务 UUID、DataXX 预写、PostgreSQL 提交和失败补偿；所有步骤支持安全重试 |
| D-13 | 未经验证不得扩大密文操作范围；首期只要求 CipherString 写入和等值比较 |
| D-14 | 默认功能开关保持关闭，按“本地 PoC → 双写 → 移除明文”逐阶段启用 |
| D-15 | 任何日志、异常或审计元数据均不得记录 FHE 私钥、HMAC 密钥、完整签名、Cookie、CSRF 或完整密文 |

---

## 5. 目标架构

```text
用户浏览器
  │
  ├─ Reown / WalletConnect
  │    └─ 连接钱包、获取地址、完成 SIWE 签名
  │
  ├─ Accountly 钱包前端
  │    ├─ 规范化并校验地址
  │    ├─ 按需加载公钥包和 WASM
  │    └─ CipherString 公钥加密
  │
  └─ HTTPS
       ├─ challengeId / signature / address（用于现有 SIWE 验签）
       └─ encryptedWallet { ciphertext, keyGeneration, format, algorithm }
                         │
                         ▼
              Accountly Node.js/Express
                ├─ Origin、CSRF、限流、会话和输入校验
                ├─ SIWE 验签及一次性挑战消费
                ├─ Prisma：用户、会话、挑战、幂等记录、HMAC 索引
                ├─ DataXX DAO：MySQL 驱动、参数化 SQL、超时和重试
                └─ 审计：只记录指纹、代次、结果和错误码
                    │                         │
                    │ 直接 PostgreSQL          │ MySQL wire protocol
                    ▼                         ▼
          PostgreSQL public Schema       DataXX（严格 SK-free）
          users / sessions /                 │ 仅加载 pkb/dictb
          wallet_bindings / HMAC             │ 不解密、不持有 skb
                                             ▼
                                  PostgreSQL secure Schema
                                  CipherString BYTEA 密文
```

### 5.1 端口与网络原则

- Accountly API 保持现有监听与反向代理方式。
- DataXX 数据平面优先监听 `127.0.0.1:4100`。
- DataXX 管理后台优先监听 `127.0.0.1:4080`。
- DataXX 服务 Agent 优先监听 `127.0.0.1:4090`，或按实际配置关闭。
- 防火墙和安全组不得向公网开放 `4080`、`4090`、`4100` 或 PostgreSQL 端口。
- 后续若跨主机部署，DataXX、Agent 和数据库链路必须启用经过验证的 TLS/mTLS。

---

## 6. 信任边界与数据分类

| 数据/材料 | 浏览器 | Accountly 后端 | DataXX | PostgreSQL | 说明 |
|---|---|---|---|---|---|
| 钱包明文地址 | 有 | 验签时短暂存在 | 原则上无 | 第一阶段有；第二阶段无 | 第二阶段不得写日志或持久化 |
| SIWE 签名 | 有 | 有 | 无 | 不保存原始签名 | 日志不得记录完整签名 |
| FHE 公钥 `pkb` | 有 | 有 | 有 | 可选保存公开元数据 | 必须校验版本与完整性 |
| 字典 `dictb` | 默认无 | 默认无 | 有 | 不作为业务数据保存 | 按 DataXX 运行要求部署 |
| FHE 私钥 `skb` | 无 | 无 | 无 | 无 | 只在独立、受控的客户端信任域使用 |
| 地址 CipherString | 有 | 有 | 有 | 有，`BYTEA` | API 和日志避免返回或记录原始密文 |
| 地址 HMAC | 无 | 有 | 无 | 第二阶段有 | 仅用于快速查找和唯一约束 |
| HMAC 密钥 | 无 | 有 | 无 | 无 | 与 FHE 密钥独立管理 |

> 注意：DataXX 的 FHE 不等于零泄漏。SQL 结构、普通字段、访问模式、候选集规模、字符串长度及经过批准的操作元数据仍可能可见。正式上线前必须复核 DataXX 当前泄漏策略。

---

## 7. PostgreSQL 与 DataXX 元数据设计

### 7.1 Schema 和角色隔离

建议在同一 PostgreSQL 实例中划分：

```text
accountly 数据库
├── public
│   ├── users
│   ├── sessions
│   ├── auth_challenges
│   ├── auth_requests
│   ├── audit_logs
│   └── wallet_bindings
└── secure
    └── wallet_address_ciphertexts
```

角色原则：

- `accountly_app`：继续访问 Accountly 普通业务表，不授予 `secure` Schema 的读取或写入权限。
- `dataxx_app`：仅访问 DataXX 元数据声明所需的物理表，不授予用户、会话、挑战等普通表权限。
- 管理操作使用独立管理通道，不在应用环境变量中放置超级用户凭据。
- 所有角色创建、授权和回收均通过评审过的迁移脚本执行，并纳入备份。

### 7.2 第一阶段密文表

`secure.wallet_address_ciphertexts` 建议字段如下，最终类型以 DataXX 元数据校验和 PoC 结果为准：

| 字段 | 建议类型 | 约束 | 用途 |
|---|---|---|---|
| `id` | UUID | 主键 | 由 Accountly 生成的固定操作/记录标识 |
| `wallet_binding_id` | UUID | 唯一 | 对应 `wallet_bindings.id` 的逻辑引用 |
| `namespace` | text | 非空 | 当前为 `eip155` |
| `chain_id` | text | 非空 | 当前为 `11155111` |
| `address_ciphertext` | BYTEA | 非空 | CipherString ASN.1 密文 |
| `key_generation` | varchar(64) | 非空 | 公钥/密文所属代次 |
| `cipher_format` | varchar(32) | 非空 | 当前为 `keyxx-cipherstring-asn1` |
| `created_at` | timestamptz | 非空 | 创建时间 |
| `updated_at` | timestamptz | 非空 | 更新时间 |

设计说明：

- 不对 `address_ciphertext` 建唯一索引。
- `wallet_binding_id` 在预写前生成，使重试和补偿具有稳定目标。
- 是否建立跨 Schema 外键需经 DataXX 写入兼容性验证；不能影响失败补偿和删除流程。
- 必须实测 42 字符 EVM 地址加密后的密文大小，并据此调整请求限制和存储规划。

### 7.3 DataXX 逻辑元数据

为元数据声明以下逻辑约束：

- 表：`wallet_address_ciphertexts`。
- `row_identity`：仅使用明文 `id`。
- `address_ciphertext`：逻辑类型 `cipherstring`，`encrypted: true`。
- 第一阶段只声明并验证 `eq` 能力；不默认开启排序、分组、连接或字符串变换。
- 其他字段保持明文，并明确其可见性。
- 公共结果类型、最大二进制长度和资源限制必须与真实 CipherString 密文相匹配。
- 元数据中的 DSN 只保存 `env://...` 引用，不保存真实凭据。

### 7.4 第二阶段登录索引

在 `wallet_bindings` 增加：

| 字段 | 类型/约束 | 用途 |
|---|---|---|
| `address_lookup_hmac` | char(64)，可空过渡 | 小写十六进制 HMAC-SHA-256 |

HMAC 输入必须包含明确、带版本的规范化结构，例如：

```text
HMAC-SHA-256(
  key = WALLET_LOOKUP_HMAC_KEY,
  message = "v1\0" + namespace + "\0" + chain_id + "\0" + lowercase_evm_address
)
```

要求：

1. 先用双写回填所有历史记录。
2. 对 `(namespace, chain_id, address_lookup_hmac)` 建唯一约束。
3. 登录先计算 HMAC 并查询绑定，不再依赖明文地址列。
4. 验证全部登录和管理路径均不读取明文后，再删除 `normalized_address`。
5. HMAC 密钥轮换需要双索引或重建索引方案，不与 FHE 密钥轮换混为一谈。

---

## 8. API 与前端接口设计

### 8.1 获取公钥加密配置

```http
GET /api/wallet-crypto/config
```

响应示例：

```json
{
  "algorithm": "keyxx-cipherstring-public",
  "format": "asn1-base64url",
  "keyGeneration": "generation-id",
  "publicKey": {
    "url": "/api/wallet-crypto/pkb/generation-id",
    "sha256": "public-bundle-sha256",
    "bytes": 0
  },
  "wasm": {
    "url": "/wallet-crypto/keyxx.wasm",
    "sha256": "wasm-sha256"
  }
}
```

要求：

- 该接口只返回公开材料及元数据，不返回私钥、字典秘密或服务器环境信息。
- `bytes`、哈希和代次必须来自实际发布清单，不得硬编码虚假值。
- 配置响应使用 `Cache-Control: no-store`；带代次的不可变公钥文件可长期缓存。
- 前端下载后校验长度和 SHA-256，再初始化加密器。

### 8.2 扩展钱包注册请求

现有请求体增加：

```json
{
  "challengeId": "existing-challenge-id",
  "signature": "existing-siwe-signature",
  "encryptedWallet": {
    "ciphertext": "base64url-ciphertext",
    "keyGeneration": "generation-id",
    "cipherFormat": "keyxx-cipherstring-asn1",
    "algorithm": "keyxx-cipherstring-public"
  }
}
```

校验要求：

- 挑战、签名和幂等键沿用现有规则。
- 密文 Base64URL 解码后必须有非零长度，且不得超过经 PoC 确定的合理上限。
- 只接受当前允许的算法、格式和活跃密钥代次。
- 密文字段纳入现有幂等请求摘要，禁止同键异请求。
- 不从密文字段接受用户 ID、角色、状态或其他权限参数。
- 不因为密文解析失败而返回内部堆栈、密钥路径或 DataXX DSN。

### 8.3 登录与资料接口

- 第一阶段登录继续使用现有明文规范化地址查询。
- 第二阶段登录使用 SIWE 验签得到的地址计算 HMAC 并查询。
- 登录不强制上传密文；只有需要额外密文等值验证时，才通过独立、经过评审的流程提交。
- `/api/users/me` 不返回原始 CipherString 密文。
- 管理接口只返回密钥代次、格式、写入状态和必要的短指纹，不返回完整密文。
- 前端资料页无需展示密文内容。

### 8.4 请求大小和超时

当前全局 JSON 请求限制不能未经验证直接放大。应：

1. 实测目标地址密文大小和 Base64URL 膨胀比例。
2. 优先为钱包注册路由设置独立、合理的请求体上限。
3. 为 WASM 初始化、公钥下载、DataXX 连接、查询和写入分别设置超时。
4. 将网络超时与业务失败区分，允许使用同一幂等键安全重试。

---

## 9. WASM 加密组件实施

### 9.1 构建范围

- 使用 Emscripten 或经过评审的等价工具链编译 KeyXX Core 的必要 C 子集。
- 只编译公钥加载、CipherString 公钥加密、ASN.1 序列化及其必要依赖。
- 不编译或导出私钥解密接口。
- 不使用 Go/cgo、DataXX 历史 ABI 或服务端文件系统作为浏览器运行依赖。
- 首期关闭多线程和共享内存要求，避免额外 COOP/COEP 部署复杂度；确需启用时单独评审。

### 9.2 建议模块结构

```text
client/
├── lib/
│   └── walletCrypto.js             # 懒加载、配置下载、校验、加密封装
├── components/
│   └── WalletAuthPanel.js          # 钱包签名后准备注册密文
└── public/wallet-crypto/
    ├── keyxx-wasm.js               # 生成的 JS glue，不作为手写业务代码维护
    ├── keyxx.wasm                  # 独立静态资源，不内嵌 Base64
    └── manifest.json               # 版本、哈希和构建信息

native/keyxx-wasm/                  # 如决定纳入本仓库，再新增
├── build-wasm.sh
├── exports.json
├── random_bridge.c                 # 仅在随机源审计后按实际需要实现
└── README.md
```

### 9.3 浏览器运行要求

- WASM 和公钥材料按需加载，不阻塞普通邮箱登录页。
- 密文、WASM 和公钥文件保持独立资源，不把大二进制/Base64 内联到 JavaScript 字符串。
- 使用浏览器安全随机源；必须审计原生代码的随机数调用，必要时通过 WebCrypto 桥接，禁止使用可预测随机源。
- 所有原生内存分配、字符串指针和密文字节均由封装层成对释放。
- 对空字符串、非法地址、超长输入、错误公钥、重复初始化和内存不足返回稳定错误。
- 加密前使用 `ethers.getAddress()` 等现有逻辑校验地址，再统一转为小写作为 CipherString 输入。
- 加密失败不得退化为“直接保存明文到 secure 表”。

### 9.4 PoC 通过条件

1. 公钥材料通过 DataXX 当前公钥加密能力检查。
2. WASM 对同一地址多次加密可产生不同密文，但均能被受控测试客户端正确解密为原地址。
3. DataXX 能解析写入的 ASN.1 CipherString。
4. DataXX 密文等值比较能够识别同一地址的不同密文。
5. 非目标地址不能被误判为相等。
6. 解密验证只在独立测试信任域使用非生产私钥完成，服务器仍不加载私钥。

---

## 10. Accountly 后端改造

### 10.1 新增模块

```text
server/
├── config.js
├── lib/
│   ├── dataxx.js                    # MySQL 连接池、超时和关闭
│   ├── wallet-crypto-config.js      # 公钥清单和代次校验
│   └── wallet-lookup.js             # 第二阶段 HMAC 规范化与计算
├── routes/
│   ├── wallet-auth.js               # 扩展注册请求和一致性流程
│   └── wallet-crypto.js             # 公钥配置及公开材料
├── services/
│   ├── wallet-ciphertext-service.js # DataXX 预写、查询、补偿和状态
│   └── wallet-auth-service.js       # 登录索引切换
└── test/
    ├── wallet-crypto-config.test.js
    ├── wallet-ciphertext.integration.test.js
    ├── wallet-auth.integration.test.js
    └── wallet-privacy.integration.test.js
```

### 10.2 DataXX 数据访问要求

- 使用独立 MySQL 连接池，不复用 Prisma 连接。
- 所有值使用参数绑定；标识符只能来自内部白名单。
- 设置连接、查询和写入超时，限制连接池大小。
- 服务关闭时停止接收新请求并关闭 DataXX 连接池。
- DataXX 不可用不应影响邮箱密码登录和普通资料读取。
- 对“必需要求密文的钱包注册”，DataXX 不可用必须明确失败，不得静默写明文代替。
- 对 DataXX 错误只保留可安全公开的错误码和追踪 ID。

### 10.3 注册一致性与幂等

现有 Prisma 事务同时创建用户、钱包绑定、挑战消费和幂等记录。增加外部 DataXX 写入后，按以下顺序实施：

1. 验证请求格式、密钥代次、密文长度和幂等键。
2. 验签但暂不消费挑战。
3. 生成固定的 `walletBindingId` 和密文记录 `id`。
4. 通过 DataXX 预写密文记录；使用固定 ID 检查或处理重复写入。
5. DataXX 成功后，在 Prisma 事务中创建用户、钱包绑定、消费挑战并写入幂等结果。
6. PostgreSQL 事务失败时，通过 DataXX 删除本次预写记录；补偿失败进入受控清理任务。
7. DataXX 失败时不提交 PostgreSQL 建号事务，挑战不被消费，允许在安全有效期内重试。
8. 已成功处理的同一幂等请求直接返回原结果，不重复创建用户或密文。
9. 定期清理超过时限且没有对应钱包绑定的孤立密文记录，并输出审计事件。

该方案避免“账户已创建但永远没有密文”，但允许出现短暂、无业务绑定且不可用的孤立密文；清理任务必须可观测。

### 10.4 删除与轮换

- 删除钱包绑定或用户时，同时处理对应密文记录。
- 删除失败不得被静默忽略；通过持久化清理任务重试并记录结果。
- FHE 密钥轮换遵循 DataXX 当前“单代次切换、重建/重加密、校验后切换”的约束。
- 不允许同一密文表长期混合不兼容代次。
- 轮换前完成备份、解密验证、密文等值验证和回滚演练。

---

## 11. 前端流程改造

### 11.1 注册流程

```text
连接钱包
  → 检查 Sepolia
  → 获取一次性 SIWE 挑战
  → 用户本人签名
  → 验证钱包可注册
  → 并行准备 WASM、公钥和地址密文
  → Complete registration
  → 后端验签、DataXX 预写、PostgreSQL 建号
  → 建立 Accountly 会话
  → 进入 onboarding
```

要求：

- 保留现有卡片、按钮、状态和页面样式。
- 增加“正在准备加密组件”“正在加密地址”“正在安全保存”等明确状态。
- 所有钱包授权和签名继续由用户本人确认。
- 用户取消签名、WASM 加载失败、公钥校验失败或写入失败时显示可恢复错误。
- 防止重复点击和重复提交；沿用现有身份去重和挑战取消逻辑。
- 相同钱包的重复账户/网络事件不得中断签名或加密流程。

### 11.2 登录流程

- 第一阶段保持现有登录体验。
- 第二阶段只改变后端索引，不要求用户额外操作。
- 钱包连接状态、签名状态和 Accountly 会话状态继续分离。
- 登出后继续使用已修复的 CSRF 刷新机制。

### 11.3 功能开关

建议使用明确的服务端配置：

```text
WALLET_PRIVACY_MODE=plaintext       # 当前行为，默认
WALLET_PRIVACY_MODE=dual_write      # 第一阶段：明文 + 密文
WALLET_PRIVACY_MODE=hmac_ciphertext # 第二阶段：HMAC 索引 + 密文，无明文
```

前端加密配置必须来自后端当前模式；模式切换需要与数据库迁移和回滚步骤一致。

---

## 12. DataXX 部署计划

### 12.1 部署前准备

- 备份当前 PostgreSQL，并验证恢复可用。
- 确认服务器 Go 1.25+、Clang、Make 和必要构建工具。
- 获取与 DataXX 版本匹配的非生产或生产专用公钥/字典材料。
- 核对公钥包是否满足公钥加密扩展要求。
- 准备独立系统用户、目录、环境文件和最小权限数据库角色。
- 确认磁盘容量，尤其是优化字典、日志、备份和迁移副本所需空间。

### 12.2 建议目录

```text
/opt/dataxx/releases/<version>/       # 只读发布文件
/opt/dataxx/current                   # 当前版本链接
/etc/dataxx/                          # 配置、元数据和密钥引用
/var/lib/dataxx/                      # 管理数据库及必要运行状态
/var/log/dataxx/                      # 脱敏日志或交由 journald
```

### 12.3 运行要求

- 使用独立低权限系统用户和 systemd 服务。
- 环境文件仅允许 root 与服务账户读取。
- 中心代理仅配置公钥和字典，不增加私钥启动参数。
- 管理控制库与 Accountly 业务数据分离；单机首期可使用独立 SQLite 文件。
- 管理服务与 Agent 不暴露公网，生产远程管理必须另行配置 TLS/mTLS。
- 配置进程重启、文件句柄、内存、连接数、日志轮转和健康检查。
- 部署后执行 DataXX 自带相关测试、SK-free 静态守卫和真实 PostgreSQL 集成测试。

---

## 13. 分阶段工作分解

### 阶段 0：设计确认与技术 PoC（3～5 人日）

| 工作 | 产出 | 验收 |
|---|---|---|
| 核对 DataXX 当前版本和材料 | 版本、依赖和材料清单 | 活动模块与文档一致 |
| 验证 CipherString 公钥加密 | 命令行/原生 PoC | 加密、受控解密和 ASN.1 解析通过 |
| 验证 PostgreSQL BYTEA 写入 | DataXX 测试表和元数据 | 密文可写入、读取和等值比较 |
| 测量密文和公钥大小 | 实测记录 | 能据此设置请求与存储上限 |
| 评审信任边界 | 安全决策记录 | 明确 Accountly 后端仍短暂可见明文 |

**门禁：** 如果公钥材料、CipherString 写入或等值比较任一不通过，停止 WASM 和业务改造，先解决 DataXX 基础问题。

### 阶段 1：DataXX 服务器部署（2～4 人日）

- 构建并安装 DataXX 与 KeyXX Core。
- 创建安全 Schema、物理表、数据库角色和 DSN 环境引用。
- 配置元数据、systemd、监听地址、健康检查和日志。
- 部署管理后端及必要 Agent，但保持仅本机/内网访问。
- 执行备份、启动、停止、重启、故障恢复和权限负向测试。

**交付物：** 可重复部署脚本、配置模板、systemd 单元、部署记录和基础验收报告。

### 阶段 2：WASM 加密器（4～7 人日）

- 搭建可复现 Emscripten 构建。
- 导出最小公钥加密 API，处理随机源和内存生命周期。
- 实现公钥包下载、哈希校验、懒加载和 JS 封装。
- 建立已知向量、错误输入、重复初始化和跨浏览器测试。
- 与 DataXX 联合验证密文兼容性。

**交付物：** WASM 构建脚本、静态资源清单、前端加密模块和测试报告。

### 阶段 3：Accountly 后端集成（4～6 人日）

- 新增公钥配置接口和 DataXX DAO。
- 扩展注册请求、输入校验和幂等摘要。
- 实现 DataXX 预写、Prisma 建号、补偿和孤立记录清理。
- 增加功能开关、指标、脱敏审计和错误码。
- 完成故障、重试、重复请求和 DataXX 不可用测试。

**交付物：** 后端模块、迁移、集成测试和一致性测试报告。

### 阶段 4：前端接入与双写上线（2～4 人日）

- 将 WASM 加密嵌入现有钱包注册流程。
- 保留现有页面和交互风格，补充加载、错误和重试状态。
- 在测试环境启用 `dual_write`。
- 验证邮箱注册/登录、钱包注册/登录、退出、资料设置和管理员流程。
- 灰度观察密文大小、延迟、失败率和补偿记录。

**交付物：** 前台功能、浏览器验收记录和双写上线记录。

### 阶段 5：HMAC 索引与移除明文（4～7 人日）

- 引入 HMAC 密钥和版本化规范化算法。
- 增加索引字段，回填历史记录并验证唯一性。
- 切换登录、查重、管理和注销路径到 HMAC。
- 删除明文列及其在响应、日志和文档中的依赖。
- 验证 Accountly 普通角色无法读取安全 Schema。
- 完成无明文状态的备份恢复和回滚演练。

**交付物：** 无明文版本、数据迁移报告、权限验证和最终验收报告。

### 13.1 总体估算

- 第一阶段（阶段 0～4）：约 **15～26 人日**。
- 第二阶段（阶段 5）：约 **4～7 人日**。
- 合计约 **19～33 人日**。
- 若 KeyXX C 随机源、WASM 内存模型或公钥材料需要实质修改，应单独追加评审和估算，不得压缩安全验证时间。

---

## 14. 测试与验收矩阵

### 14.1 原生与 WASM

| 场景 | 预期结果 |
|---|---|
| 合法 EVM 地址公钥加密 | 生成可解析 CipherString ASN.1 |
| 同一地址多次加密 | 密文可不同，受控解密结果一致 |
| 不同地址等值比较 | 不得误判相等 |
| 同一地址不同密文等值比较 | 经 DataXX 验证为相等 |
| 非法、空或超长地址 | 稳定拒绝，不崩溃、不泄漏内存 |
| 公钥哈希不匹配 | 拒绝初始化 |
| 旧代次或不匹配公钥 | 拒绝写入并给出安全错误 |
| 重复初始化/释放 | 无重复释放、明显泄漏或状态串用 |
| 服务器私钥检查 | DataXX 无私钥配置和加载路径 |

### 14.2 后端与数据库

| 场景 | 预期结果 |
|---|---|
| 正常钱包注册 | 用户、绑定、密文、挑战和幂等记录状态一致 |
| 同一幂等请求重试 | 不重复建号或写密文 |
| 同键不同请求 | 返回 409 |
| DataXX 预写失败 | 不创建用户，不消费挑战 |
| PostgreSQL 提交失败 | 密文补偿删除或进入可追踪清理任务 |
| DataXX 暂时不可用 | 钱包注册明确失败；邮箱登录不受影响 |
| 重复钱包注册 | 返回已注册，不产生额外绑定 |
| 普通数据库角色访问 secure | 权限拒绝 |
| DataXX 角色访问 users/sessions | 权限拒绝 |
| 超大密文或非法 Base64URL | 413/400 等稳定错误，无内部信息泄漏 |
| 删除用户或绑定 | 对应密文删除或进入可重试清理流程 |

### 14.3 前端与现有回归

- 邮箱注册、登录、退出和资料修改保持可用。
- 钱包连接、扫码、签名、注册、登录和连续退出后重新登录保持可用。
- 相同钱包重复事件不取消挑战。
- 退出后使用新的 CSRF 令牌。
- WASM 失败不显示虚假成功状态。
- 页面刷新和重复点击不会生成重复账户。
- 至少覆盖当前支持的桌面浏览器和移动 WalletConnect 流程。

### 14.4 第二阶段隐私验收

- 数据库普通业务表、安全表、会话、挑战、幂等结果和审计记录均无钱包明文地址。
- 应用日志、Nginx 日志、错误报告和备份元数据无新增明文地址。
- 备份中同样不存在明文地址。
- 登录、查重、禁用、注销和管理员操作均不依赖明文列。
- Accountly 普通角色无法读取密文表，DataXX 不持有解密密钥。
- 通过日志和源代码搜索确认不存在遗留明文写路径。

---

## 15. 发布、迁移与回滚

### 15.1 发布顺序

1. 备份并验证 PostgreSQL 恢复。
2. 部署 DataXX，但保持 Accountly `plaintext` 模式。
3. 部署支持密文的 Accountly 后端和前端，默认仍不启用新链路。
4. 在测试钱包上启用并观察双写。
5. 切换至 `dual_write`，完成全量回归。
6. 回填并验证 HMAC 索引。
7. 切换至 `hmac_ciphertext`，确认所有路径不依赖明文。
8. 单独执行明文列删除迁移，保留可验证备份和审计证据。

### 15.2 回滚原则

- WASM 或密文功能异常：第一阶段可从 `dual_write` 回到 `plaintext`，但应记录该期间密文完整性状态。
- DataXX 异常：钱包新注册可暂时停止，邮箱认证和普通资料读取保持可用。
- HMAC 切换异常：在明文列尚未删除前可回到双写；删除后不得依赖“恢复明文列”作为唯一回滚手段。
- 明文删除后的回滚版本必须继续支持 HMAC 登录和既有密文数据。
- 所有回滚均需验证挑战、会话、幂等记录及数据一致性，不能只回滚代码。

---

## 16. 监控与运维指标

建议至少监控：

- DataXX 进程、心跳、后端连接和元数据版本。
- DataXX MySQL 连接池使用、超时和错误率。
- WASM 加载成功率、公钥校验失败率和加密耗时。
- 钱包注册密文写入成功率、补偿次数和孤立记录数量。
- 地址密文字节大小的分布及异常增长。
- HMAC 回填数量、唯一冲突和登录失败变化。
- 非授权 Schema 访问和权限拒绝事件。
- 备份、恢复验证和清理任务结果。

日志只记录追踪 ID、用户/绑定的内部 UUID、密钥代次、操作结果和安全错误码；不得记录完整地址、密文、签名或秘密材料。

---

## 17. 主要风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| 公钥包缺少公钥加密扩展材料 | WASM 无法正确加密 | 阶段 0 先行验证并重建匹配材料 |
| C 随机源不适合浏览器 | 密文安全性不可接受 | 审计并桥接 WebCrypto，禁止静默使用弱随机源 |
| WASM 密文与 DataXX 格式不一致 | 写入或等值查询失败 | 固定核心版本，使用真实 ASN.1 联调和已知向量 |
| 密文远大于预期 | 请求失败、存储和性能压力 | 实测后设置上限，评估成本和容量 |
| Prisma 与 DataXX 协议不一致 | 无法直接复用现有 DAO | 保持双通道，新增 MySQL 驱动模块 |
| 两通道写入不一致 | 用户或密文孤立 | 固定 UUID、预写、补偿、幂等和清理任务 |
| 双写被误认为最终隐私保护 | 安全声明失真 | 文档和验收明确阶段性质，最终必须移除明文 |
| HMAC 索引设计不一致 | 登录失败或重复绑定 | 版本化规范化输入、唯一约束和全量回填校验 |
| 密钥轮换混用代次 | 历史密文不可用 | 按 DataXX 单代次切换流程克隆、重加密和验证 |
| 管理或数据端口暴露公网 | 未授权访问风险 | 仅本机/内网监听，防火墙复核，远程访问启用 TLS/mTLS |
| 安全能力被过度宣传 | 合规与信任风险 | 以 DataXX 当前覆盖矩阵、泄漏策略和真实测试为准 |

---

## 18. 最终完成定义（Definition of Done）

只有同时满足以下条件，才可将本任务标记为完成：

### 第一阶段

- [ ] DataXX 在服务器通过 systemd 稳定运行，重启后自动恢复。
- [ ] DataXX、管理 Agent 和 PostgreSQL 未暴露公网。
- [ ] WASM 公钥加密、密文写入和 CipherString 等值查询通过真实联调。
- [ ] 现有 Accountly 邮箱和钱包流程全部回归通过。
- [ ] 注册失败补偿、幂等重试和孤立记录清理经过故障测试。
- [ ] 数据库角色和 Schema 权限通过负向测试。
- [ ] 文档明确当前仍为明文 + 密文双写，不宣称已消除明文。

### 第二阶段

- [ ] 所有钱包登录和查重使用 HMAC 索引。
- [ ] 明文地址列及其日志、会话、响应和备份依赖已移除。
- [ ] 历史密文与绑定关系完成对账。
- [ ] 无明文状态下注册、登录、禁用、注销、备份恢复和回滚均通过。
- [ ] DataXX 和 Accountly 均无 FHE 私钥。
- [ ] 安全、性能、兼容性和运维证据已经归档。
- [ ] 实施文档、配置模板和实际部署状态保持一致。

---

## 19. 参考资料

DataXX 项目内：

- `README.md`
- `docs/PROJECT_REFERENCE.md`
- `dataxx-mysql-server/docs/PRODUCT_CONTRACT.md`
- `dataxx-mysql-server/docs/CIPHERTEXT_FUNCTION_COVERAGE.md`
- `dataxx-mysql-server/docs/SECURITY_LEAKAGE_POLICY.md`
- `dataxx-mysql-server/docs/CLIENT_PROXY.md`
- `dataxx-mysql-server/docs/DEPLOYMENT.md`
- `dataxx-mysql-server/docs/PRODUCTION_RUNBOOK.md`
- `keyxx.core.c/include/keyxx/sdk_types.h`
- `keyxx.core.c/include/keyxx/encdec.h`

Accountly 项目内：

- `docs/accountly-wallet-postgresql-migration-plan.md`
- `server/prisma/schema.prisma`
- `server/routes/wallet-auth.js`
- `server/services/wallet-auth-service.js`
- `client/lib/walletAuth.js`
- `client/components/WalletAuthPanel.js`

如实际实现与本文不同，应先更新对应决策、接口、迁移和验收标准，再进入生产发布。
