# Accountly Concise Technical Guide

**Wallet authentication, KeyXX address encryption, and DataXX ciphertext persistence and login matching**

**Scope:** Current Sepolia proof of concept. Wallet login uses DataXX FHE ciphertext equality. Dual-write storage still retains the plaintext normalized address for registration duplicate checks and wallet reauthentication; plaintext has not been eliminated.

## 1. What the Application Does

Accountly demonstrates two authentication methods and one encrypted-storage path:

- **Email/password:** Signup and login use bcrypt password hashing and the shared PostgreSQL user model.
- **EVM wallet:** Reown AppKit connects a wallet; a one-time SIWE signature proves address control without a blockchain transaction or gas fee.
- **Address encryption:** During registration, the browser encrypts the lowercase wallet address with KeyXX WASM and a published public key. During login, the backend encrypts the address recovered from the verified SIWE signature.
- **Secure persistence and matching:** Express validates registration ciphertext and stores it through DataXX. Login uses FHE equality over `address_ciphertext`, while Prisma manages the ordinary account transaction.
- **Data inspection:** Users can view their own records; an administrator can view all demo users and ciphertext without decryption.

| Layer | Current deployment |
| --- | --- |
| Frontend | Next.js on Vercel: `https://crud-bitchute.vercel.app` |
| Backend | Express API: `https://api.afhe.io` |
| Wallet network | EVM Sepolia, namespace `eip155`, chain ID `11155111` |
| Internal services | Express on `127.0.0.1:5050`; DataXX PoC on `127.0.0.1:4101` |

## 2. Components and Architecture

| Component | Responsibility |
| --- | --- |
| Next.js 16, React 19, Tailwind CSS 4 | Existing Accountly interface and client-side workflows |
| Reown AppKit, WalletConnect, Ethers, SIWE | Wallet connection, identity extraction, and message signing |
| KeyXX WASM, JavaScript glue, WebCrypto | Public-key encryption in the browser for registration and on the backend for signature-bound login queries |
| Node.js, Express 5 | Authentication, challenges, sessions, validation, verified-address encryption, and orchestration |
| Prisma 6, PostgreSQL | Users, wallet bindings, challenges, idempotency, sessions, and audit data |
| DataXX, mysql2 | Ciphertext persistence and probabilistic CipherString FHE equality through the MySQL wire protocol |
| HttpOnly sessions, Origin/CSRF checks | Browser session and state-changing request protection |

