import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import { Wallet } from 'ethers';

dotenv.config({ path: '/opt/accountly/.env', quiet: true });

const baseUrl = process.env.ACCOUNTLY_API_BASE_URL || 'http://127.0.0.1:5050';
const frontendOrigin = process.env.ACCOUNTLY_FRONTEND_ORIGIN || 'http://localhost:3000';
const createdUserIds = new Set();

class ApiClient {
  cookie = '';
  csrf = '';

  async request(method, path, body, headers = {}) {
    const requestHeaders = { Origin: frontendOrigin, ...headers };
    if (body !== undefined) requestHeaders['Content-Type'] = 'application/json';
    if (this.cookie) requestHeaders.Cookie = this.cookie;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) requestHeaders['x-csrf-token'] = this.csrf;
    const response = await fetch(baseUrl + path, {
      method,
      headers: requestHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) this.cookie = cookies[0].split(';')[0];
    const text = await response.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = { message: text.slice(0, 200) }; }
    }
    return { status: response.status, data };
  }

  async config() {
    const response = await this.request('GET', '/api/auth/config');
    assert.equal(response.status, 200, JSON.stringify(response.data));
    assert.ok(response.data.csrf);
    assert.ok(this.cookie.startsWith('accountly_sid='));
    this.csrf = response.data.csrf;
  }
}

async function challenge(client, wallet, intent) {
  const response = await client.request('POST', '/api/wallet-auth/challenges', {
    intent,
    chainId: 11155111,
    address: wallet.address,
  });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  const signature = await wallet.signMessage(response.data.message);
  return { challengeId: response.data.id, signature };
}

async function adminCleanup() {
  if (!createdUserIds.size || !process.env.ADMIN_PASSWORD) return;
  const admin = new ApiClient();
  await admin.config();
  const login = await admin.request('POST', '/api/admin/login', { password: process.env.ADMIN_PASSWORD });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  await admin.config();
  for (const id of createdUserIds) {
    await admin.request('DELETE', `/api/admin/users/${id}`);
  }
}

try {
  for (const path of ['/api/health/live', '/api/health/ready']) {
    const response = await fetch(baseUrl + path);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).ok, true);
  }
  console.log('PASS health_and_database_ready');

  const suffix = randomBytes(6).toString('hex');
  const email = `smoke-${suffix}@example.invalid`;
  const password = randomBytes(18).toString('hex');
  const emailClient = new ApiClient();
  await emailClient.config();
  const signup = await emailClient.request('POST', '/api/auth/signup', {
    name: 'Deployment Smoke',
    username: `smoke_${suffix}`,
    email,
    password,
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.data));
  const emailUserId = signup.data.user.id;
  createdUserIds.add(emailUserId);
  await emailClient.config();
  const me = await emailClient.request('GET', '/api/users/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.id, emailUserId);
  const profile = await emailClient.request('PATCH', '/api/users/me', { bio: 'Deployment smoke test' });
  assert.equal(profile.status, 200, JSON.stringify(profile.data));
  assert.equal(profile.data.user.bio, 'Deployment smoke test');
  const logout = await emailClient.request('POST', '/api/auth/logout', {});
  assert.equal(logout.status, 200, JSON.stringify(logout.data));
  await emailClient.config();
  const login = await emailClient.request('POST', '/api/auth/login', { email, password });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  assert.equal(login.data.user.id, emailUserId);
  console.log('PASS email_signup_profile_logout_login');

  const wallet = Wallet.createRandom();
  const walletClient = new ApiClient();
  await walletClient.config();
  const registration = await challenge(walletClient, wallet, 'register');
  const verify = await walletClient.request('POST', '/api/wallet-auth/verify-registration', registration);
  assert.equal(verify.status, 200, JSON.stringify(verify.data));
  assert.equal(verify.data.canRegister, true);
  const registered = await walletClient.request('POST', '/api/wallet-auth/register', registration, {
    'Idempotency-Key': randomUUID(),
  });
  assert.equal(registered.status, 200, JSON.stringify(registered.data));
  const walletUserId = registered.data.user.id;
  createdUserIds.add(walletUserId);
  await walletClient.config();
  const walletMe = await walletClient.request('GET', '/api/users/me');
  assert.equal(walletMe.status, 200);
  assert.equal(walletMe.data.user.id, walletUserId);
  assert.equal(walletMe.data.wallets[0].normalizedAddress, wallet.address.toLowerCase());
  await walletClient.request('POST', '/api/auth/logout', {});
  await walletClient.config();
  const loginChallenge = await challenge(walletClient, wallet, 'login');
  const walletLogin = await walletClient.request('POST', '/api/wallet-auth/login', loginChallenge, {
    'Idempotency-Key': randomUUID(),
  });
  assert.equal(walletLogin.status, 200, JSON.stringify(walletLogin.data));
  assert.equal(walletLogin.data.user.id, walletUserId);
  await walletClient.config();
  const protectedResult = await walletClient.request('GET', '/api/protected');
  assert.equal(protectedResult.status, 200);
  assert.equal(protectedResult.data.userId, walletUserId);
  console.log('PASS real_siwe_wallet_register_login_session');

  await adminCleanup();
  createdUserIds.clear();
  console.log('PASS admin_cleanup_and_database_delete');
  console.log('SMOKE_EXIT=0');
} catch (error) {
  console.error('SMOKE_FAILURE', error.message);
  try { await adminCleanup(); } catch (cleanupError) { console.error('CLEANUP_FAILURE', cleanupError.message); }
  process.exitCode = 1;
}
