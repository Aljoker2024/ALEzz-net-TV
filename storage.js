import { randomBytes } from 'node:crypto';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const IMAGE_TYPES = {
  'image/png': { extension: 'png', valid: bytes => bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) },
  'image/jpeg': { extension: 'jpg', valid: bytes => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
  'image/webp': { extension: 'webp', valid: bytes => bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' },
  'image/gif': { extension: 'gif', valid: bytes => bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)) }
};
const PURPOSES = new Set(['logo', 'channel', 'banner']);

export function validateImagePayload(contentType, bytes) {
  const type = String(contentType || '').split(';')[0].trim().toLowerCase();
  const definition = IMAGE_TYPES[type];
  if (!definition) throw new Error('unsupported_image_type');
  if (!Buffer.isBuffer(bytes) || bytes.length < 12 || bytes.length > MAX_IMAGE_BYTES) throw new Error('invalid_image_size');
  if (!definition.valid(bytes)) throw new Error('image_signature_mismatch');
  return { mimeType: type, extension: definition.extension };
}

export async function uploadProjectImage(bytes, contentType, purpose) {
  const image = validateImagePayload(contentType, bytes);
  if (!PURPOSES.has(String(purpose || ''))) throw new Error('invalid_asset_purpose');
  const apiUrl = process.env.MANUS_API_URL;
  const apiKey = process.env.MANUS_API_KEY;
  if (!apiUrl || !apiKey) throw new Error('storage_service_unavailable');

  const key = `ezznet/${purpose}/${randomBytes(16).toString('hex')}.${image.extension}`;
  const presignResponse = await fetch(`${String(apiUrl).replace(/\/+$/, '')}/v1/storage/presign/put?path=${encodeURIComponent(key)}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` }
  });
  let presign;
  try { presign = await presignResponse.json(); } catch { throw new Error('storage_presign_failed'); }
  if (!presignResponse.ok || typeof presign.url !== 'string') throw new Error('storage_presign_failed');
  let uploadUrl;
  try { uploadUrl = new URL(presign.url); } catch { throw new Error('storage_presign_failed'); }
  if (uploadUrl.protocol !== 'https:') throw new Error('storage_presign_failed');

  const uploadResponse = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': image.mimeType },
    body: bytes,
    redirect: 'error'
  });
  if (!uploadResponse.ok) throw new Error('storage_upload_failed');
  return `/manus-storage/${key}`;
}
