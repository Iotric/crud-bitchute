# Accountly Technical Guide

## Wallet Authentication, Browser-Side Encryption, and DataXX Persistence

**Document purpose:** Explain the current implementation, end-to-end workflows, components, deployment topology, security boundaries, and remaining production work.

**Implementation baseline:** The current `crud-bitchute` source tree and deployed Accountly proof of concept. This guide follows the implementation rather than the legacy MongoDB-based README.

---

## 1. Purpose and Audience

Accountly is a demonstration application that combines conventional account management, EVM wallet authentication, browser-side public-key encryption, and server-side ciphertext persistence through DataXX.

The project is intended to show that:

1. A user can create an account with an email address and password or with an EVM wallet.
2. A wallet user can prove control of an address by signing a one-time SIWE message, without submitting a blockchain transaction or paying gas.
3. During wallet registration, the browser can encrypt the normalized wallet address with a published KeyXX public key and a WebAssembly encryption component.
4. The backend can validate the registration ciphertext envelope, persist it through DataXX, and coordinate that write with the ordinary PostgreSQL account transaction.
5. Wallet login can encrypt the verified signer address on the backend and identify the user through DataXX FHE ciphertext equality, without plaintext lookup or decryption.
6. A signed-in user can inspect their own stored account, wallet binding, and ciphertext record.
7. An administrator can inspect all demo user and ciphertext records without decrypting them.

This guide is written for developers, technical evaluators, integrators, and operators who need to understand or extend the demo.

> **Important:** This is a working proof of concept, not a production-hardened custody, key-management, or privacy system. Wallet login uses DataXX ciphertext equality, but the dual-write design still retains plaintext normalized addresses for registration duplicate checks and wallet reauthentication.

---

## 2. Executive Overview

The application has three principal layers:

- **Frontend:** A Next.js application deployed on Vercel. It provides the existing Accountly user interface, wallet connection through Reown AppKit, SIWE signing, and on-demand KeyXX WASM encryption.
- **Application backend:** An independent Node.js/Express service exposed as `https://api.afhe.io`. It owns authentication, sessions, CSRF checks, wallet challenge verification, registration ciphertext validation, signature-bound login encryption, DataXX matching, business transactions, and demo data-view APIs.
- **Data layer:** PostgreSQL stores ordinary application records through Prisma. A separate DataXX access path stores encrypted wallet addresses in `secure.wallet_address_ciphertexts` through the MySQL wire protocol.

The design deliberately separates two operations that are easy to confuse:

- **Wallet authentication** proves that the user controls the private key corresponding to an EVM address. It uses a signature challenge.
- **Wallet-address encryption** transforms the address into ciphertext for protected storage and login matching. The browser performs it during registration; the backend performs it during login using the address recovered from the verified SIWE signature.

Wallet login queries `secure.wallet_address_ciphertexts.address_ciphertext` through DataXX FHE equality. It neither decrypts stored ciphertext nor accepts a client-supplied ciphertext as an identity credential.

### Public entry points

| Layer | Current address |
| --- | --- |
| Frontend | `https://crud-bitchute.vercel.app` |
| Backend API | `https://api.afhe.io` |
| Express listener | `127.0.0.1:5050`, behind the server-side TLS reverse proxy |
| DataXX demo listener | `127.0.0.1:4101`, not publicly exposed |

---

## 3. Current Implementation Status

| Capability | Current status |
| --- | --- |
| Email/password signup and login | Implemented with bcrypt password hashing |
| Shared application user model | Implemented in PostgreSQL through Prisma |
| EVM wallet connection | Implemented through Reown AppKit and WalletConnect |
| Supported wallet network | EVM Sepolia only, chain ID `11155111` |
| SIWE challenge and signature verification | Implemented for registration, login, and wallet reauthentication |
| Browser-side wallet-address encryption | Implemented with lazy-loaded KeyXX WASM for registration |
| Server-side verified-address encryption | Implemented with the same integrity-checked KeyXX WASM for login |
| Public-key and WASM integrity checks | Implemented with expected lengths and SHA-256 digests |
| DataXX ciphertext persistence and matching | Implemented for wallet registration and FHE equality-based login |
| PostgreSQL/DataXX write coordination | Implemented with prewrite, idempotency, and compensating deletion |
| Plaintext address removal | **Not implemented**; the current mode is `dual_write` |
| Ciphertext-based login | **Implemented**; no `normalized_address` lookup or plaintext fallback |
| Current-user database view | Implemented at `/profile/database` |
| Administrator all-user database view | Implemented at `/admin/database` |
| Application-side decryption | Not provided |
| Production-grade DataXX service management | Not complete; the current demo uses a controlled tmux process |
| Production HA, monitoring, backup/restore, and alerting | Not claimed by this implementation |

