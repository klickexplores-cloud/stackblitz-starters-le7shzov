import { MediaError } from './firebase.mjs';

export const formats = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const maxBytes = 5_000_000;
export const maxDimension = 6000;
const acceptedFormats = Object.values(formats);
const encoder = new TextEncoder();
const startsWith = (bytes, header, offset = 0) => header.every((byte, index) => bytes[index + offset] === byte);

export function identifyImage(bytes) {
  if (bytes.length < 16) return undefined;
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(bytes, [137, 80, 78, 71, 13, 10, 26, 10])) return 'png';
  if (startsWith(bytes, [82, 73, 70, 70]) && startsWith(bytes, [87, 69, 66, 80], 8)) return 'webp';
}

function rasterDimensions(bytes, format) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (format === 'png') {
    if (bytes.length < 45 || data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452) return;
    let imageData = false;
    for (let offset = 8, chunks = 0; chunks++ < 2048 && offset + 12 <= bytes.length;) {
      const length = data.getUint32(offset);
      const chunk = data.getUint32(offset + 4);
      offset += length + 12;
      if (offset > bytes.length || chunk === 0x6163544c) return; // Reject animated PNG.
      if (chunk === 0x49444154) imageData = true;
      if (chunk === 0x49454e44 && length === 0 && imageData && offset === bytes.length) return [data.getUint32(16), data.getUint32(20)];
    }
  } else if (format === 'jpg') {
    if (bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) return;
    for (let offset = 2, segments = 0; segments++ < 2048 && offset + 4 <= bytes.length;) {
      if (bytes[offset++] !== 0xff) return;
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (offset + 2 > bytes.length || marker === 0xda || marker === 0xd9) return;
      const length = data.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) return;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) return [data.getUint16(offset + 5), data.getUint16(offset + 3)];
      offset += length;
    }
  } else if (format === 'webp' && bytes.length >= 30 && data.getUint32(4, true) + 8 === bytes.length) {
    let canvas;
    let image;
    const little24 = (offset) => bytes[offset] + (bytes[offset + 1] << 8) + (bytes[offset + 2] << 16);
    for (let offset = 12, chunks = 0; chunks++ < 2048 && offset + 8 <= bytes.length;) {
      const type = data.getUint32(offset);
      const length = data.getUint32(offset + 4, true);
      const start = offset + 8;
      offset = start + length + (length % 2);
      if (offset > bytes.length || type === 0x414e494d || type === 0x414e4d46) return;
      if (type === 0x56503858 && length === 10) {
        if (bytes[start] & 2) return;
        canvas = [little24(start + 4) + 1, little24(start + 7) + 1];
      }
      if (type === 0x56503820 && length >= 10 && startsWith(bytes, [0x9d, 1, 0x2a], start + 3)) {
        image = [data.getUint16(start + 6, true) & 0x3fff, data.getUint16(start + 8, true) & 0x3fff];
      }
      if (type === 0x5650384c && length >= 5 && bytes[start] === 0x2f) {
        const bits = data.getUint32(start + 1, true);
        image = [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
      }
    }
    if (image) return canvas ?? image;
  }
}

export function validateImage(bytes) {
  const format = identifyImage(bytes);
  const size = rasterDimensions(bytes, format);
  if (bytes.length > maxBytes || !size || !size.every((side) => side > 0 && side <= maxDimension) || size[0] * size[1] > 24_000_000) {
    throw new MediaError(422, 'Choose a valid still JPEG, PNG, or WebP image within the size and dimension limits.');
  }
  return format;
}

export function verifyAsset(result, publicId, type, { format, bytes } = {}) {
  if (!result || result.public_id !== publicId || result.type !== type || result.resource_type !== 'image'
    || !acceptedFormats.includes(result.format) || format && result.format !== format
    || !Number.isInteger(result.bytes) || result.bytes <= 0 || result.bytes > maxBytes || bytes && result.bytes !== bytes
    || ![result.width, result.height].every((side) => Number.isInteger(side) && side > 0 && side <= maxDimension)
    || result.width * result.height > 24_000_000 || !Number.isSafeInteger(result.version) || result.version <= 0
    || typeof result.asset_id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(result.asset_id)) {
    throw new MediaError(422, 'Cloudinary did not verify an approved image. The asset was not accepted.');
  }
  return {
    publicId, type, assetId: result.asset_id, format: result.format, bytes: result.bytes,
    width: result.width, height: result.height, version: result.version,
  };
}

