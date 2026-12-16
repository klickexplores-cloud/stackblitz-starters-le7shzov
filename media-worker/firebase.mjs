const authBase = 'https://identitytoolkit.googleapis.com/v1';
const firestoreBase = 'https://firestore.googleapis.com/v1';

export class MediaError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const firestoreValue = (value) => {
  if (value === null) return { nullValue: null };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(firestoreValue) } };
  if (value && typeof value === 'object') return { mapValue: { fields: encodeFields(value) } };
  throw new Error('Invalid Firestore value');
};
const encodeFields = (value) => Object.fromEntries(Object.entries(value).map(([key, item]) => [key, firestoreValue(item)]));
const decodeValue = (value) => {
  if ('mapValue' in value) return decodeFields(value.mapValue.fields);
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decodeValue);
  if ('integerValue' in value) return Number(value.integerValue);
  return Object.values(value)[0];
};
const decodeFields = (fields = {}) => Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decodeValue(value)]));
const decodeDoc = (value) => ({
  id: value.name.split('/').at(-1), path: value.name.split('/documents/')[1],
  data: decodeFields(value.fields), updateTime: value.updateTime,
});

export class MediaFirestore {
  constructor(env, fetcher = fetch) {
    const project = env.FIREBASE_PROJECT_ID;
    if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(project ?? '') || !env.FIREBASE_API_KEY) {
      throw new Error('Invalid Firebase media configuration');
    }
    this.env = env;
    this.fetcher = fetcher;
    this.database = `projects/${project}/databases/(default)/documents`;
    this.base = `${firestoreBase}/${this.database}`;
    this.authKey = encodeURIComponent(env.FIREBASE_API_KEY);
  }

  async request(url, token, method = 'GET', body) {
    return this.fetcher(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async administrator(token) {
    if (!token || token.length > 4096 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) {
      throw new MediaError(401, 'Sign in as an administrator.');
    }
    // Identity Toolkit validates the signed ID token against this project's web key.
    // Firestore independently verifies the same token and only exposes the caller's role.
    const account = await this.request(`${authBase}/accounts:lookup?key=${this.authKey}`, null, 'POST', { idToken: token });
    if (!account.ok) {
      if (account.status >= 500 || account.status === 429) throw new MediaError(503, 'Administrator verification is temporarily unavailable.');
      throw new MediaError(401, 'Sign in again to manage media.');
    }
    const user = (await account.json()).users?.[0];
    const uid = user?.localId;
    if (!uid || user.disabled) throw new MediaError(401, 'Sign in again to manage media.');
    const role = await this.get('administrators/' + uid, token);
    if (role?.data.role !== true) throw new MediaError(403, 'Media management requires an active administrator.');
    return uid;
  }

  async writer() {
    if (this.session?.expiry > Date.now()) return this.session.token;
    const response = await this.request(`${authBase}/accounts:signInWithPassword?key=${this.authKey}`, null, 'POST', {
      email: this.env.FIREBASE_MEDIA_WRITER_EMAIL, password: this.env.FIREBASE_MEDIA_WRITER_PASSWORD, returnSecureToken: true,
    });
    if (!response.ok) throw new MediaError(503, 'Media storage is unavailable.');
    const { idToken, expiresIn } = await response.json();
    if (!idToken || !Number.isFinite(Number(expiresIn))) throw new MediaError(503, 'Media storage is unavailable.');
    this.session = { token: idToken, expiry: Date.now() + (Number(expiresIn) - 60) * 1000 };
    return idToken;
  }

  async get(path, token) {
    const response = await this.request(`${this.base}/${documentPath(path)}`, token ?? await this.writer());
    if (response.status === 404) return null;
    if (!response.ok) throw new MediaError(response.status === 401 || response.status === 403 ? 403 : 503, 'Media storage read failed.');
    return decodeDoc(await response.json());
  }

  async list(path, token, { cursor = '', limit = 48 } = {}) {
    const params = new URLSearchParams({ pageSize: String(limit) });
    if (cursor) params.set('pageToken', cursor);
    const response = await this.request(`${this.base}/${documentPath(path)}?${params}`, token ?? await this.writer());
    if (!response.ok) throw new MediaError(503, 'Media records could not be listed.');
    const result = await response.json();
    return { records: (result.documents ?? []).map(decodeDoc), cursor: result.nextPageToken ?? '' };
  }

  async pageVersions(token, limit) {
    const response = await this.request(this.base + ':runQuery', token, 'POST', {
      structuredQuery: { from: [{ collectionId: 'versions', allDescendants: true }], limit },
    });
    if (!response.ok) throw new MediaError(503, 'Page publication history could not be reviewed.');
    return (await response.json()).flatMap(({ document }) => document ? [decodeDoc(document)] : []);
  }

  // Preconditions match the exact snapshots read before a transition. A batch is atomic.
  async commit(puts) {
    const writes = puts.map(({ path, data, previous, verify, mask, serverTime }) => ({
      ...(verify ? { verify: `${this.database}/${path}` } : {
        update: { name: `${this.database}/${path}`, fields: encodeFields(data) },
      }),
      ...(serverTime ? { updateTransforms: [{ fieldPath: serverTime, setToServerValue: 'REQUEST_TIME' }] } : {}),
      ...(mask ? { updateMask: { fieldPaths: mask } } : {}),
      currentDocument: previous ? { updateTime: previous.updateTime } : { exists: false },
    }));
    const response = await this.request(this.base + ':commit', await this.writer(), 'POST', { writes });
    if (response.status === 409 || response.status === 400 && (await response.clone().json().catch(() => null))?.error?.status === 'FAILED_PRECONDITION') {
      throw new MediaError(409, 'Another request changed this record. Refresh and try again.');
    }
    if (!response.ok) throw new MediaError(503, 'The media change could not be saved.');
  }
}

const documentPath = (path) => path.split('/').map(encodeURIComponent).join('/');