The administrator view and its API have been implemented and deployed. A final interactive production acceptance of the all-user table after administrator login should still be recorded separately; it should not be inferred solely from automated tests.

---

## 4. System Architecture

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

### Trust and network boundaries

- The browser communicates with the public Accountly API, not directly with PostgreSQL or DataXX.
- PostgreSQL and DataXX listeners should remain on private or loopback interfaces.
- The Express service is managed as `accountly.service` and runs from `/opt/accountly/releases/v2/server` in the current deployment.
- The DataXX business instance is a controlled demo process, not yet a production systemd service.
- The application, DataXX demo service, and browser do not hold the FHE private key. Controlled decryption testing in a separate trust domain is not an Accountly application feature.

---

## 5. Technology and Component Inventory

| Component | Role in Accountly | Implementation notes |
| --- | --- | --- |
| **Next.js 16 App Router** | Frontend pages, layouts, and client navigation | Deployed on Vercel |
| **React 19** | Interactive forms, wallet state, status messages, and data views | Wallet UI is implemented as a client component |
| **Tailwind CSS 4** | Visual styling | Preserves the existing Accountly interface |
| **Reown AppKit / WalletConnect** | Wallet discovery and connection | Supports browser wallets and WalletConnect-compatible wallets |
| **Ethers / SIWE** | Wallet identity handling and Sign-In with Ethereum messages | Signature only; no transaction and no gas fee |
| **EVM Sepolia** | Supported demonstration network | Namespace `eip155`, chain ID `11155111` |
| **KeyXX Core WASM** | Public-key encryption of the normalized wallet address | Lazy-loaded in the browser for registration and initialized on the backend for signature-bound login queries |
| **WebAssembly JavaScript glue** | Browser/Node.js-to-WASM ABI integration | ABI version must match the expected version, currently `1` |
| **WebCrypto randomness** | Random input required by encryption | Uses cryptographic randomness rather than ordinary pseudo-random helpers |
| **Node.js / Express 5** | Independent backend API | Handles both email and wallet authentication |
| **Prisma 6** | PostgreSQL ORM for ordinary application data | Does not model the DataXX-owned ciphertext table |
| **PostgreSQL** | Durable account, session, challenge, audit, and ciphertext storage | Ordinary and secure access paths are separated |
| **mysql2** | DataXX protocol client | Speaks the MySQL wire protocol to DataXX; this does not make the application database MySQL |
| **DataXX** | Secure ciphertext persistence and FHE equality path | Stores CipherString values and evaluates login equality without a private key |
| **bcrypt** | Password hashing | Used by email/password accounts |
| **PostgreSQL-backed sessions** | Login state | HttpOnly cookie plus server-side session record |
| **CSRF and Origin validation** | Browser request protection | Applied to state-changing requests |
| **systemd** | Accountly backend process management | Runs `accountly.service` |
| **tmux** | Controlled DataXX demo execution | Suitable for the current PoC only, not a production service manager |

### Browser encryption assets

The frontend publishes these assets under `client/public/wallet-crypto/`:

| Asset | Purpose |
| --- | --- |
| `keyxx-wallet.mjs` | JavaScript integration module |
| `keyxx-wallet.wasm` | KeyXX WebAssembly binary |
| `manifest.json` | Expected asset metadata, lengths, hashes, ABI, and encryption parameters |

The backend separately publishes the applicable encryption configuration and the public-key material for a requested key generation.

---

## 6. PostgreSQL and Secure Data Model

### 6.1 Ordinary Prisma-managed tables

| Table | Purpose |
| --- | --- |
| `users` | Common application identity for email and wallet users, including profile and account status |
| `wallet_bindings` | Connects a user to a wallet namespace, chain, and address |
| `auth_challenges` | Stores one-time SIWE challenges, intent, expiry, and consumption/cancellation state |
| `auth_requests` | Records idempotent wallet registration/login requests and their stable results |
| `sessions` | Stores server-side session state associated with the browser session identifier |
| `audit_logs` | Records security-relevant and administrative events |

The same `users.id` identity model is shared by email and wallet authentication. A wallet registration creates a user and a corresponding wallet binding. Email accounts use a bcrypt password hash; wallet-only accounts can use wallet reauthentication for sensitive operations.

### 6.2 Current plaintext binding field

`wallet_bindings.normalized_address` currently contains the lowercase wallet address. It supports:

- duplicate-wallet checks during registration; and
- binding verification during wallet reauthentication.

It is no longer used for wallet-login account lookup. Login instead derives its query ciphertext from the verified SIWE address and uses DataXX FHE equality. This field remains intentional in the current `dual_write` phase, so the demo **does not yet eliminate plaintext wallet addresses from the ordinary database**.

### 6.3 DataXX-managed ciphertext table

The secure table is:

```text
secure.wallet_address_ciphertexts
```

Its fields are:

