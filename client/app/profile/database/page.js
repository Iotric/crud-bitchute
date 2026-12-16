'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import ProtectedRoute from '@/components/ProtectedRoute';
import Card from '@/components/Card';
import Button from '@/components/Button';
import { PageSpinner } from '@/components/Spinner';

export default function DatabasePage() {
  return (
    <ProtectedRoute>
      <DatabaseView />
    </ProtectedRoute>
  );
}

export function DatabaseView() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api('/users/me/database-view'));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link href="/profile" className="text-sm font-medium text-indigo-600 hover:text-indigo-500">← Back to profile</Link>
          <p className="mt-5 text-xs font-semibold uppercase tracking-[0.2em] text-indigo-600">Demo / Database inspector</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">Your data in PostgreSQL</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">
            A read-only view of your user record, wallet binding, and encrypted address ciphertext.
            Only the account in the current session is returned.
          </p>
        </div>
        <Button variant="secondary" onClick={load} loading={loading} className="shrink-0">Refresh data</Button>
      </div>

      <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm leading-6 text-amber-900">
        <strong className="font-semibold">Current privacy mode: dual-write.</strong>{' '}
        The binding table still contains the plaintext wallet address for this demo. The separate ciphertext is encrypted address data; this page never decrypts it.
      </div>

      {error && (
        <Card className="border-red-200 bg-red-50/60">
          <div role="alert" className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-semibold text-red-800">Could not load database data</h2>
              <p className="mt-1 text-sm text-red-700">{error}</p>
            </div>
            <Button variant="secondary" onClick={load} disabled={loading}>Try again</Button>
          </div>
        </Card>
      )}

      {loading && !data ? <PageSpinner /> : data && (
        <>
          <UserRecord user={data.user} />
          {data.wallets.length ? data.wallets.map((wallet) => (
            <WalletRecord key={wallet.id} wallet={wallet} />
          )) : (
            <Card>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">wallet_bindings</p>
              <h2 className="mt-2 text-lg font-semibold">No wallet binding</h2>
              <p className="mt-2 text-sm text-slate-600">This account does not have a wallet address or encrypted address record yet.</p>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function UserRecord({ user }) {
  return (
    <Card className="!p-0 overflow-hidden">
      <SectionHeading
        eyebrow="01 / USER TABLE"
        title="users"
        description="Your account row. Authentication secrets are excluded from this response."
        badge="1 row · read only"
      />
      <dl className="grid gap-x-8 gap-y-6 px-6 py-6 sm:grid-cols-2 sm:px-8">
        <Field label="id" value={user.id} mono />
        <Field label="username" value={user.username} mono />
        <Field label="name" value={user.name} />
        <Field label="email" value={user.email} />
        <Field label="status" value={user.status} />
        <Field label="hasPassword" value={user.hasPassword} />
        <Field label="createdAt" value={formatDate(user.createdAt)} />
        <Field label="lastLoginAt" value={formatDate(user.lastLoginAt)} />
      </dl>
      <div className="border-t border-slate-100 bg-slate-50 px-6 py-3 text-xs text-slate-500 sm:px-8">
        passwordHash, session data, wallet challenges, and signatures are never included.
      </div>
    </Card>
  );
}

function WalletRecord({ wallet }) {
  return (
    <Card className="!p-0 overflow-hidden">
      <SectionHeading
        eyebrow="02 / WALLET BINDING"
        title="wallet_bindings"
        description="The verified association between your account and wallet."
        badge={wallet.status}
      />
      <dl className="grid gap-x-8 gap-y-6 px-6 py-6 sm:grid-cols-2 sm:px-8">
        <Field label="id" value={wallet.id} mono />
        <Field label="namespace" value={wallet.namespace} mono />
        <Field label="chainId" value={wallet.chainId} mono />
        <Field label="normalizedAddress · plaintext" value={wallet.normalizedAddress} mono />
        <Field label="createdAt" value={formatDate(wallet.createdAt)} />
        <Field label="updatedAt" value={formatDate(wallet.updatedAt)} />
      </dl>
      <div className="border-t border-slate-200 p-6 sm:p-8">
        <CiphertextRecord ciphertext={wallet.ciphertext} />
      </div>
    </Card>
  );
}

async function writeClipboard(value) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Embedded browsers may deny Clipboard API permission; use a local selection fallback.
    }
  }

  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.readOnly = true;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, value.length);
  const copied = document.execCommand?.('copy');
  textarea.remove();
  if (!copied) throw new Error('Clipboard unavailable');
}

