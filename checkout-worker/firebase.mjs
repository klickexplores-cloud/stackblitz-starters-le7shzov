import { MediaFirestore, MediaError } from '../media-worker/firebase.mjs';

import { checkIdentity, matchesStage } from './isolation.mjs';

class ScopedStore extends MediaFirestore {
  async writer() {
    const token = await super.writer();
    if (this.uid) checkIdentity(token, this.env.FIREBASE_PROJECT_ID, this.uid);
    return token;
  }
}

export class CheckoutFirestore extends ScopedStore {
  constructor(env, fetcher) {
    const emulator = fetcher && env.FIREBASE_PROJECT_ID?.startsWith('demo-');
    if (!emulator && !matchesStage(env)) throw new Error('Checkout staging is locked');
    super({ ...env, FIREBASE_MEDIA_WRITER_EMAIL: env.FIREBASE_CHECKOUT_WRITER_EMAIL,
      FIREBASE_MEDIA_WRITER_PASSWORD: env.FIREBASE_CHECKOUT_WRITER_PASSWORD }, fetcher);
    this.verifier = new ScopedStore({ ...env, FIREBASE_MEDIA_WRITER_EMAIL: env.FIREBASE_CHECKOUT_VERIFIER_EMAIL,
      FIREBASE_MEDIA_WRITER_PASSWORD: env.FIREBASE_CHECKOUT_VERIFIER_PASSWORD }, fetcher);
    if (!emulator) {
      this.uid = env.CHECKOUT_WRITER_UID;
      this.verifier.uid = env.CHECKOUT_VERIFIER_UID;
    }
  }

  async attest(path, data) {
    await this.verifier.commit([{ path, data }]);
  }

  async due(collection, now, max = 8, field = 'nextAt', cursor, details = false) {
    const response = await this.request(this.base + ':runQuery', await this.writer(), 'POST', {
      structuredQuery: {
        from: [{ collectionId: collection }],
        where: { fieldFilter: { field: { fieldPath: field }, op: 'LESS_THAN_OR_EQUAL', value: { integerValue: String(now) } } },
        orderBy: [field, '__name__'].map(fieldPath => ({ field: { fieldPath }, direction: 'ASCENDING' })),
        ...(cursor ? { startAt: { before: false, values: [
          { integerValue: String(cursor.at) }, { referenceValue: this.database + '/' + collection + '/' + cursor.id },
        ] } } : {}),
        select: { fields: [{fieldPath:field}] },
        limit: max,
      },
    });
    if (!response.ok) throw new MediaError(503, 'Checkout recovery could not read its queue.');
    return (await response.json()).flatMap(({ document }) => {
      if (!document) return [];
      const id = document.name.split('/').at(-1);
      return [details ? { id, at: Number(document.fields[field].integerValue) } : id];
    });
  }
}