| Column | Meaning |
| --- | --- |
| `id` | Stable ciphertext-record identifier |
| `wallet_binding_id` | Identifier of the associated wallet binding |
| `namespace` | Wallet namespace, currently `eip155` |
| `chain_id` | EVM chain ID, currently `11155111` |
| `address_ciphertext` | Encrypted wallet-address payload in PostgreSQL `BYTEA` storage |
| `key_generation` | Key generation used for encryption |
| `cipher_format` | Ciphertext container format |
| `created_at` | Creation timestamp |
| `updated_at` | Update timestamp |

This table is intentionally accessed through the DataXX query path rather than added as a Prisma model.

### 6.4 Ciphertext representations

The same encrypted value passes through several representations:

1. **WASM output:** A CipherString encoded as ASN.1 DER and then encoded with Base64URL for transport.
2. **Backend validation input:** The Base64URL string and its metadata.
3. **Secure storage:** The backend stores the UTF-8 bytes of the hexadecimal text representation of the CipherString DER value in the PostgreSQL `BYTEA` column.
4. **Database display:** The user/admin API decodes the `BYTEA` value as UTF-8, validates that it is lowercase/uppercase-compatible hexadecimal text of an acceptable size, and returns the complete ciphertext HEX string.

Consequently, `address_ciphertext` does **not** contain raw DER bytes directly. It contains the UTF-8 bytes of DER hexadecimal text.

Login uses a separate, freshly generated query value. The backend encrypts the verified address into a DER `Buffer`, places its hexadecimal representation in the DataXX transport envelope, and never depends on the browser supplying a login ciphertext.

Current encryption metadata:

| Property | Current value |
| --- | --- |
| Key generation | `keyxx-poc-modern-v1` |
| Business cipher format | `keyxx-cipherstring-asn1` |
| Public transport format | `asn1-base64url` |
| Algorithm identifier | `keyxx-cipherstring-public` |

---

## 7. End-to-End Workflows

### 7.1 Email/password signup

1. The user submits the existing Accountly signup form.
2. The frontend sends the request to `POST /api/auth/signup`.
3. The backend validates the input and checks account uniqueness.
4. The password is hashed with bcrypt; the plaintext password is not stored.
5. A row is created in `users`.
6. The backend establishes an authenticated session and returns the public user representation.
7. The frontend enters the authenticated application flow.

No wallet, SIWE signature, WASM module, or DataXX ciphertext is involved in this path.

### 7.2 Email/password login

1. The user submits credentials to `POST /api/auth/login`.
2. The backend finds the user and compares the password with its bcrypt hash.
3. Account status is checked before access is granted.
4. A fresh authenticated session is established.
5. The frontend loads the returned public user data.

The resulting session uses the same server-side session model as wallet authentication.

### 7.3 Wallet registration

Wallet registration has an explicit two-stage design: **verify availability first, encrypt and create the account second**.

#### Stage A — Connect and establish wallet identity

1. The user opens `/signup` and selects the wallet registration panel.
2. Reown AppKit opens the wallet connection interface.
3. The frontend extracts the wallet namespace, chain ID, and address.
4. The wallet must be connected to EVM Sepolia (`eip155:11155111`).
5. Changing the account, network, or registration mode resets the pending attempt and cancels the outstanding challenge where applicable.

A connected wallet is not treated as authenticated until a valid signature is verified.

#### Stage B — Create and sign a one-time challenge

1. The frontend requests `POST /api/wallet-auth/challenges` with the wallet identity and `register` intent.
2. The backend creates a SIWE challenge bound to:
   - the pre-authentication session;
   - the registration intent;
   - the wallet namespace, chain, and normalized address; and
   - a five-minute expiration window.
3. The frontend asks the wallet to sign the exact challenge message.
4. The signed draft receives a client-generated idempotency key from `crypto.randomUUID()`.

The signature proves wallet control. It does not authorize a blockchain transfer or smart-contract transaction.

#### Stage C — Verify registration availability

1. The frontend submits the challenge ID and signature to `POST /api/wallet-auth/verify-registration`.
2. The backend verifies the SIWE message, signature, wallet identity, intent, session binding, and challenge validity.
3. The backend checks whether the wallet is already registered.
4. The endpoint returns whether registration can continue.

This preflight step does **not** create a user and does **not** consume the challenge. Keeping the challenge available allows the final registration request to verify the same signed intent again.

If the wallet already exists, the UI asks the user to switch to sign-in instead.

#### Stage D — Encrypt the address in the browser

When the user selects **Complete registration**:

1. The frontend lazily loads the encryption configuration and assets.
2. It validates the JavaScript glue, WASM binary, and public-key material against the manifest's expected byte lengths and SHA-256 hashes.
3. It checks that the WASM ABI version is the required version `1`.
4. It initializes the KeyXX encryptor for the published key generation.
5. It normalizes the wallet address to lowercase.
6. It encrypts the normalized address with the published public key and WebCrypto-backed randomness.
7. It returns an `encryptedWallet` object containing the ciphertext and its generation, format, and algorithm metadata.

