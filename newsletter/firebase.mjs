const authBase = 'https://identitytoolkit.googleapis.com/v1';
const firestoreBase = 'https://firestore.googleapis.com/v1';

export class SubscriberWriter {
  constructor(env, fetcher = (url, init) => fetch(url, init), now = Date.now) {
    this.env = env;
    this.fetcher = fetcher;
    this.now = now;
  }

  async token() {
    if (this.session?.expires > this.now()) return this.session.token;
    const { FIREBASE_API_KEY, FIREBASE_WRITER_EMAIL, FIREBASE_WRITER_PASSWORD } = this.env;
    const response = await this.fetcher(`${authBase}/accounts:signInWithPassword?key=${encodeURIComponent(FIREBASE_API_KEY)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: FIREBASE_WRITER_EMAIL, password: FIREBASE_WRITER_PASSWORD, returnSecureToken: true }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error('Newsletter writer authentication failed');
    const { idToken, expiresIn } = await response.json();
    if (typeof idToken !== 'string' || !Number.isFinite(Number(expiresIn))) {
      throw new Error('Invalid newsletter writer session');
    }
    this.session = { token: idToken, expires: this.now() + (Number(expiresIn) - 60) * 1000 };
    return idToken;
  }

  async create(email) {
    const project = encodeURIComponent(this.env.FIREBASE_PROJECT_ID);
    const path = `${firestoreBase}/projects/${project}/databases/(default)/documents/subscribers`;
    const response = await this.fetcher(`${path}?documentId=${encodeURIComponent(email)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await this.token()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ fields: { email: { stringValue: email }, source: { stringValue: 'website' } } }),
      signal: AbortSignal.timeout(8_000),
    });
    if (response.ok) return;
    if (response.status === 409 && (await response.json()).error?.status === 'ALREADY_EXISTS') return;
    if (response.status === 401) this.session = undefined;
    throw new Error('Newsletter subscriber write failed');
  }
}
