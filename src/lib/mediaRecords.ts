import type { ImageFrame, LibraryItem, MediaDetails } from '../services/mediaLibrary';
import { mediaSrc } from './media';

const initialFrame: ImageFrame = { ratio: 'original', x: 50, y: 50 };
const ratios: string[] = ['original', 'square', 'portrait', 'landscape'];
const statuses: string[] = ['draft', 'replacement', 'published', 'deletion-requested'];
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, max: number) => typeof value === 'string' && value.length <= max
  && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : undefined;
function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}
function frame(value: unknown): ImageFrame | undefined {
  const { x, y, ratio } = object(value);
  if (typeof ratio === 'string' && ratios.includes(ratio) && integer(x, 0, 100) && integer(y, 0, 100)) {
    return { x, y, ratio: ratio as ImageFrame['ratio'] };
  }
}

function fields(record: Record<string, unknown>, id: string, legacy = false) {
  const name = text(record.name, 100);
  const alt = text(record.alt, 180);
  const rawFolder = text(record.folder, 60);
  const folder = rawFolder !== undefined && (!rawFolder || /^[\p{L}\p{N} _-]+$/u.test(rawFolder)) ? rawFolder : undefined;
  const crop = object(record.crop);
  const desktop = frame(crop.desktop), mobile = frame(crop.mobile);
  const invalid = (value: unknown, normalized: unknown) => normalized === undefined && (!legacy || value !== undefined);
  const needsReview = !name || invalid(record.alt, alt) || invalid(record.folder, folder)
    || (!legacy || record.crop !== undefined) && (!desktop || !mobile);
  const details: MediaDetails = {
    name: name || id, alt: alt ?? '', folder: folder ?? '',
    crop: { desktop: desktop ?? initialFrame, mobile: mobile ?? initialFrame },
  };
  return { details, needsReview };
}

function asset(value: unknown) {
  const { width, height, bytes, format } = object(value);
  if (integer(width, 1, 6000) && integer(height, 1, 6000) && width * height <= 24_000_000
    && integer(bytes, 1, 5_000_000) && typeof format === 'string' && ['jpg', 'png', 'webp'].includes(format)) {
    return { width, height, bytes, format };
  }
}

export function normalizeManagedRecord(value: unknown): LibraryItem | undefined {
  const raw = object(value);
  if (typeof raw.id !== 'string' || !raw.id) return;
  const { details, needsReview } = fields(raw, raw.id);
  const validStatus = typeof raw.status === 'string' && statuses.includes(raw.status);
  const pending = asset(raw.pending);
  const active = asset(raw.active);
  const until = object(raw.rollback).until;
  const published = object(raw.published);
  const publicUrl = mediaSrc({ url: typeof published.url === 'string' ? published.url : '', managed: true,
    id: raw.id, name: '', alt: '', version: 0 });
  const validPublished = raw.status !== 'published' && !raw.published || !!publicUrl;
  const valid = validStatus && integer(raw.revision, 1) && integer(raw.updatedAt, 1)
    && validPublished && (!raw.pending || !!pending) && (!raw.active || !!active)
    && (raw.status === 'deletion-requested' || !!(pending || active))
    && (!raw.rollback || integer(until, 1));
  return {
    ...details, id: raw.id, status: valid ? raw.status as LibraryItem['status'] : 'needs-review',
    revision: integer(raw.revision, 1) ? raw.revision : 0, needsReview: needsReview || !valid,
    pending, active, rollback: integer(until, 1) ? { until } : null,
    updatedAt: integer(raw.updatedAt, 1) ? raw.updatedAt : undefined,
    approval: !!raw.approval,
  };
}

export function normalizeLegacyRecord(id: string, value: unknown) {
  const raw = object(value);
  const { details, needsReview } = fields(raw, id, true);
  const source = { ...details, id, url: typeof raw.url === 'string' ? raw.url : '',
    version: integer(raw.version, 0) ? raw.version : 0, managed: raw.managed === true };
  const url = mediaSrc(source, 800);
  const width = integer(raw.width, 1, 30_000) ? raw.width : undefined;
  const height = integer(raw.height, 1, 30_000) ? raw.height : undefined;
  return {
    ...details, id, url, thumbnail: mediaSrc(source, 320), width, height, status: 'legacy' as const, pending: null,
    needsReview: needsReview || !url || raw.width !== undefined && !width || raw.height !== undefined && !height
      || raw.updatedAt !== undefined && !integer(raw.updatedAt, 1),
  };
}