The ciphertext draft is retained for a retry of the same registration attempt. A transient final-request failure does not force the user to initialize WASM or encrypt again.

#### Stage E — Final registration

1. The frontend sends `POST /api/wallet-auth/register` with:
   - `challengeId`;
   - `signature`;
   - `encryptedWallet`; and
   - the draft's `Idempotency-Key`.
2. The backend verifies the signature and challenge again.
3. The backend validates the encrypted wallet envelope:
   - only supported metadata fields are accepted;
   - key generation must match the published generation;
   - cipher format and algorithm must match the active configuration;
   - the ciphertext must be non-empty Base64URL;
   - encoded and decoded sizes must remain within configured limits; and
   - the decoded value must be a structurally acceptable ASN.1 DER CipherString.
4. The backend derives a stable request identity from the pre-authentication session and idempotency key.
5. The ciphertext row is prewritten through DataXX.
6. A Prisma transaction creates the user, creates the wallet binding, consumes the challenge, and stores the idempotent request result.
7. If the PostgreSQL transaction fails, the backend attempts to delete the ciphertext row created by this attempt.
8. If compensation itself fails, the backend records a sanitized security error; it does not pretend that the registration succeeded.
9. On success, the backend rotates the session identifier and CSRF token, establishes the authenticated HttpOnly cookie session, and returns the public user object.
10. The frontend completes login and enters onboarding.

#### Retry and consistency behavior

- Repeating the same registration attempt uses the same idempotency key.
- The same signed draft and already-encrypted value are reused where still valid.
- The stable ciphertext identity prevents a retry from intentionally creating unrelated ciphertext records.
- A new wallet, chain, mode, or cancelled challenge starts a new attempt.
- There is no distributed atomic transaction across Prisma/PostgreSQL and DataXX. Prewrite plus compensating deletion is a best-effort consistency mechanism and must be monitored in any production evolution.

### 7.4 Wallet login

1. The user opens `/login`, connects the wallet, and selects Sepolia.
2. The frontend requests a challenge with the independent `login` intent.
3. The user signs the SIWE message.
4. The frontend calls `POST /api/wallet-auth/login` with only the challenge ID, signature, and an idempotency key.
5. The backend verifies the signature, session binding, intent, expiry, and one-time challenge state. The login verification path performs no plaintext binding lookup.
6. The backend initializes its integrity-checked KeyXX WASM encryptor and encrypts the normalized address recovered from the verified signature.
7. It wraps the DER `Buffer` in the DataXX ciphertext transport envelope and runs an aggregate query over `wallet_address_ciphertexts`, constrained by namespace, chain ID, and `address_ciphertext = ?`, grouped by `wallet_binding_id`.
8. DataXX evaluates CipherString FHE equality. Because encryption is probabilistic, this is deliberately not a comparison of identical ciphertext bytes. The aggregate shape avoids the plain-SELECT empty-result behavior observed on the current deployment.
9. Zero matches produce the unregistered-wallet response; multiple distinct binding IDs produce an ambiguity error; DataXX errors fail closed. None of these cases falls back to `normalized_address`.
10. For one match, Prisma loads the binding by its returned ID. The backend checks user/binding status, consumes the challenge, updates login metadata, and stores the idempotent result.
11. It rotates the session and CSRF state and returns the public user data.

The client never supplies the login query ciphertext. This is essential: public-key ciphertext alone does not prove which address the SIWE signer controls. Encrypting the verified address on the backend keeps the signature and the DataXX identity query bound to the same wallet. No decryption occurs.

### 7.5 Session lifecycle and request protection

- The default session lifetime is one hour unless `SESSION_TTL_MS` is configured otherwise.
- The browser receives an HttpOnly session cookie.
- Authentication and logout rotate session/CSRF state to reduce fixation and stale-token risk.
- State-changing browser requests are protected by Origin checks and CSRF validation.
- Public user responses do not include the password hash. Where relevant, they expose only a boolean such as `hasPassword`.

### 7.6 Profile and sensitive operations

Authenticated users can access the standard profile functions under `/profile`.

For account security:

- Email/password users can change their password through `PATCH /api/users/me/password` by supplying the current password and a valid new password.
- Wallet-only users can establish a password through the wallet reauthentication flow.
- Wallet reauthentication uses a fresh signed challenge and grants a ten-minute sensitive-operation window.
- Sensitive actions such as setting a password for a passwordless account or deleting the account use this reauthentication boundary where applicable.
- Account deletion deletes the user through a Prisma transaction and explicitly cleans up related session/authentication request state as required by the current schema. Any external ciphertext cleanup must be verified separately before account deletion is treated as a complete data-erasure workflow.

