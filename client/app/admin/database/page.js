'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, clearCsrfToken, loadAuthConfig } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Input from '@/components/Input';
import CiphertextRecord from '@/components/CiphertextRecord';
import { PageSpinner } from '@/components/Spinner';

export default function AdminDatabasePage() {
  return <AdminDatabaseView />;
}

export function AdminDatabaseView() {
  const { setUser } = useAuth();
  const [data, setData] = useState(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await api('/admin/database-view', { skipAuthRedirect: true });
      setData(result);
      setAuthRequired(false);
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        setData(null);
        setAuthRequired(true);
      } else {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function signIn(event) {
    event.preventDefault();
    if (!password) return setLoginError('Enter the administrator password.');
    setLoginLoading(true);
    setLoginError('');
    try {
      await api('/admin/login', { method: 'POST', body: { password }, skipAuthRedirect: true });
      setPassword('');
      setUser(null);
      await loadAuthConfig();
      await load();
    } catch (err) {
      setLoginError(err.message);
    } finally {
      setLoginLoading(false);
    }
  }

  async function signOut() {
    await api('/auth/logout', { method: 'POST', body: {}, skipAuthRedirect: true });
    clearCsrfToken();
    setData(null);
    setAuthRequired(true);
  }

  const walletCount = data?.users.reduce((total, user) => total + user.wallets.length, 0) || 0;
  const ciphertextCount = data?.users.reduce((total, user) => total + user.wallets.filter((wallet) => wallet.ciphertext).length, 0) || 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link href="/profile/database" className="text-sm font-medium text-indigo-600 hover:text-indigo-500">← Current-user view</Link>
          <p className="mt-5 text-xs font-semibold uppercase tracking-[0.2em] text-indigo-600">Administrator / DataXX demo</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">All users in PostgreSQL</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">
            Inspect every user, wallet binding, and encrypted address record. Data is shown as stored, without decryption.
          </p>
        </div>
        {data && (
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button variant="secondary" onClick={load} loading={loading}>Refresh data</Button>
            <Button variant="ghost" onClick={signOut}>Admin sign out</Button>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-5 py-4 text-sm leading-6 text-indigo-950">
        <strong className="font-semibold">End-to-end storage demonstration.</strong>{' '}
        Plaintext bindings and DataXX ciphertext are shown side by side in dual-write mode. No decryption or wallet signature is performed on this page.
      </div>

      {loading && !data && !authRequired ? <PageSpinner /> : authRequired ? (
        <Card className="mx-auto max-w-lg">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">Administrator access</p>
          <h2 className="mt-2 text-xl font-semibold">Sign in to inspect all records</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            This uses the existing administrator login. Signing in replaces the current ordinary user session in this browser.
          </p>
          <form onSubmit={signIn} className="mt-6 space-y-5">
            <Input
              label="Administrator password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              error={loginError}
              autoFocus
            />
            <Button type="submit" loading={loginLoading} className="w-full">Sign in and load all users</Button>
          </form>
        </Card>
      ) : (
        <>
          {error && (
            <Card className="border-red-200 bg-red-50/60">
              <div role="alert" className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="font-semibold text-red-800">Could not load administrator data</h2>
                  <p className="mt-1 text-sm text-red-700">{error}</p>
                </div>
                <Button variant="secondary" onClick={load} disabled={loading}>Try again</Button>
              </div>
            </Card>
          )}

          {data && (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <Stat label="users" value={data.users.length} />
                <Stat label="wallet_bindings" value={walletCount} />
                <Stat label="ciphertext records" value={ciphertextCount} />
              </div>

              <Card className="!p-0 overflow-hidden">
                <div className="border-b border-slate-100 px-6 py-5 sm:px-8">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">01 / ALL USERS</p>
                  <h2 className="mt-2 font-mono text-xl font-semibold">users</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                      <tr><th className="px-6 py-3 font-medium">User / ID</th><th className="px-4 py-3 font-medium">Email</th><th className="px-4 py-3 font-medium">Wallets</th><th className="px-4 py-3 font-medium">Status</th><th className="px-6 py-3 font-medium">Registered</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.users.map((user) => (
                        <tr key={user.id}>
                          <td className="px-6 py-4"><a href={`#user-${user.id}`} className="font-medium text-indigo-600 hover:text-indigo-500">{user.name} · @{user.username}</a><div className="mt-1 font-mono text-xs text-slate-500">{user.id}</div></td>
                          <td className="px-4 py-4 text-slate-600">{displayValue(user.email)}</td>
                          <td className="px-4 py-4 text-slate-600">{user.wallets.length}</td>
                          <td className="px-4 py-4"><StatusBadge status={user.status} /></td>
                          <td className="px-6 py-4 text-slate-600">{formatDate(user.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!data.users.length && <p className="px-6 py-8 text-center text-sm text-slate-500">The users table is empty.</p>}
              </Card>

              <div className="space-y-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">02 / COMPLETE RECORDS</p>
                  <h2 className="mt-2 text-xl font-semibold">User, binding, and ciphertext details</h2>
                </div>
                {data.users.map((user) => <AdminUserRecord key={user.id} user={user} />)}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function AdminUserRecord({ user }) {
  return (
    <details id={`user-${user.id}`} className="group overflow-hidden rounded-2xl border border-slate-200/70 bg-white shadow-sm shadow-slate-200/50">
      <summary className="flex cursor-pointer flex-col gap-3 px-6 py-5 outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <div>
          <span className="font-semibold text-slate-900">{user.name} · @{user.username}</span>
          <span className="ml-3 font-mono text-xs text-slate-500">{user.id}</span>
        </div>
        <span className="text-xs font-medium text-slate-500">{user.wallets.length} wallet(s) · expand record</span>
      </summary>
      <div className="border-t border-slate-100">
        <dl className="grid gap-x-8 gap-y-6 px-6 py-6 sm:grid-cols-2 sm:px-8 lg:grid-cols-3">
          <Field label="id" value={user.id} mono />
          <Field label="name" value={user.name} />
          <Field label="username" value={user.username} mono />
          <Field label="email" value={user.email} />
          <Field label="avatarUrl" value={user.avatarUrl} />
          <Field label="bio" value={user.bio} />
          <Field label="country" value={user.country} />
          <Field label="onboarded" value={user.onboarded} />
          <Field label="status" value={user.status} />
          <Field label="hasPassword" value={user.hasPassword} />
          <Field label="createdAt" value={formatDate(user.createdAt)} />
          <Field label="updatedAt" value={formatDate(user.updatedAt)} />
          <Field label="lastLoginAt" value={formatDate(user.lastLoginAt)} />
        </dl>
        <div className="border-t border-slate-100 bg-slate-50 px-6 py-3 text-xs text-slate-500 sm:px-8">passwordHash is represented only by hasPassword.</div>

        <div className="space-y-5 px-6 py-6 sm:px-8">
          {user.wallets.length ? user.wallets.map((wallet) => (
            <section key={wallet.id} className="overflow-hidden rounded-xl border border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-5 py-4">
                <h3 className="font-mono text-sm font-semibold text-slate-800">wallet_bindings / {wallet.id}</h3>
                <StatusBadge status={wallet.status} />
              </div>
              <dl className="grid gap-x-6 gap-y-5 px-5 py-5 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="namespace" value={wallet.namespace} mono />
                <Field label="chainId" value={wallet.chainId} mono />
                <Field label="normalizedAddress · plaintext" value={wallet.normalizedAddress} mono />
                <Field label="createdAt" value={formatDate(wallet.createdAt)} />
                <Field label="updatedAt" value={formatDate(wallet.updatedAt)} />
              </dl>
              <div className="p-5 pt-0"><CiphertextRecord ciphertext={wallet.ciphertext} /></div>
            </section>
          )) : <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">No wallet bindings for this user.</p>}
        </div>
      </div>
    </details>
  );
}

function Stat({ label, value }) {
  return <Card><div className="text-3xl font-bold tracking-tight text-slate-900">{value}</div><div className="mt-1 font-mono text-xs text-slate-500">{label}</div></Card>;
}

function StatusBadge({ status }) {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{status}</span>;
}

function Field({ label, value, mono = false }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className={`mt-1.5 break-words text-sm text-slate-900 ${mono ? 'font-mono' : ''}`}>{displayValue(value)}</dd>
    </div>
  );
}

function displayValue(value) {
  if (value === null || value === undefined || value === '') return 'NULL';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

function formatDate(value) {
  if (!value) return 'NULL';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}
