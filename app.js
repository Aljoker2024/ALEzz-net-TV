import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertDatabaseReady, closePool, incrementPublicVisit, readPublicSite } from './db.js';
import { handleAuthMe, handleLogout, handleOAuthCallback, handleOAuthStart, requireAdmin, requireOwnerMutation } from './auth.js';
import { getAdminSite, saveAdminSite } from './admin-routes.js';
import { uploadProjectImage } from './storage.js';

const app = express();
const port = Number(process.env.PORT || 3000);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const acceptedImageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '2mb', strict: true }));

app.post('/api/auth/start', handleOAuthStart);
app.get('/api/auth/callback', handleOAuthCallback);
app.get('/api/auth/me', handleAuthMe);
app.post('/api/auth/logout', requireOwnerMutation, handleLogout);

app.get('/api/public/site', async (req, res) => {
  try {
    return res.json(await readPublicSite());
  } catch {
    return res.status(503).json({ error: 'بيانات الموقع غير متاحة مؤقتًا.' });
  }
});

app.post('/api/public/visit', async (req, res) => {
  if (req.get('x-ezznet-visit') !== '1') return res.status(204).end();
  try {
    await incrementPublicVisit();
    return res.status(204).end();
  } catch {
    return res.status(503).json({ error: 'تعذر تسجيل الزيارة.' });
  }
});

app.get('/api/admin/site', requireAdmin(), getAdminSite);
app.put('/api/admin/site', requireOwnerMutation, saveAdminSite);
app.post('/api/admin/uploads', requireOwnerMutation, express.raw({ type: acceptedImageTypes, limit: '2mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body)) return res.status(415).json({ error: 'صيغة الصورة غير مدعومة.' });
  try {
    const url = await uploadProjectImage(req.body, req.get('content-type'), req.get('x-asset-purpose'));
    return res.status(201).json({ url });
  } catch (error) {
    if (String(error?.message || '').startsWith('invalid_') || String(error?.message || '').startsWith('unsupported_') || error?.message === 'image_signature_mismatch') {
      return res.status(400).json({ error: 'الصورة غير صالحة أو نوعها غير مدعوم.' });
    }
    return res.status(502).json({ error: 'تعذر رفع الصورة إلى تخزين Manus الآن.' });
  }
});

app.get('/api/health', async (req, res) => {
  try {
    await assertDatabaseReady();
    return res.status(200).json({ status: 'ok' });
  } catch {
    return res.status(503).json({ status: 'unavailable' });
  }
});

app.use(express.static(dist, {
  index: 'index.html',
  etag: true,
  maxAge: 0,
  setHeaders(res) { res.setHeader('Cache-Control', 'no-cache'); }
}));
app.use((req, res) => res.status(404).type('text/plain').send('Not found'));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error?.type === 'entity.too.large' ? 413 : 400;
  return res.status(status).json({ error: status === 413 ? 'حجم الصورة يتجاوز الحد المسموح.' : 'تعذر معالجة الطلب.' });
});

try {
  await assertDatabaseReady();
  const server = app.listen(port, '0.0.0.0', () => console.log(`EzzNet server listening on ${port}`));
  const shutdown = async () => {
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
} catch {
  console.error('EzzNet server did not start: database schema/readiness is unavailable. Apply the checked-in migration first.');
  await closePool().catch(() => {});
  process.exit(1);
}