### 7.7 Current-user database view

The page `/profile/database` calls:

```text
GET /api/users/me/database-view
```

It displays only the currently authenticated user's:

- public account fields;
- wallet binding metadata;
- key generation and cipher format;
- storage type and ciphertext byte length; and
- complete stored ciphertext HEX value, when present.

The service verifies that a returned ciphertext row belongs to the current user's wallet binding. Missing, malformed, oversized, or mismatched ciphertext data is handled as an explicit state/error rather than silently shown as another user's value.

This page performs no decryption.

### 7.8 Administrator database view

The page `/admin/database` calls:

```text
GET /api/admin/database-view
```

It uses the existing administrator authentication boundary and displays:

- all demo users;
- their public account and status fields;
- all associated wallet bindings; and
- the complete ciphertext HEX and storage metadata for each binding.

Unlike the older `/api/admin/users` list, this demo database view is not restricted to 200 records. It does not return `passwordHash`; it returns `hasPassword` instead.

Additional demo behavior:

- Administrator login replaces the current ordinary-user session.
- The **Admin** link in the top navigation is always visible so evaluators can discover the page.
- The administrator page does not decrypt ciphertext.
- The broad all-user display is intentional for this demonstration and is not a recommended production privacy pattern.

---

## 8. KeyXX WASM Encryption and Integrity Verification

### 8.1 Browser and backend loading

The browser lazy-loads KeyXX only when a new wallet registration reaches its encryption step. Wallet connection, preflight verification, and ordinary email authentication do not depend on browser WASM. Wallet login instead uses the backend's own integrity-checked copy, so the browser does not need to initialize or submit encryption material during login.

### 8.2 Integrity checks

Before use, the encryption loader checks:

- expected byte length of downloaded materials;
- SHA-256 digest of the JavaScript/WASM/public-key materials as configured by the manifest;
- expected WASM ABI version; and
- active server encryption configuration and key generation.

These checks protect against accidental corruption, mismatched asset releases, and unexpected key material. They do not replace normal HTTPS, release signing, dependency review, or a complete software supply-chain program.

### 8.3 Registration validation and login identity binding

For registration, backend validation ensures that the submitted object follows the expected envelope and contains an acceptable DER CipherString within size limits. It does not decrypt the value and does not independently prove that the ciphertext will produce a particular address under a future private-key decryption operation.

For login, the backend does not rely on client ciphertext validation. It generates a fresh ciphertext from the address established by SIWE verification. This prevents a signer from substituting another address's ciphertext while retaining their own valid signature.

The application therefore treats registration ciphertext validation as **format and protocol validation**, and login encryption as a signature-binding step, not as plaintext recovery.

### 8.4 Private-key boundary

No FHE private key is required by:

- the browser;
- the Express backend;
- PostgreSQL; or
- the DataXX application path.

Controlled decryption tests performed in a separate test trust domain demonstrate cryptographic usability only; they are not exposed as an Accountly page or API.

---

## 9. DataXX Prewrite, Idempotency, Compensation, and Retry

The registration coordinator addresses two different storage systems:

1. the DataXX secure ciphertext path; and
2. the Prisma-managed account transaction.

The order is deliberate:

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

### Why the idempotency key matters

Network failures can make the client uncertain whether the server committed a request. The idempotency key binds retries to one logical attempt and allows the backend to return or preserve the stable result rather than creating duplicate accounts and ciphertext rows.

### Operational caveat

Compensation is not equivalent to a distributed transaction. Production hardening should add:

- durable reconciliation jobs;
- orphan-ciphertext detection;
- structured attempt identifiers in logs and metrics;
- retry/backoff policies;
- alerts for failed compensation; and
- explicit recovery procedures.

---

## 10. Frontend Routes and Backend API Reference

### 10.1 Principal frontend routes

| Route | Function |
| --- | --- |
| `/` | Accountly landing page |
| `/signup` | Email signup and wallet registration |
| `/login` | Email login and wallet login |
| `/onboarding` | Initial authenticated onboarding |
| `/profile` | Current-user profile and account functions |
| `/profile/password` | Password change flow |
| `/profile/database` | Current user's account, binding, and ciphertext display |
| `/admin/database` | Administrator all-user and ciphertext display |

### 10.2 Principal API endpoints

All paths below are relative to the configured API base URL.