async function hash(algorithm, value) {
  return new Uint8Array(await crypto.subtle.digest(algorithm, encoder.encode(value)));
}
const hex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export class CloudinaryImages {
  constructor(env, fetcher = fetch) {
    const cloud = env.CLOUDINARY_CLOUD_NAME;
    const prefix = env.CLOUDINARY_MEDIA_PREFIX;
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(cloud ?? '') ||
      !/^[a-z0-9][a-z0-9_-]{0,48}$/.test(prefix ?? '') ||
      !/^\d{1,32}$/.test(env.CLOUDINARY_API_KEY ?? '') || !env.CLOUDINARY_API_SECRET) {
      throw new MediaError(503, 'Cloudinary staging is not configured.');
    }
    this.env = env;
    this.fetcher = fetcher;
    this.cloud = cloud;
    this.prefix = prefix;
    this.api = 'https://api.cloudinary.com/v1_1/' + cloud;
  }

  assetId(key, type) {
    return `${this.prefix}/${type === 'authenticated' ? 'drafts' : 'published'}/${key}`;
  }

  checked(result, publicId, type, expected) {
    return verifyAsset(result, publicId, type, expected);
  }

  async lookup(publicId, type) {
    const response = await this.fetcher(`${this.api}/resources/image/${type}/${encodeURIComponent(publicId)}`, {
      headers: { Authorization: 'Basic ' + btoa(this.env.CLOUDINARY_API_KEY + ':' + this.env.CLOUDINARY_API_SECRET) },
      redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new MediaError(502, 'Cloudinary verification is temporarily unavailable.');
    return response.json();
  }

  async upload(publicId, type, image, format) {
    const parameters = {
      allowed_formats: 'jpg,jpeg,png,webp',
      overwrite: 'false', public_id: publicId, timestamp: String(Math.floor(Date.now() / 1000)), type,
    };
    const canonical = Object.entries(parameters).sort(([a], [b]) => a < b ? -1 : 1)
      .map(([key, value]) => key + '=' + value).join('&');
    const signature = hex(await hash('SHA-256', canonical + this.env.CLOUDINARY_API_SECRET));
    const body = new FormData();
    for (const [key, value] of Object.entries(parameters)) body.set(key, value);
    body.set('signature', signature);
    body.set('api_key', this.env.CLOUDINARY_API_KEY);
    body.set('file', new Blob([image], { type: format === 'jpg' ? 'image/jpeg' : 'image/' + format }), 'image.' + format);
    const response = await this.fetcher(this.api + '/image/upload', {
      method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok && response.status !== 409) throw new MediaError(502, 'Cloudinary could not accept the image. The previous image was retained.');
    // The authenticated provider lookup is the authority. The upload response and any
    // browser-provided metadata are never used to construct the published record.
    return verifyAsset(await this.lookup(publicId, type), publicId, type, { format, bytes: image.byteLength });
  }

  path(asset) {
    if (!asset.publicId.startsWith(this.prefix + '/') || !/^[a-z0-9_/-]+$/.test(asset.publicId)
      || !['upload', 'authenticated'].includes(asset.type) || !acceptedFormats.includes(asset.format)
      || !Number.isSafeInteger(asset.version) || asset.version <= 0) throw new MediaError(422, 'Invalid managed asset.');
    return `v${asset.version}/${asset.publicId}.${asset.format}`;
  }

  publicUrl(asset) {
    if (asset.type !== 'upload') throw new MediaError(422, 'Draft images cannot be delivered publicly.');
    return `https://res.cloudinary.com/${this.cloud}/image/upload/${this.path(asset)}`;
  }

  async confirmPublic(asset) {
    const response = await this.fetcher(this.publicUrl(asset), {
      method: 'HEAD', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok || formats[response.headers.get('Content-Type')?.split(';', 1)[0]] !== asset.format) {
      throw new MediaError(502, 'The approved image is not yet available for delivery. Resume publication shortly.');
    }
  }

  async privateImage(asset, thumbnail = false) {
    if (asset.type !== 'authenticated' || !asset.publicId.startsWith(this.prefix + '/drafts/')) {
      throw new MediaError(422, 'Only private images can be previewed here.');
    }
    const path = this.path(asset);
    const transformation = thumbnail === 'crop' ? 'c_fill,ar_1:1,w_320' : thumbnail ? 'c_limit,w_320' : '';
    const signedPath = transformation ? transformation + '/' + path : path;
    const digest = await hash('SHA-1', signedPath + this.env.CLOUDINARY_API_SECRET);
    const signature = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').slice(0, 8);
    const response = await this.fetcher(`https://res.cloudinary.com/${this.cloud}/image/authenticated/s--${signature}--/${signedPath}`, {
      redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new MediaError(502, 'The private image is temporarily unavailable.');
    return response;
  }
}