```text
Browser: Accountly UI + AppKit + SIWE + KeyXX WASM
                         │ HTTPS
                         ▼
              Express API at api.afhe.io
              SIWE verify → encrypt verified address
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

The browser never connects directly to PostgreSQL or DataXX. No application component holds the FHE private key.

## 3. Wallet Registration: Main Flow

1. **Connect:** The user connects a wallet on Sepolia. Changing the wallet, network, or mode resets the pending attempt.
2. **Challenge:** The frontend calls `POST /api/wallet-auth/challenges` with the `register` intent. The backend binds a five-minute SIWE challenge to the pre-authentication session, wallet, chain, and intent.
3. **Sign:** The wallet signs the exact message. The signed draft receives a `crypto.randomUUID()` idempotency key.
4. **Preflight:** `POST /api/wallet-auth/verify-registration` verifies the signature and checks for an existing binding. It does not create a user or consume the challenge.
5. **Encrypt:** After the user selects **Complete registration**, the browser lazily initializes KeyXX and encrypts the lowercase address. Details are in Section 4.
6. **Register:** `POST /api/wallet-auth/register` submits the challenge ID, signature, encrypted wallet object, and the same idempotency key.
7. **Verify and persist:** The backend verifies the signature again, validates the ciphertext, prewrites it through DataXX, and runs the Prisma account transaction.
8. **Establish session:** On success, the backend consumes the challenge, rotates session/CSRF state, and returns the public user. The frontend enters onboarding.

A signature proves wallet control; encryption protects the stored representation. These are separate security operations.

## 4. Wallet Address Encryption

### 4.1 What Is Encrypted, and When

The plaintext input is the **lowercase EVM wallet address**. Registration encrypts it in the browser before secure storage. Login separately encrypts it on the backend after SIWE verification. Email authentication does not use wallet encryption.

The login request contains only the challenge ID, signature, and idempotency key. The backend—not the client—generates the query ciphertext from the verified signer address. No component decrypts the stored value.

### 4.2 Browser Encryption Sequence

1. Read the active configuration from `GET /api/wallet-crypto/config`.
2. Retrieve the public key for the selected generation from `GET /api/wallet-crypto/pkb/:generation`.
3. Load `keyxx-wallet.mjs`, `keyxx-wallet.wasm`, and `manifest.json` from the frontend's `/wallet-crypto/` assets.
4. Verify expected byte lengths and SHA-256 hashes, and require WASM ABI version `1`. A mismatch fails closed.
5. Initialize the KeyXX encryptor with the active public key generation.
6. Normalize the address to lowercase and encrypt it using the public key and WebCrypto-backed randomness.
7. Return an `encryptedWallet` object containing the Base64URL ciphertext plus its key generation, format, and algorithm.

| Property | Current value |
| --- | --- |
| Key generation | `keyxx-poc-modern-v1` |
| Algorithm | `keyxx-cipherstring-public` |
| Business format | `keyxx-cipherstring-asn1` |
| Transport format | ASN.1 DER CipherString encoded as Base64URL (`asn1-base64url`) |

The browser retains the resulting ciphertext for a retry of the same signed registration attempt. A transient network failure therefore does not require another WASM initialization or encryption operation.

### 4.3 Registration Validation and Storage Format

Before registration persistence, Express checks that:

- only supported metadata fields are present;
- generation, format, and algorithm match the active configuration;
- ciphertext is non-empty Base64URL and within size limits; and
- the decoded value is a structurally acceptable ASN.1 DER CipherString.

This is format and protocol validation, not decryption or proof of the recovered plaintext.

The representations are:

```text
WASM: CipherString DER → Base64URL transport
Backend: Base64URL → DER validation → hexadecimal DER text
PostgreSQL BYTEA: UTF-8 bytes of that hexadecimal text
Display API: BYTEA → UTF-8 validation → complete ciphertext HEX
```

The `BYTEA` column therefore contains hexadecimal text bytes, **not raw DER bytes**. The application displays ciphertext but provides no decryption function.

### 4.4 Signature-Bound Login Encryption

The backend loads the same integrity-checked `keyxx-wallet.mjs`, `keyxx-wallet.wasm`, manifest, and public key. It encrypts only the normalized address recovered from the verified SIWE message and produces a DER `Buffer`. Client-supplied login ciphertext is never used as an identity credential: accepting it would let a signer substitute a ciphertext for a different address.

## 5. DataXX Persistence, Idempotency, and Retry

The secure table `secure.wallet_address_ciphertexts` records the binding ID, namespace, chain ID, ciphertext, key generation, format, and timestamps.

Registration coordinates two storage paths:

1. Derive a stable attempt identity from the pre-authentication session and idempotency key.
2. Prewrite the ciphertext through DataXX.
3. In one Prisma transaction, create the user and wallet binding, consume the challenge, and save the idempotent result.
4. If the transaction fails, attempt to delete the ciphertext created by this attempt. Log a sanitized security error if compensation fails.
5. On retry, reuse the valid signed draft, ciphertext, and idempotency key rather than creating a new logical attempt.

This is **not** a distributed atomic transaction. Production use requires reconciliation, orphan detection, metrics, and compensation-failure alerts.

## 6. Login, Sessions, and Data Views

### Wallet Login

A login challenge uses the independent `login` intent. After signature verification, the backend encrypts the verified address and submits the resulting DataXX ciphertext envelope to this aggregate query shape:

```sql
SELECT wallet_binding_id, COUNT(*) AS match_count
FROM wallet_address_ciphertexts
WHERE namespace = ? AND chain_id = ? AND address_ciphertext = ?
GROUP BY wallet_binding_id
```

CipherString encryption is probabilistic, so equal addresses normally have different ciphertext bytes. DataXX evaluates FHE equality rather than comparing those bytes. The aggregate shape also avoids the plain-SELECT empty-result issue observed on the current deployment.

Zero matches means the wallet is not registered; matches for multiple binding IDs are rejected as ambiguous; DataXX errors fail closed. There is no fallback to `normalized_address`. A single matched binding ID is loaded through Prisma, followed by user/binding status checks, challenge consumption, idempotent-result storage, and session rotation.

### Session Security

The default session lifetime is one hour. Sessions use HttpOnly cookies, server-side PostgreSQL records, Origin checks, and CSRF validation for writes. Authentication and logout rotate session/CSRF state. Wallet reauthentication provides a ten-minute window for sensitive operations such as establishing a password for a wallet-only account.

### Database Display Pages

| Page and API | Visible data |
| --- | --- |
| `/profile/database` → `GET /api/users/me/database-view` | Only the current user's public account, binding, and ciphertext metadata/HEX |
| `/admin/database` → `GET /api/admin/database-view` | All demo users, bindings, and complete ciphertext HEX; administrator session required |

Neither page decrypts data. Password hashes are not returned. The broad administrator display is intentional for this demo, not a production privacy pattern.

## 7. Current Boundaries and Next Steps

- **Plaintext still exists:** `wallet_bindings.normalized_address` remains for registration duplicate checks and wallet reauthentication. Login no longer uses it, but the current state is still dual write, not plaintext-free storage.
- **PoC operation:** DataXX currently runs as a controlled tmux process; production supervision and high availability are not complete.
- **Limited scope:** Only EVM Sepolia is enabled, and the application has no decryption workflow.
- **Next milestone:** Reconcile existing ciphertext rows, add production uniqueness/ambiguity controls, then remove or restrict plaintext after migration and rollback checks.
- **Production hardening:** Add supervised services, health checks, backup/restore tests, key rotation, monitoring, and durable registration reconciliation.

In short, Accountly demonstrates wallet signatures, browser registration encryption, signature-bound backend login encryption, DataXX ciphertext persistence, and FHE equality-based user identification. The remaining architectural step is plaintext removal plus production operational controls.