| Method and path | Purpose | Access |
| --- | --- | --- |
| `POST /api/auth/signup` | Create an email/password account | Public |
| `POST /api/auth/login` | Log in with email/password | Public, rate-limited |
| `GET /api/wallet-crypto/config` | Read active browser encryption configuration | Public |
| `GET /api/wallet-crypto/pkb/:generation` | Retrieve public-key material for a generation | Public |
| `POST /api/wallet-auth/challenges` | Create a registration/login SIWE challenge | Pre-authentication session |
| `POST /api/wallet-auth/challenges/:id/cancel` | Cancel a pending challenge | Owning pre-authentication session |
| `POST /api/wallet-auth/verify-registration` | Verify signature and wallet availability | Pre-authentication session |
| `POST /api/wallet-auth/register` | Create wallet user and persist ciphertext | Signed registration challenge |
| `POST /api/wallet-auth/login` | Log in with a wallet signature | Signed login challenge |
| `POST /api/wallet-auth/reauthenticate` | Open a sensitive-operation window | Authenticated user |
| `GET /api/users/me` | Read current public user data | Authenticated user |
| `PATCH /api/users/me` | Update current profile | Authenticated user |
| `PATCH /api/users/me/password` | Change or establish a password | Authenticated; reauthentication required |
| `DELETE /api/users/me` | Delete the current account | Authenticated; reauthentication required |
| `GET /api/users/me/database-view` | Read only the current user's demo storage view | Authenticated user |
| `POST /api/admin/login` | Establish an administrator session | Administrator credential, rate-limited |
| `GET /api/admin/database-view` | Read all demo users and ciphertext records | Administrator |
| `GET /api/admin/users` | Administrative user list | Administrator |
| `PATCH /api/admin/users/:id/status` | Change a user's status | Administrator |
| `DELETE /api/admin/users/:id` | Delete a user as administrator | Administrator |

This table lists the routes most relevant to the guide; it is not intended to replace the source-level route definitions.

---

## 11. Deployment Topology and Configuration

### 11.1 Frontend

The frontend is deployed on Vercel and uses the existing Accountly UI.

Relevant public build-time variables:

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | Backend base URL, currently `https://api.afhe.io` for the deployed frontend |
| `NEXT_PUBLIC_REOWN_PROJECT_ID` | Reown/WalletConnect project configuration |

The source includes a demo fallback Reown project ID, but an explicitly managed project configuration is recommended for a maintained deployment.

### 11.2 Backend service

The current service layout is:

| Setting | Current value |
| --- | --- |
| systemd unit | `accountly.service` |
| Working release | `/opt/accountly/releases/v2/server` |
| Listener | `127.0.0.1:5050` |
| Public API origin | `https://api.afhe.io` |

Relevant server variables are listed by name only. Secret values must be supplied through the server's protected environment configuration.

| Variable | Purpose |
| --- | --- |
| `HOST` | Bind address; use loopback behind the reverse proxy |
| `PORT` | Express listener, currently `5050` |
| `API_ORIGIN` | Public API origin used for security defaults |
| `DATABASE_URL` | PostgreSQL connection string for Prisma |
| `SESSION_SECRET` | Secret used by the session layer |
| `FRONTEND_ORIGIN` | Allowed frontend origin, currently the Vercel deployment |
| `CLIENT_URL` | Backward-compatible fallback for the frontend origin |
| `ADMIN_PASSWORD` | Administrator login credential |
| `TRUST_PROXY` | Set to `1` when the trusted reverse proxy terminates TLS |
| `COOKIE_NAME` | Session cookie name |
| `COOKIE_SAMESITE` | Cookie SameSite policy |
| `COOKIE_SECURE` | Secure-cookie override; HTTPS origins enable secure defaults |
| `SESSION_TTL_MS` | Session lifetime in milliseconds |
| `WALLET_PRIVACY_MODE` | `plaintext` or `dual_write`; the current ciphertext demo uses `dual_write` |
| `WALLET_CRYPTO_KEY_GENERATION` | Active key generation |
| `WALLET_CRYPTO_PUBLIC_KEY_PATH` | Server-side path to the published public key |
| `WALLET_CRYPTO_MANIFEST_PATH` | Server-side path to encryption manifest metadata |
| `DATAXX_DSN` | DataXX wire-protocol connection string |
| `DATAXX_CONNECTION_LIMIT` | DataXX pool size, bounded by the application |
| `DATAXX_QUERY_TIMEOUT_MS` | DataXX query timeout, bounded by the application |

### 11.3 DataXX demo process

The current DataXX business listener is `127.0.0.1:4101` and is operated as a controlled tmux PoC. It must not be exposed directly to the public internet.

For a production migration, move it to a supervised service with explicit startup dependencies, health checks, restart policy, resource limits, secret ownership, log rotation, and upgrade/rollback procedures.

### 11.4 Network exposure

Recommended exposure for the current topology:

| Service | Exposure |
| --- | --- |
| Vercel frontend | Public HTTPS |
| `api.afhe.io` reverse proxy | Public HTTPS |
| Express | Loopback only |
| DataXX | Loopback/private only |
| PostgreSQL | Loopback/private only |
| PostgreSQL/DataXX administration ports | Never public for this demo |