function CiphertextRecord({ ciphertext }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');

  if (!ciphertext) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">03 / ENCRYPTED ADDRESS</p>
        <h3 className="mt-2 font-semibold text-slate-800">No ciphertext record</h3>
        <p className="mt-2 text-sm text-slate-600">The binding exists, but no matching encrypted address was returned by DataXX.</p>
      </div>
    );
  }

  async function copyHex() {
    setCopyError('');
    try {
      await writeClipboard(ciphertext.storage.ciphertextHex);
      setCopied(true);
    } catch {
      setCopyError('Copy failed. Expand the HEX value and copy it manually.');
    }
  }

  return (
    <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950 text-slate-100">
      <div className="border-b border-slate-800 px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-400">03 / ENCRYPTED ADDRESS</p>
          <span className="rounded-full border border-emerald-800 bg-emerald-950 px-3 py-1 text-xs font-medium text-emerald-300">Ciphertext stored</span>
        </div>
        <h3 className="mt-3 font-mono text-lg font-semibold">secure.wallet_address_ciphertexts</h3>
        <p className="mt-2 text-sm leading-6 text-slate-400">
          DataXX reads this record from PostgreSQL. The BYTEA value contains the UTF-8 text of the CipherString DER hexadecimal representation.
        </p>
      </div>

      <dl className="grid gap-x-6 gap-y-5 px-5 py-6 sm:grid-cols-2 sm:px-6 lg:grid-cols-3">
        <DarkField label="id" value={ciphertext.id} />
        <DarkField label="wallet_binding_id" value={ciphertext.walletBindingId} />
        <DarkField label="namespace / chain_id" value={`${ciphertext.namespace} / ${ciphertext.chainId}`} />
        <DarkField label="key_generation" value={ciphertext.keyGeneration} />
        <DarkField label="cipher_format" value={ciphertext.cipherFormat} />
        <DarkField label="BYTEA storage" value={`${ciphertext.storage.byteLength.toLocaleString()} bytes · HEX text`} />
      </dl>

      <div className="border-t border-slate-800 px-5 py-5 sm:px-6">
        <details className="group">
          <summary className="cursor-pointer text-sm font-semibold text-emerald-300 outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
            View full address_ciphertext HEX
          </summary>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={copyHex} className="!py-2 !text-xs">{copied ? 'Copied' : 'Copy HEX'}</Button>
            <span className="text-xs text-slate-500">Encrypted CipherString · not a plaintext wallet address</span>
          </div>
          {copyError && <p role="alert" className="mt-3 text-sm text-red-300">{copyError}</p>}
          <pre data-testid="ciphertext-hex" className="mt-4 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-slate-800 bg-black/40 p-4 font-mono text-xs leading-6 text-emerald-200">{ciphertext.storage.ciphertextHex}</pre>
        </details>
      </div>
    </section>
  );
}

function SectionHeading({ eyebrow, title, description, badge }) {
  return (
    <div className="flex flex-col gap-4 border-b border-slate-100 px-6 py-6 sm:flex-row sm:items-start sm:justify-between sm:px-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">{eyebrow}</p>
        <h2 className="mt-2 font-mono text-xl font-semibold text-slate-900">{title}</h2>
        <p className="mt-2 text-sm text-slate-500">{description}</p>
      </div>
      <span className="w-fit shrink-0 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">{badge}</span>
    </div>
  );
}

function Field({ label, value, mono = false }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className={`mt-1.5 break-words text-sm text-slate-900 ${mono ? 'font-mono' : ''}`}>{displayValue(value)}</dd>
    </div>
  );
}

function DarkField({ label, value }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1.5 break-all font-mono text-xs leading-5 text-slate-200">{displayValue(value)}</dd>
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
