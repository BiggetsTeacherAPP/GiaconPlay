// Giacon Play — servidor da plataforma (login Google + carteira unica de G3C)
const express = require('express');
const crypto = require('crypto');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;
const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PUBLIC_URL, SESSION_SECRET, DATABASE_URL } = process.env;
const pool = DATABASE_URL ? new Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false } }) : null;

// --- sessao: cookie assinado (sem dependencia extra) ---
const SECRET = SESSION_SECRET || 'troque-isto';
const sign = v => v + '.' + crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
const verify = s => { if (!s) return null; const i = s.lastIndexOf('.'); const v = s.slice(0, i); return sign(v) === s ? v : null; };
const setSession = (res, sub) => res.setHeader('Set-Cookie', `g3=${sign(String(sub))}; HttpOnly; Path=/; SameSite=Lax; Secure; Max-Age=2592000`);
const getSub = req => { const c = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('g3=')); return c ? verify(c.slice(3)) : null; };

// cria as tabelas automaticamente ao subir (idempotente)
async function initDb() {
  if (!pool) return;
  try {
    const fs = require('fs');
    await pool.query(fs.readFileSync(__dirname + '/db/schema.sql', 'utf8'));
    console.log('Banco pronto.');
  } catch (e) { console.error('Falha ao iniciar o banco:', e.message); }
}
initDb();

app.use(express.json());
app.use(express.static('public'));
// Three.js servido pelo próprio app (mesa 3D do poker), sem depender de CDN
app.use('/vendor/three', express.static(require('path').join(__dirname, 'node_modules/three/build'), { maxAge: '30d' }));
// fotos de perfil do poker online
app.get('/api/foto/:key', (req, res) => {
  const buf = require('./poker-online').getPhoto(req.params.key);
  if (!buf) return res.status(404).end();
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' }).send(buf);
});
app.get('/healthz', (req, res) => res.json({ ok: true }));

// --- Conta G3: login com Google (mesma chave usada nos outros apps do grupo) ---
app.get('/auth/google', (req, res) => {
  const p = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: `${PUBLIC_URL}/auth/google/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'online',
    prompt: 'select_account'
  });
  res.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + p.toString());
});

app.get('/auth/google/callback', async (req, res) => {
  try {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: req.query.code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: `${PUBLIC_URL}/auth/google/callback`,
        grant_type: 'authorization_code'
      })
    });
    const tok = await r.json();
    const payload = JSON.parse(Buffer.from(tok.id_token.split('.')[1], 'base64').toString());
    const { sub, email, name } = payload; // sub = id unico do Google (chave da Conta G3)
    if (pool) {
      await pool.query(
        'insert into usuarios(google_sub,email,nome) values($1,$2,$3) on conflict(google_sub) do update set email=excluded.email, nome=excluded.nome',
        [sub, email, name || '']
      );
    }
    setSession(res, sub);
    res.redirect('/');
  } catch (e) {
    console.error(e);
    res.status(500).send('Erro no login com Google');
  }
});

app.post('/logout', (req, res) => { res.setHeader('Set-Cookie', 'g3=; Path=/; Max-Age=0'); res.json({ ok: true }); });

// --- carteira unica (saldo guardado em MILESIMOS de G3C, inteiro) ---
app.get('/api/me', async (req, res) => {
  const sub = getSub(req);
  if (!sub) return res.json({ loggedIn: false });
  let email = null, nome = '', saldoMil = 0;
  if (pool) {
    const q = await pool.query('select email, nome, saldo_milesimos from usuarios where google_sub=$1', [sub]);
    if (q.rows[0]) { email = q.rows[0].email; nome = q.rows[0].nome || ''; saldoMil = Number(q.rows[0].saldo_milesimos) || 0; }
  }
  res.json({ loggedIn: true, email, nome, saldoG3C: saldoMil / 1000, saldoMilesimos: saldoMil });
});

// credita a carteira (valores em MILESIMOS de G3C) — usado pelos jogos
app.post('/api/wallet/credit', async (req, res) => {
  const sub = getSub(req);
  if (!sub) return res.status(401).json({ error: 'nao logado' });
  if (!pool) return res.status(503).json({ error: 'sem banco' });
  const mil = Math.round(Number(req.body && req.body.milesimos));
  const appName = String((req.body && req.body.app) || '').slice(0, 40);
  const tipo = String((req.body && req.body.tipo) || 'premio').slice(0, 20);
  if (!Number.isFinite(mil) || mil <= 0 || mil > 100000000) return res.status(400).json({ error: 'valor invalido' });
  try {
    const q = await pool.query('update usuarios set saldo_milesimos = saldo_milesimos + $1 where google_sub = $2 returning saldo_milesimos', [mil, sub]);
    await pool.query('insert into movimentos(google_sub, tipo, milesimos, app) values($1,$2,$3,$4)', [sub, tipo, mil, appName]);
    const saldoMil = Number(q.rows[0].saldo_milesimos);
    res.json({ ok: true, saldoMilesimos: saldoMil, saldoG3C: saldoMil / 1000 });
  } catch (e) { console.error(e); res.status(500).json({ error: 'falha' }); }
});

const server = app.listen(PORT, () => console.log('Giacon Play rodando na porta ' + PORT));

// poker online: salas por código em tempo real (WebSocket em /ws/poker)
const pokerOnline = require('./poker-online');
pokerOnline.attach(server, { getSub, pool, secret: SECRET });
