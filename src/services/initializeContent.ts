import { doc, getDocFromServer, runTransaction, type Firestore } from 'firebase/firestore';
import { starterDocuments } from '../data/starterContent';

export async function reviewStarterContent(database: Firestore) {
  const missing: string[] = [];
  const existing: string[] = [];
  const documents = starterDocuments();
  for (let offset = 0; offset < documents.length; offset += 20) {
    const batch = documents.slice(offset, offset + 20);
    const snapshots = await Promise.all(batch.map(({ path }) => getDocFromServer(doc(database, path))));
    snapshots.forEach((snapshot) => (snapshot.exists() ? existing : missing).push(snapshot.ref.path));
  }
  return { missing, existing };
}

export async function initializeStarterContent(database: Firestore) {
  const documents = starterDocuments().map(({ path, data }) => ({ ref: doc(database, path), data }));
  return runTransaction(database, async (transaction) => {
    const snapshots = await Promise.all(documents.map(({ ref }) => transaction.get(ref)));
    const missing = documents.filter((_, index) => !snapshots[index].exists());
    for (const { ref, data } of missing) transaction.set(ref, data);
    return { created: missing.length, skipped: documents.length - missing.length };
  });
}
