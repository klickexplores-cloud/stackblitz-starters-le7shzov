import { useState } from 'react';
import { Link } from 'react-router-dom';
import { canMigratePageStatus } from '../../services/infoPages';
import type { Firestore } from 'firebase/firestore';
import {
  findLegacyContent, migrateLegacyContent, migrationBatchSize, type LegacyRecord,
} from '../../services/migrateContent';
import type { Status } from '../../types';

export default function LegacyContentMigration({ database }: { database: Firestore }) {
  const [records, setRecords] = useState<LegacyRecord[]>();
  const [choices, setChoices] = useState<Record<string, Status | ''>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const selected = records?.flatMap((record) => {
    const status = choices[record.ref.path];
    return status ? [{ record, status }] : [];
  }) ?? [];

  async function scan() {
    setBusy(true);
    setError('');
    try {
      setRecords(await findLegacyContent(database));
      setChoices({});
      setResult('');
    } catch {
      setError('The audit failed. Check your connection and administrator permissions, then try again.');
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    setBusy(true);
    setError('');
    try {
      const { updated, skipped } = await migrateLegacyContent(database, selected);
      const reviewed = new Set([...updated, ...skipped]);
      setRecords((items) => items?.filter((record) => !reviewed.has(record.ref.path)));
      setChoices({});
      setResult(`${updated.length} updated. ${skipped.length} skipped since review.${skipped.length ? ' Scan again to review changed records.' : ''}`);
    } catch {
      setError('Unable to confirm the migration. Scan again to verify the database before retrying.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-8 border-y border-ink/15 py-6">
      <h2 className="text-2xl">Review legacy storefront content</h2>
      <p className="mt-3 text-sm">Find records without a publication status. Check each record against what customers should see, then choose Published or Draft. Only the status field is added.</p>
      <button disabled={busy} className="btn-pill mt-5 disabled:opacity-40" onClick={scan}>Scan for missing status</button>
      {busy && <p role="status" className="mt-4">Working with Firestore…</p>}
      {records && (
        <>
          <p role="status" className="mt-4 text-sm">{records.length} records to review.</p>
          {records.length > 0 && (
            <>
              <ul className="mt-3 max-h-96 space-y-3 overflow-auto">
                {records.map((record) => {
                  const path = record.ref.path;
                  const products = record.ref.parent.id === 'products';
                  const siteSettings = record.ref.parent.id === 'site_settings';
                  const needsEditor = products || siteSettings || record.ref.parent.id === 'pages' && !canMigratePageStatus(record.id, record.data());
                  return (
                    <li key={path} className="rounded border border-ink/15 p-3 text-sm">
                      <label className="flex flex-wrap items-center justify-between gap-2">
                        <span className="break-all">{path}</span>
                        <select disabled={busy} value={choices[path] ?? ''} onChange={(event) => {
                          const value = event.currentTarget.value as Status | '';
                          setChoices((current) => ({ ...current, [path]: value }));
                        }}>
                          <option value="">Leave unchanged</option>
                          <option value="published" disabled={needsEditor}>Published</option>
                          <option value="draft">Draft</option>
                        </select>
                      </label>
                      {needsEditor && <Link className="mt-2 inline-block text-burgundy underline" to={siteSettings ? '/admin/settings' : `/admin/${products ? 'products' : 'pages'}/edit/${encodeURIComponent(record.id)}`}>
                        Review and publish in the editor
                      </Link>}
                      <details className="mt-2">
                        <summary className="cursor-pointer">Inspect record</summary>
                        <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all text-xs">
                          {JSON.stringify(record.data(), null, 2)}
                        </pre>
                      </details>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-4 text-sm">{selected.length} selected. Up to {migrationBatchSize} per batch.</p>
              <button className="btn-pill mt-3 disabled:opacity-40" disabled={busy || selected.length === 0 || selected.length > migrationBatchSize} onClick={apply}>
                Add selected statuses
              </button>
            </>
          )}
        </>
      )}
      {result && <p role="status" className="mt-4 text-sm">{result}</p>}
      {error && <p role="alert" className="mt-4 text-sm text-burgundy">{error}</p>}
    </section>
  );
}
