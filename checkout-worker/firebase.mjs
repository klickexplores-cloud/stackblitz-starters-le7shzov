import { MediaFirestore, MediaError } from '../media-worker/firebase.mjs';

export class CheckoutFirestore extends MediaFirestore {
  constructor(env, fetcher) {
    super({ ...env, FIREBASE_MEDIA_WRITER_EMAIL: env.FIREBASE_CHECKOUT_WRITER_EMAIL,
      FIREBASE_MEDIA_WRITER_PASSWORD: env.FIREBASE_CHECKOUT_WRITER_PASSWORD }, fetcher);
  }

  async due(collection, now, max = 8) {
    const response = await this.request(this.base + ':runQuery', await this.writer(), 'POST', {
      structuredQuery: {
        from: [{ collectionId: collection }],
        where: { fieldFilter: { field: { fieldPath: 'nextAt' }, op: 'LESS_THAN_OR_EQUAL', value: { integerValue: String(now) } } },
        limit: max,
      },
    });
    if (!response.ok) throw new MediaError(503, 'Checkout recovery could not read its queue.');
    return (await response.json()).flatMap(({ document }) => document ? [document.name.split('/').at(-1)] : []);
  }
}