### 11.5 Release coordination

Frontend static encryption assets, the backend's corresponding WASM assets, the backend manifest, the active key generation, and the WASM ABI must be released as a compatible set. A hash or ABI mismatch should fail closed rather than silently encrypting with unexpected material.

No private decryption key should be added to the frontend environment, backend environment, DataXX configuration, or deployment scripts.

---

## 12. Testing and Verified Behavior

The most recent recorded implementation verification includes:

- **19 backend tests passed**;
- **15 frontend tests passed**; and
- **production frontend build passed**.

The tests cover, among other behavior:

- wallet registration/login service behavior, including zero plaintext binding lookups after login verification;
- real server-side WASM encryption with fresh randomized DER `Buffer` output;
- DataXX equality matching, no-match and ambiguity handling, and no plaintext fallback on failure;
- ciphertext configuration and validation;
- current-user database-view isolation;
- administrator database-view behavior;
- malformed and oversized stored ciphertext handling;
- prevention of cross-binding ciphertext exposure; and
- frontend wallet and data-view interactions.

The deployed current-user view has also been exercised with a real encrypted wallet registration. One observed record contained **4,870 valid hexadecimal characters**. This is an observed example, not a guaranteed fixed ciphertext length.

The deployed production encryptor and DataXX path were additionally exercised with a fresh ciphertext generated from an existing verified binding address. DataXX returned the same binding ID, and the backend health/readiness checks passed. This validates the cryptographic matching path; it is not a substitute for a final browser-based signed-login acceptance test.

### Acceptance boundaries

- Successful wallet signup/login demonstrates the Accountly application path, not every possible wallet or browser combination.
- Successful CipherString storage and controlled test decryption do not replace a full upstream KeyXX/DataXX regression suite.
- The complete upstream Go test suite is not recorded as fully green.
- The administrator all-user page should receive an explicit final manual production acceptance after administrator login; that acceptance is not assumed here.

---

## 13. Security Boundaries and Current PoC Limitations

### 13.1 What the current design provides

- SIWE proof of wallet control for wallet registration and login.
- One-time, short-lived, intent-bound challenges.
- Bcrypt password hashing for email/password accounts.
- Server-side sessions with HttpOnly cookies.
- Session and CSRF rotation at authentication boundaries.
- Origin and CSRF checks for state-changing requests.
- Public-key encryption before the wallet address is submitted for secure storage.
- Backend encryption of the verified SIWE address for every encrypted-mode login query.
- DataXX FHE equality over the ciphertext field, with no plaintext fallback.
- Rejection of ambiguous multi-account matches and explicit DataXX failure handling.
- Integrity and size checks for encryption assets and registration ciphertext submissions.
- Separation between ordinary Prisma access and DataXX ciphertext access.
- User-scoped filtering on the current-user database view.
- Administrator-only access to the all-user demo view.
- No application-held FHE private key.

### 13.2 What it does not yet provide

1. **Plaintext elimination:** `wallet_bindings.normalized_address` still holds the plaintext lowercase address.
2. **Plaintext-free registration and reauthentication:** These flows still use `normalized_address` for binding checks even though wallet login no longer does.
3. **Application decryption:** There is no user/admin decryption function, by design for this demo.
4. **Production DataXX supervision:** The current tmux process is not a highly available service.
5. **Distributed transactional guarantees:** Compensation and idempotency reduce inconsistency but do not replace reconciliation.
6. **Complete production key lifecycle:** Automated rotation, migration, revocation, and long-term key custody are not complete.
7. **Production observability:** Comprehensive monitoring, tracing, security alerts, and operational dashboards are not claimed.
8. **Proven disaster recovery:** Backup, restore, and recovery exercises are not claimed as complete.
9. **Production transport/mTLS hardening for every internal leg:** The current controlled topology should not be interpreted as a completed zero-trust deployment.
10. **Multi-chain support:** Only EVM Sepolia is enabled in the current wallet flow.
11. **Production privacy semantics for the admin view:** The all-user ciphertext display is deliberately broad for demonstration.

### 13.3 Interpretation of encryption in this demo

The encrypted record demonstrates that DataXX can accept, store, return, and evaluate FHE equality over KeyXX ciphertext in a realistic account workflow. Login now identifies users through that ciphertext field. Because plaintext bindings remain for registration and reauthentication, the current system is still **dual-write encrypted persistence with ciphertext login**, not a fully privacy-preserving account database.

---

## 14. Production Roadmap

### Phase 1 — Make the demo operationally reproducible

- Convert DataXX from tmux to a supervised service.
- Add health/readiness checks for Express, PostgreSQL, and DataXX.
- Pin and verify all encryption assets in a versioned release manifest.
- Add deployment smoke tests for email auth, wallet auth, encryption, and both data views.
- Record backup and restore procedures.

