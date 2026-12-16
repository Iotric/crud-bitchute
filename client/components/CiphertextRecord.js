'use client';

import { useState } from 'react';
import Button from './Button';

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

export default function CiphertextRecord({ ciphertext }) {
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
