const express = require('express');
const { Pool } = require('pg');
const multer = require('multer');
const crypto = require('crypto');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 10000;
const DATABASE_URL = process.env.DATABASE_URL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;

if (!DATABASE_URL) {
  console.error('DATABASE_URL is required. Add a PostgreSQL database on Render and set DATABASE_URL.');
  process.exit(1);
}
if (!ADMIN_PASSWORD || !SESSION_SECRET) {
  console.error('Set ADMIN_PASSWORD and SESSION_SECRET in Render environment variables.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype)) {
      return cb(new Error('Please upload a JPG, PNG, WEBP or GIF image.'));
    }
    cb(null, true);
  }
});

function makeToken() {
  const payload = Buffer.from(JSON.stringify({ role: 'admin', exp: Date.now() + 12 * 60 * 60 * 1000 })).toString('base64url');
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return payload + '.' + signature;
}
function isAdmin(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const parts = token.split('.');
  if (parts.length !== 2) return res.status(401).json({ error: 'Admin login required.' });
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(parts[0]).digest('base64url');
  const a = Buffer.from(parts[1]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Invalid admin session.' });
  try {
    const data = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    if (data.role !== 'admin' || data.exp < Date.now()) return res.status(401).json({ error: 'Admin session expired.' });
  } catch {
    return res.status(401).json({ error: 'Invalid admin session.' });
  }
  next();
}

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS appointments (
      id BIGSERIAL PRIMARY KEY, patient_name TEXT NOT NULL, phone TEXT NOT NULL,
      preferred_date DATE, preferred_time TEXT, reason TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS patient_id TEXT;
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending';
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS token_no INTEGER;
    CREATE TABLE IF NOT EXISTS patients (
      id BIGSERIAL PRIMARY KEY, patient_id TEXT UNIQUE NOT NULL, patient_name TEXT NOT NULL, phone TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS daily_token_counters (visit_date DATE PRIMARY KEY, last_token INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS prescriptions (
      id BIGSERIAL PRIMARY KEY, patient_id TEXT, patient_name TEXT NOT NULL, phone TEXT, diagnosis TEXT, medicines TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS enquiries (
      id BIGSERIAL PRIMARY KEY, patient_name TEXT NOT NULL, phone TEXT NOT NULL,
      message TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS gallery (
      id BIGSERIAL PRIMARY KEY, filename TEXT NOT NULL, mime_type TEXT NOT NULL,
      image_data TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS reviews (
      id BIGSERIAL PRIMARY KEY, patient_name TEXT NOT NULL, rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      review_text TEXT NOT NULL, approved BOOLEAN DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);
}

app.get('/api/health', async (_req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, database: 'connected' }); }
  catch { res.status(503).json({ ok: false, database: 'unavailable' }); }
});

app.post('/api/admin/login', (req, res) => {
  const password = String(req.body.password || '');
  const a = Buffer.from(password);
  const b = Buffer.from(ADMIN_PASSWORD);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Incorrect admin password.' });
  res.json({ token: makeToken() });
});

app.post('/api/patients', async (req, res) => {
  const { name, phone } = req.body || {};
  if (!name?.trim() || !phone?.trim()) return res.status(400).json({ error: 'Name and phone are required.' });
  try {
    const patientId = 'DRS-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    await pool.query('INSERT INTO patients (patient_id, patient_name, phone) VALUES ($1,$2,$3)', [patientId, name.trim(), phone.trim()]);
    res.status(201).json({ message: 'Patient registered.', patient_id: patientId });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Could not register patient. Please try again.' }); }
});

app.post('/api/appointments', async (req, res) => {
  const { name, phone, date, time, reason, patient_id } = req.body || {};
  if (!name?.trim() || !phone?.trim()) return res.status(400).json({ error: 'Name and phone are required.' });
  try {
    await pool.query(
      'INSERT INTO appointments (patient_name, phone, patient_id, preferred_date, preferred_time, reason) VALUES ($1,$2,$3,$4,$5,$6)',
      [name.trim(), phone.trim(), String(patient_id || '').trim() || null, date || null, time || null, String(reason || '').trim()]
    );
    res.status(201).json({ message: 'Appointment request received. The clinic will contact you to confirm.' });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Could not save appointment. Please try again.' }); }
});

app.post('/api/enquiries', async (req, res) => {
  const { name, phone, message } = req.body || {};
  if (!name?.trim() || !phone?.trim() || !message?.trim()) return res.status(400).json({ error: 'Please complete all fields.' });
  try {
    await pool.query('INSERT INTO enquiries (patient_name, phone, message) VALUES ($1,$2,$3)', [name.trim(), phone.trim(), message.trim()]);
    res.status(201).json({ message: 'Your enquiry has been sent successfully.' });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Could not save enquiry. Please try again.' }); }
});

app.get('/api/reviews', async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, patient_name, rating, review_text, created_at FROM reviews WHERE approved = TRUE ORDER BY created_at DESC LIMIT 30');
    res.json(rows);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Could not load reviews.' }); }
});

app.post('/api/reviews', async (req, res) => {
  const { name, rating, review } = req.body || {};
  const score = Number(rating);
  if (!name?.trim() || !review?.trim() || !Number.isInteger(score) || score < 1 || score > 5) {
    return res.status(400).json({ error: 'Please enter your name, review and a rating from 1 to 5.' });
  }
  try {
    await pool.query('INSERT INTO reviews (patient_name, rating, review_text) VALUES ($1,$2,$3)', [name.trim(), score, review.trim()]);
    res.status(201).json({ message: 'Thank you. Your review will appear after clinic approval.' });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Could not submit review.' }); }
});

app.get('/api/medicine-search', async (req, res) => {
  const term = String(req.query.q || '').trim();
  if (term.length < 2) return res.status(400).json({ error: 'Enter at least 2 letters.' });
  try {
    const url = 'https://clinicaltables.nlm.nih.gov/api/rxterms/v3/search?terms=' + encodeURIComponent(term) + '&ef=STRENGTHS_AND_FORMS';
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('Medicine information service unavailable');
    const data = await response.json();
    const names = Array.isArray(data?.[1]) ? data[1] : [];
    res.json({ results: names.slice(0, 12).map((name, i) => ({ id: i, name })) });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: 'Medicine information search is temporarily unavailable. Please try again later.' });
  }
});

app.get('/api/medicine-images', async (req, res) => {
  const term = String(req.query.q || '').trim();
  if (term.length < 2) return res.status(400).json({ error: 'Enter at least 2 letters.' });
  const apiKey = process.env.SERPAPI_API_KEY;
  if (!apiKey) return res.status(503).json({ error: 'Online medicine photos are not configured yet. Add SERPAPI_API_KEY in Render Environment.' });
  try {
    const url = new URL('https://serpapi.com/search.json');
    url.searchParams.set('engine', 'google_images');
    url.searchParams.set('q', term + ' medicine packaging India');
    url.searchParams.set('api_key', apiKey);
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('Online image search service unavailable');
    const data = await response.json();
    const results = Array.isArray(data.images_results) ? data.images_results : [];
    res.json({ results: results.slice(0, 12).map(item => ({
      image: typeof item.thumbnail === 'string' && item.thumbnail.startsWith('https://') ? item.thumbnail : '',
      title: String(item.title || '').slice(0, 180),
      source: String(item.source || '').slice(0, 100)
    })).filter(item => item.image) });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: 'Online medicine photos are temporarily unavailable. Please try again.' });
  }
});

app.get('/api/admin/appointments', isAdmin, async (_req, res) => {
  try { const { rows } = await pool.query('SELECT * FROM appointments ORDER BY created_at DESC LIMIT 200'); res.json(rows); }
  catch (err) { console.error(err); res.status(500).json({ error: 'Could not load appointments.' }); }
});
app.patch('/api/admin/appointments/:id', isAdmin, async (req, res) => {
  const status = String(req.body.status || '');
  if (!['confirmed','cancelled'].includes(status)) return res.status(400).json({ error: 'Invalid appointment status.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT id, preferred_date, status, token_no FROM appointments WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!found.rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Appointment not found.' }); }
    let tokenNo = null;
    if (status === 'confirmed' && found.rows[0].status === 'confirmed' && found.rows[0].token_no) {
      tokenNo = found.rows[0].token_no;
    } else if (status === 'confirmed' && found.rows[0].preferred_date) {
      const counter = await client.query('INSERT INTO daily_token_counters (visit_date,last_token) VALUES ($1,1) ON CONFLICT (visit_date) DO UPDATE SET last_token=daily_token_counters.last_token+1 RETURNING last_token', [found.rows[0].preferred_date]);
      tokenNo = counter.rows[0].last_token;
    }
    await client.query('UPDATE appointments SET status=$1, token_no=$2 WHERE id=$3', [status, tokenNo, req.params.id]);
    await client.query('COMMIT'); res.json({ message: 'Appointment updated.', status, token_no: tokenNo });
  } catch (err) { await client.query('ROLLBACK'); console.error(err); res.status(500).json({ error: 'Could not update appointment.' }); } finally { client.release(); }
});
app.get('/api/admin/patients', isAdmin, async (_req,res)=>{
  try { const { rows } = await pool.query('SELECT patient_id, patient_name, phone, created_at FROM patients ORDER BY created_at DESC LIMIT 300'); res.json(rows); }
  catch(err) { console.error(err); res.status(500).json({ error: 'Could not load patients.' }); }
});
app.get('/api/admin/prescriptions', isAdmin, async (_req,res)=>{
  try { const { rows } = await pool.query('SELECT * FROM prescriptions ORDER BY created_at DESC LIMIT 200'); res.json(rows); }
  catch(err) { console.error(err); res.status(500).json({ error: 'Could not load prescriptions.' }); }
});
app.post('/api/admin/prescriptions', isAdmin, async (req,res)=>{
  const { patient_id, patient_name, phone, diagnosis, medicines } = req.body || {};
  if (!patient_name?.trim() || !medicines?.trim()) return res.status(400).json({ error: 'Patient name and prescription instructions are required.' });
  try {
    if (patient_id?.trim()) { const match = await pool.query('SELECT 1 FROM patients WHERE patient_id=$1', [patient_id.trim()]); if (!match.rows.length) return res.status(400).json({ error: 'Patient ID was not found. Check the ID or leave it blank.' }); }
    const { rows } = await pool.query('INSERT INTO prescriptions (patient_id,patient_name,phone,diagnosis,medicines) VALUES ($1,$2,$3,$4,$5) RETURNING id', [String(patient_id||'').trim()||null,patient_name.trim(),String(phone||'').trim()||null,String(diagnosis||'').trim(),medicines.trim()]);
    res.status(201).json({ message: 'Prescription saved.', id: rows[0].id });
  } catch(err) { console.error(err); res.status(500).json({ error: 'Could not save prescription.' }); }
});
app.get('/api/admin/enquiries', isAdmin, async (_req, res) => {
  try { const { rows } = await pool.query('SELECT * FROM enquiries ORDER BY created_at DESC LIMIT 200'); res.json(rows); }
  catch (err) { console.error(err); res.status(500).json({ error: 'Could not load enquiries.' }); }
});
app.get('/api/admin/reviews', isAdmin, async (_req, res) => {
  try { const { rows } = await pool.query('SELECT * FROM reviews ORDER BY created_at DESC LIMIT 200'); res.json(rows); }
  catch (err) { console.error(err); res.status(500).json({ error: 'Could not load reviews.' }); }
});
app.patch('/api/admin/reviews/:id', isAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query('UPDATE reviews SET approved = $1 WHERE id = $2 RETURNING id', [Boolean(req.body.approved), req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Review not found.' });
    res.json({ message: 'Review updated.' });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Could not update review.' }); }
});
app.post('/api/admin/gallery', isAdmin, upload.single('photo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose an image first.' });
  try {
    const data = 'data:' + req.file.mimetype + ';base64,' + req.file.buffer.toString('base64');
    await pool.query('INSERT INTO gallery (filename, mime_type, image_data) VALUES ($1,$2,$3)', [req.file.originalname, req.file.mimetype, data]);
    res.status(201).json({ message: 'Photo added to the online gallery.' });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Could not save photo.' }); }
});
app.get('/api/gallery', async (_req, res) => {
  try { const { rows } = await pool.query('SELECT id, filename, image_data, created_at FROM gallery ORDER BY created_at DESC'); res.json(rows); }
  catch (err) { console.error(err); res.status(500).json({ error: 'Could not load gallery.' }); }
});
app.delete('/api/admin/gallery/:id', isAdmin, async (req, res) => {
  try { await pool.query('DELETE FROM gallery WHERE id = $1', [req.params.id]); res.json({ message: 'Photo deleted.' }); }
  catch (err) { console.error(err); res.status(500).json({ error: 'Could not delete photo.' }); }
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Image must be 5 MB or smaller.' });
  res.status(400).json({ error: err.message || 'Request could not be processed.' });
});

initDb().then(() => {
  app.listen(PORT, () => console.log('Dr. Rajeev Sharma clinic website listening on port ' + PORT));
}).catch(err => {
  console.error('Database initialization failed:', err);
  process.exit(1);
});