### Phase 2 — Harden ciphertext login

- Add durable duplicate detection and reconciliation for ciphertext rows associated with different bindings.
- Measure FHE lookup latency and establish timeout, capacity, and availability targets.
- Add deployment smoke coverage for fresh-ciphertext login, wrong-wallet rejection, disabled accounts, and DataXX failure handling.
- Exercise key-generation rotation without breaking existing ciphertext login records.

### Phase 3 — Migrate and remove plaintext

- Backfill and reconcile ciphertext for every existing wallet binding.
- Replace remaining registration/reauthentication plaintext checks with suitable protected mechanisms.
- Remove or severely restrict `normalized_address` only after migration and rollback criteria are satisfied.
- Update the demo views and documentation to reflect the new storage boundary.

### Phase 4 — Harden consistency and recovery

- Add an outbox or durable registration-attempt journal.
- Reconcile orphaned or missing ciphertext records.
- Add metrics and alerts for prewrite, transaction, idempotency replay, and compensation failures.
- Define operator recovery procedures for partially completed registrations.

### Phase 5 — Production security and lifecycle

- Implement key-generation rotation and historical-version support.
- Define who can decrypt, where, and under which audited process if decryption is ever required.
- Add private-link protections, mTLS where appropriate, centralized logs, and alerting.
- Conduct dependency, WASM supply-chain, API authorization, and infrastructure security reviews.
- Run load, failure-injection, backup/restore, and disaster-recovery tests.

---

## 15. Implementation Source Map

The following files are the most useful starting points for maintainers:

| Area | Source |
| --- | --- |
| Wallet UI state machine | `client/components/WalletAuthPanel.js` |
| Wallet connection and SIWE helpers | `client/lib/walletAuth.js` |
| Browser encryption loader | `client/lib/walletCrypto.js` |
| Browser encryption assets | `client/public/wallet-crypto/` |
| Wallet routes | `server/routes/wallet-auth.js` |
| Wallet encryption publication routes | `server/routes/wallet-crypto.js` |
| Wallet registration/login orchestration | `server/services/wallet-auth-service.js` |
| Ciphertext persistence | `server/services/wallet-ciphertext-service.js` |
| Current-user storage view | `server/services/wallet-database-view-service.js` |
| Encryption configuration and registration validation | `server/lib/wallet-crypto-config.js` |
| Signature-bound backend login encryption | `server/lib/wallet-address-encryptor.js` |
| Session helpers | `server/lib/session.js` |
| DataXX connection and queries | `server/lib/dataxx.js` |
| Runtime configuration | `server/config.js` |
| Prisma data model | `server/prisma/schema.prisma` |
| Current-user database page | `client/app/profile/database/page.js` |
| Administrator database page | `client/app/admin/database/page.js` |

---

## 16. Glossary

| Term | Meaning in this guide |
| --- | --- |
| **Accountly** | The demonstration account application implemented in this repository |
| **DataXX** | The server-side secure data path used to persist wallet ciphertext and evaluate FHE equality |
| **KeyXX** | The cryptographic library and WASM component used for public-key encryption |
| **CipherString** | The structured ciphertext container encoded as ASN.1 DER |
| **SIWE** | Sign-In with Ethereum; a signed authentication message standard |
| **WASM** | WebAssembly, used to run KeyXX encryption in the browser for registration and on the backend for login |
| **ABI** | The JavaScript/WASM interface contract; the current required version is `1` |
| **Key generation** | A named version of public encryption material and its associated metadata |
| **Dual write** | The current phase in which plaintext binding data and encrypted storage coexist |
| **Prewrite** | Writing the ciphertext before committing the PostgreSQL account transaction |
| **Idempotency key** | A stable identifier that makes retries part of one logical authentication request |
| **Compensation** | Deleting the attempt's prewritten ciphertext if the account transaction fails |
| **Pre-authentication session** | Temporary session state used to bind a challenge to the browser attempt |
| **Reauthentication** | A fresh signature check that opens a short window for sensitive operations |
| **Normalized address** | The lowercase EVM address retained for registration/reauthentication and encrypted from the verified signer for login |
| **FHE private key** | The decryption key deliberately excluded from the application deployment |

---

## Conclusion

Accountly now demonstrates a complete path from the existing web interface through email or wallet authentication, SIWE verification, browser-side registration encryption, signature-bound backend login encryption, independent Express orchestration, PostgreSQL account persistence, DataXX ciphertext persistence and FHE equality matching, and user/admin inspection of stored records.

Wallet authentication and address encryption remain separate cryptographic operations, but login binds them by encrypting only the verified signer address. The main remaining storage limitation is that plaintext normalized addresses persist for registration and reauthentication. The next engineering milestone is verified migration and eventual plaintext removal, accompanied by production service supervision, key lifecycle management, and reconciliation.
