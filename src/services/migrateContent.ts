import {
  collection, getDocsFromServer, runTransaction, snapshotEqual,
  type DocumentData, type Firestore, type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { canMigratePageStatus } from './infoPages';
import type { Status } from '../types';

const storefrontCollections = ['site_settings', 'categories', 'products', 'homepage_sections', 'media', 'pages'];
export const migrationBatchSize = 40;

export type LegacyRecord = QueryDocumentSnapshot<DocumentData>;
export type MigrationChoice = { record: LegacyRecord; status: Status };

export async function findLegacyContent(database: Firestore): Promise<LegacyRecord[]> {
  const snapshots = await Promise.all(storefrontCollections.map((name) => getDocsFromServer(collection(database, name))));
  return snapshots.flatMap(({ docs }) => docs.filter((record) => !Object.hasOwn(record.data(), 'status')));
}

export async function migrateLegacyContent(database: Firestore, choices: MigrationChoice[]) {
  if (choices.length > migrationBatchSize) throw new Error(`Review up to ${migrationBatchSize} records per batch.`);

  return runTransaction(database, async (transaction) => {
    const current = await Promise.all(choices.map(({ record }) => transaction.get(record.ref)));
    const skipped: string[] = [];
    const updated: string[] = [];

    choices.forEach(({ record, status }, index) => {
      const snapshot = current[index];
      if (!snapshot.exists() || Object.hasOwn(snapshot.data(), 'status') || !snapshotEqual(record, snapshot)) {
        skipped.push(record.ref.path);
        return;
      }
      if (status === 'published' && (record.ref.parent.id === 'products' || record.ref.parent.id === 'site_settings'
        || record.ref.parent.id === 'pages' && !canMigratePageStatus(record.id, snapshot.data()))) {
        skipped.push(record.ref.path);
        return;
      }
      transaction.update(record.ref, { status });
      updated.push(record.ref.path);
    });

    return { updated, skipped };
  });
}
