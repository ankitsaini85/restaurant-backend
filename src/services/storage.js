const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const enabled = String(process.env.OBJECT_STORAGE || '0') === '1';
let client;
function getClient() {
  if (!enabled) throw new Error('Object storage is disabled. Set OBJECT_STORAGE=1.');
  if (!process.env.R2_ENDPOINT || !process.env.R2_BUCKET ||
      !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    throw new Error('Object storage is enabled but its R2 endpoint, bucket, or credentials are missing.');
  }
  if (!client) client = new S3Client({
    region: process.env.R2_REGION || 'auto',
    endpoint: process.env.R2_ENDPOINT,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
    }
  });
  return client;
}
function safeExt(name) {
  const ext = path.extname(name || '').toLowerCase();
  return ['.jpg','.jpeg','.png','.webp'].includes(ext) ? ext : '.jpg';
}
async function uploadImage(file, folder = 'misc') {
  if (!file?.buffer) throw new Error('Image file is required.');
  const ext = safeExt(file.originalname);
  const key = `${folder}/${new Date().toISOString().slice(0,10)}/${crypto.randomUUID()}${ext}`;
  await getClient().send(new PutObjectCommand({
    Bucket: process.env.R2_BUCKET,
    Key: key,
    Body: file.buffer,
    ContentType: file.mimetype,
    CacheControl: 'public, max-age=31536000, immutable'
  }));
  const base = (process.env.R2_PUBLIC_URL || '').replace(/\/+$/, '');
  if (!base) throw new Error('R2_PUBLIC_URL is not configured.');
  return { key, url: `${base}/${key}` };
}
async function deleteImage(key) {
  if (!key) return;
  await getClient().send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key }));
}
async function storeBillSnapshot(billId, snapshot) {
  const key = `bills/${billId}/${crypto.randomUUID()}.json`;
  await getClient().send(new PutObjectCommand({
    Bucket: process.env.R2_BUCKET,
    Key: key,
    Body: Buffer.from(JSON.stringify(snapshot), 'utf8'),
    ContentType: 'application/json; charset=utf-8',
    CacheControl: 'private, no-store'
  }));
  return key;
}
async function getBillSnapshotUrl(key) {
  if (!key) return null;
  return getSignedUrl(getClient(), new GetObjectCommand({
    Bucket: process.env.R2_BUCKET,
    Key: key
  }), { expiresIn: 300 });
}
async function getImageDataUrl(imagePath) {
  if (!imagePath) return null;
  const parsedImageUrl = new URL(imagePath, 'http://restaurant.local');
  if (parsedImageUrl.pathname.startsWith('/uploads/')) {
    const filename = path.basename(parsedImageUrl.pathname);
    if (!filename || filename === '.' || filename === '..') {
      throw new Error('Bill image path is invalid.');
    }
    const uploadDir = path.resolve(process.env.UPLOAD_DIR || 'uploads');
    const filePath = path.resolve(uploadDir, filename);
    if (path.dirname(filePath) !== uploadDir) {
      throw new Error('Bill image path is invalid.');
    }
    const bytes = await fs.promises.readFile(filePath);
    const ext = path.extname(filename).toLowerCase();
    const contentType = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' :
      ext === '.webp' ? 'image/webp' : 'image/png';
    return `data:${contentType};base64,${bytes.toString('base64')}`;
  }

  const publicBase = String(process.env.R2_PUBLIC_URL || '').replace(/\/+$/, '');
  if (publicBase) {
    const baseUrl = new URL(publicBase);
    const basePath = baseUrl.pathname.replace(/\/+$/, '');
    if (parsedImageUrl.origin === baseUrl.origin && parsedImageUrl.pathname.startsWith(`${basePath}/`)) {
      const key = parsedImageUrl.pathname.slice(basePath.length + 1).split('/').map(decodeURIComponent).join('/');
      const object = await getClient().send(new GetObjectCommand({
        Bucket: process.env.R2_BUCKET,
        Key: key
      }));
      const bytes = await object.Body.transformToByteArray();
      const contentType = object.ContentType || 'image/png';
      return `data:${contentType};base64,${Buffer.from(bytes).toString('base64')}`;
    }
  }

  throw new Error('Bill image is not stored in the configured image storage.');
}
module.exports = { uploadImage, deleteImage, storeBillSnapshot, getBillSnapshotUrl, getImageDataUrl };
