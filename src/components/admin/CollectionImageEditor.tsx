import { useState } from 'react';
import { doc, getDocFromServer, runTransaction, snapshotEqual, type DocumentSnapshot } from 'firebase/firestore';
import { useContent } from '../../context/ContentContext';
import { mediaSelectable } from '../../lib/media';
import { adminButton, adminInput, useAdmin } from './AdminShell';

export default function CollectionImageEditor() {
  const { database } = useAdmin();
  const { categories, media } = useContent();
  const [opened, setOpened] = useState<DocumentSnapshot>();
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const options = Object.values(media).filter(mediaSelectable);

  async function choose(id: string) {
    setOpened(undefined);
    setFeedback('');
    if (!id) return;
    setBusy(true);
    try {
      const snapshot = await getDocFromServer(doc(database, 'categories', id));
      if (snapshot.data()?.status !== 'published') throw new Error('This collection is no longer published.');
      setOpened(snapshot);
      setSelected(typeof snapshot.data()?.imageId === 'string' ? snapshot.data()?.imageId : '');
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Could not load the collection.');
    } finally { setBusy(false); }
  }

  async function save() {
    if (!opened) return;
    setBusy(true);
    setFeedback('');
    try {
      await runTransaction(database, async (transaction) => {
        const [current, asset] = await Promise.all([
          transaction.get(opened.ref),
          selected ? transaction.get(doc(database, 'media', selected)) : Promise.resolve(undefined),
        ]);
        if (!snapshotEqual(current, opened)) throw new Error('This collection changed. Select it again before saving.');
        if (selected && (asset?.data()?.status !== 'published' || !mediaSelectable(asset?.data()))) {
          throw new Error('Choose an available published image.');
        }
        transaction.update(opened.ref, { imageId: selected });
      });
      setOpened(await getDocFromServer(opened.ref));
      setFeedback('Collection image saved.');
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Could not update the collection.');
    } finally { setBusy(false); }
  }

  return <section className="rounded-xl border border-ink/10 bg-white p-6">
    <h2 className="text-2xl font-semibold">Collection images</h2>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <label className="text-sm">Published collection<select className={adminInput} disabled={busy}
        value={opened?.id ?? ''} onChange={(event) => void choose(event.target.value)}>
        <option value="">Choose a collection</option>
        {categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label className="text-sm">Published image<select className={adminInput} value={selected} disabled={!opened || busy}
        onChange={(event) => setSelected(event.target.value)}>
        <option value="">No image</option>
        {selected && !options.some((item) => item.id === selected) && <option value={selected} disabled>Current image unavailable</option>}
        {options.map((item) => <option key={item.id} value={item.id}>{typeof item.name === 'string' && item.name.trim() ? item.name : item.id}</option>)}
      </select></label>
    </div>
    <button className={adminButton + ' mt-4'} disabled={!opened || busy || selected === (opened.data()?.imageId ?? '')} onClick={() => void save()}>Save collection image</button>
    {feedback && <p role="status" className="mt-2 text-sm">{feedback}</p>}
  </section>;
}
