// Condomínio dos Bancários I — app de moradores e encomendas
// Node 18+; uma dependência: @libsql/client (SQLite em arquivo local OU banco libSQL/Turso remoto).
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createClient } = require('@libsql/client');

// ---------- configuração (tudo por variável de ambiente) ----------
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
// DATABASE_URL: "file:/caminho/condominio.db" (padrão: ./data/condominio.db) ou "libsql://<banco>.turso.io"
const DB_URL = process.env.DATABASE_URL || 'file:' + path.join(ROOT, 'data', 'condominio.db');
const DB_TOKEN = process.env.DATABASE_AUTH_TOKEN || undefined;
const TORRES = (process.env.TORRES || 'A,B,C,D').split(',').map((t) => t.trim().toUpperCase()).filter(Boolean);
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@bancarios.com').toLowerCase();
const ADMIN_NAME = process.env.ADMIN_NAME || 'Portaria / Administração';
const SEED_DEMO = /^(1|true|sim|yes)$/i.test(process.env.SEED_DEMO || '');

if (DB_URL.startsWith('file:')) fs.mkdirSync(path.dirname(DB_URL.slice(5)), { recursive: true });
const client = createClient({ url: DB_URL, authToken: DB_TOKEN });

// pequena camada assíncrona: linhas como objetos simples
const toObjs = (rs) => rs.rows.map((r) => Object.fromEntries(rs.columns.map((c, i) => [c, r[i]])));
const db = {
  all: async (sql, ...args) => toObjs(await client.execute({ sql, args })),
  get: async (sql, ...args) => toObjs(await client.execute({ sql, args }))[0],
  run: async (sql, ...args) => { const r = await client.execute({ sql, args }); return { changes: r.rowsAffected, lastInsertRowid: Number(r.lastInsertRowid ?? 0) }; },
};
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('morador','admin')),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT,
  torre TEXT,
  apto TEXT,
  pass_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS household (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  vinculo TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS packages (
  id INTEGER PRIMARY KEY,
  torre TEXT NOT NULL,
  apto TEXT NOT NULL,
  recipient_label TEXT NOT NULL,
  matched_name TEXT,
  description TEXT,
  photo TEXT,
  code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando','retirada')),
  registered_by INTEGER REFERENCES users(id),
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  picked_up_at TEXT,
  picked_up_by TEXT,
  confirmed_by INTEGER REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_pkg_code ON packages(code);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  package_id INTEGER REFERENCES packages(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

// ---------- utilidades ----------
function hashPass(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 32);
  return salt.toString('hex') + ':' + h.toString('hex');
}
function checkPass(pw, stored) {
  const [s, h] = String(stored).split(':');
  if (!s || !h) return false;
  const calc = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 32);
  return crypto.timingSafeEqual(calc, Buffer.from(h, 'hex'));
}
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
const tokens = (s) => norm(s).split(' ').filter((t) => t && !STOP.has(t));
const CODE_ALPHABET = 'ABCDEFGHJKLMNPRSTUVWXYZ23456789'; // sem 0/O/Q/1/I
async function newCode() {
  for (;;) {
    let c = '';
    const b = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) c += CODE_ALPHABET[b[i] % CODE_ALPHABET.length];
    if (!await db.get('SELECT 1 FROM packages WHERE code=?', c)) return c;
  }
}
const clean = (v, max = 120) => String(v ?? '').trim().slice(0, max);
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const publicUser = (u) => u && ({ id: u.id, role: u.role, name: u.name, email: u.email, phone: u.phone, torre: u.torre, apto: u.apto });

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

// ---------- busca do destinatário pela etiqueta ----------
// Pontua cada pessoa (titular ou morador cadastrado) pela coincidência de nomes.
async function matchRecipient(label) {
  const lt = tokens(label);
  if (!lt.length) return [];
  const people = [];
  for (const u of await db.all("SELECT id,name,torre,apto FROM users WHERE role='morador'"))
    people.push({ name: u.name, torre: u.torre, apto: u.apto, tipo: 'Titular' });
  for (const h of await db.all("SELECT h.name,h.vinculo,u.torre,u.apto FROM household h JOIN users u ON u.id=h.user_id"))
    people.push({ name: h.name, torre: h.torre, apto: h.apto, tipo: h.vinculo });
  const scored = [];
  for (const p of people) {
    const pt = tokens(p.name);
    let hit = 0;
    for (const t of lt) {
      if (pt.includes(t)) hit += 1;
      else if (t.length >= 3 && pt.some((x) => x.startsWith(t) || t.startsWith(x))) hit += 0.6;
      else if (t.length === 1 && pt.slice(1).some((x) => x[0] === t)) hit += 0.4; // inicial: "JOAO P SOUZA"
    }
    if (!hit) continue;
    // primeiro nome igual vale mais; cobertura dos dois lados
    let score = hit / lt.length * 0.6 + hit / pt.length * 0.3;
    if (pt[0] === lt[0]) score += 0.1;
    scored.push({ ...p, score: Math.round(score * 100) / 100 });
  }
  scored.sort((a, b) => b.score - a.score);
  // um candidato por apartamento+nome
  const seen = new Set();
  return scored.filter((s) => { const k = s.torre + s.apto + norm(s.name); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);
}

// ---------- HTTP ----------
function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Arquivo grande demais.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'JSON inválido.')); }
    });
    req.on('error', reject);
  });
}
async function auth(req, url) {
  const h = req.headers.authorization || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7) : url.searchParams.get('t');
  if (!tok) return null;
  return await db.get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?', tok) || null;
}
function need(user, role) {
  if (!user) throw new HttpError(401, 'Faça login para continuar.');
  if (role && user.role !== role) throw new HttpError(403, 'Acesso não permitido para este perfil.');
}
async function newSession(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  await db.run('INSERT INTO sessions(token,user_id) VALUES(?,?)', token, userId);
  return token;
}
// as fotos ficam dentro do banco: nada depende do disco do servidor
async function savePhoto(dataUrl) {
  if (!dataUrl) return null;
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(dataUrl);
  if (!m) throw new HttpError(400, 'Foto em formato não suportado.');
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const name = crypto.randomBytes(12).toString('hex') + '.' + ext;
  await db.run('INSERT INTO photos(id,mime,data) VALUES(?,?,?)', name, 'image/' + m[1], Buffer.from(m[2], 'base64'));
  return name;
}
function pkgOut(p) {
  return { ...p, photo_url: p.photo ? '/api/photos/' + p.photo : null };
}
async function apartmentResidents(torre, apto) {
  return await db.all("SELECT * FROM users WHERE role='morador' AND torre=? AND apto=?", torre, apto);
}

const routes = [];
const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

// --- autenticação ---
route('GET', '/healthz', async () => ({ ok: true }));
route('GET', '/api/config', () => ({ torres: TORRES, demo: SEED_DEMO }));

route('POST', '/api/register', async ({ body }) => {
  const name = clean(body.name), email = clean(body.email, 160).toLowerCase(), phone = clean(body.phone, 30);
  const torre = clean(body.torre, 5).toUpperCase(), apto = clean(body.apto, 10), password = String(body.password || '');
  if (name.length < 3) throw new HttpError(400, 'Informe o nome completo.');
  if (!validEmail(email)) throw new HttpError(400, 'E-mail inválido.');
  if (!TORRES.includes(torre)) throw new HttpError(400, 'Escolha a torre.');
  if (!/^\d{1,4}[A-Za-z]?$/.test(apto)) throw new HttpError(400, 'Informe o número do apartamento (ex.: 101).');
  if (phone.replace(/\D/g, '').length < 10) throw new HttpError(400, 'Informe o telefone com DDD.');
  if (password.length < 6) throw new HttpError(400, 'A senha precisa ter pelo menos 6 caracteres.');
  if (await db.get('SELECT 1 FROM users WHERE email=?', email)) throw new HttpError(409, 'Já existe um cadastro com este e-mail.');
  const r = await db.run("INSERT INTO users(role,name,email,phone,torre,apto,pass_hash) VALUES('morador',?,?,?,?,?,?)",
    name, email, phone, torre, apto, hashPass(password));
  const u = await db.get('SELECT * FROM users WHERE id=?', r.lastInsertRowid);
  return { token: await newSession(u.id), user: publicUser(u) };
});

route('POST', '/api/login', async ({ body }) => {
  const u = await db.get('SELECT * FROM users WHERE email=?', clean(body.email, 160).toLowerCase());
  if (!u || !checkPass(String(body.password || ''), u.pass_hash)) throw new HttpError(401, 'E-mail ou senha incorretos.');
  return { token: await newSession(u.id), user: publicUser(u) };
});

route('POST', '/api/logout', async ({ req }) => {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) await db.run('DELETE FROM sessions WHERE token=?', h.slice(7));
  return { ok: true };
});

route('GET', '/api/me', async ({ user }) => { need(user); return { user: publicUser(user) }; });

route('PUT', '/api/me', async ({ user, body }) => {
  need(user);
  const name = clean(body.name) || user.name, phone = clean(body.phone, 30) || user.phone;
  const email = clean(body.email, 160).toLowerCase() || user.email;
  if (!validEmail(email)) throw new HttpError(400, 'E-mail inválido.');
  const other = await db.get('SELECT id FROM users WHERE email=? AND id<>?', email, user.id);
  if (other) throw new HttpError(409, 'Este e-mail já está em uso.');
  await db.run('UPDATE users SET name=?,phone=?,email=? WHERE id=?', name, phone, email, user.id);
  if (body.new_password) {
    if (!checkPass(String(body.current_password || ''), user.pass_hash)) throw new HttpError(400, 'Senha atual incorreta.');
    if (String(body.new_password).length < 6) throw new HttpError(400, 'A nova senha precisa ter pelo menos 6 caracteres.');
    await db.run('UPDATE users SET pass_hash=? WHERE id=?', hashPass(String(body.new_password)), user.id);
  }
  return { user: publicUser(await db.get('SELECT * FROM users WHERE id=?', user.id)) };
});

// --- pessoas do apartamento (morador) ---
route('GET', '/api/household', async ({ user }) => {
  need(user, 'morador');
  return { people: await db.all('SELECT id,name,vinculo FROM household WHERE user_id=? ORDER BY id', user.id) };
});
route('POST', '/api/household', async ({ user, body }) => {
  need(user, 'morador');
  const name = clean(body.name), vinculo = clean(body.vinculo, 40);
  if (name.length < 2) throw new HttpError(400, 'Informe o nome.');
  if (!vinculo) throw new HttpError(400, 'Informe o vínculo.');
  const r = await db.run('INSERT INTO household(user_id,name,vinculo) VALUES(?,?,?)', user.id, name, vinculo);
  return { id: Number(r.lastInsertRowid) };
});
route('PUT', '/api/household/:id', async ({ user, body, params }) => {
  need(user, 'morador');
  const name = clean(body.name), vinculo = clean(body.vinculo, 40);
  if (name.length < 2 || !vinculo) throw new HttpError(400, 'Informe nome e vínculo.');
  const r = await db.run('UPDATE household SET name=?,vinculo=? WHERE id=? AND user_id=?', name, vinculo, params.id, user.id);
  if (!r.changes) throw new HttpError(404, 'Pessoa não encontrada.');
  return { ok: true };
});
route('DELETE', '/api/household/:id', async ({ user, params }) => {
  need(user, 'morador');
  const r = await db.run('DELETE FROM household WHERE id=? AND user_id=?', params.id, user.id);
  if (!r.changes) throw new HttpError(404, 'Pessoa não encontrada.');
  return { ok: true };
});

// --- encomendas (morador) ---
route('GET', '/api/my/packages', async ({ user }) => {
  need(user, 'morador');
  const rows = await db.all("SELECT * FROM packages WHERE torre=? AND apto=? ORDER BY status='retirada', received_at DESC", user.torre, user.apto);
  return { packages: rows.map(pkgOut) };
});

// --- notificações (morador) ---
route('GET', '/api/notifications', async ({ user }) => {
  need(user);
  const items = (await db.all(`SELECT n.*, p.code, p.photo, p.status FROM notifications n LEFT JOIN packages p ON p.id=n.package_id
    WHERE n.user_id=? ORDER BY n.id DESC LIMIT 50`, user.id))
    .map((n) => ({ ...n, photo_url: n.photo ? '/api/photos/' + n.photo : null }));
  const unread = Number((await db.get('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND read=0', user.id)).c);
  return { items, unread };
});
route('POST', '/api/notifications/read', async ({ user }) => {
  need(user);
  await db.run('UPDATE notifications SET read=1 WHERE user_id=?', user.id);
  return { ok: true };
});

// --- administração ---
route('GET', '/api/admin/summary', async ({ user }) => {
  need(user, 'admin');
  const q = async (sql) => Number((await db.get(sql)).c);
  return {
    aguardando: await q("SELECT COUNT(*) c FROM packages WHERE status='aguardando'"),
    retiradas_hoje: await q("SELECT COUNT(*) c FROM packages WHERE status='retirada' AND date(picked_up_at)=date('now')"),
    apartamentos: await q("SELECT COUNT(DISTINCT torre||'-'||apto) c FROM users WHERE role='morador'"),
    moradores: await q("SELECT COUNT(*) c FROM users WHERE role='morador'") + await q('SELECT COUNT(*) c FROM household'),
  };
});

route('GET', '/api/admin/match', async ({ user, url }) => {
  need(user, 'admin');
  return { candidates: await matchRecipient(url.searchParams.get('q') || '') };
});

route('GET', '/api/admin/apartments', async ({ user }) => {
  need(user, 'admin');
  const rows = await db.all(`SELECT u.torre, u.apto, COUNT(DISTINCT u.id) titulares,
      (SELECT COUNT(*) FROM household h JOIN users x ON x.id=h.user_id WHERE x.torre=u.torre AND x.apto=u.apto) dependentes,
      (SELECT COUNT(*) FROM packages p WHERE p.torre=u.torre AND p.apto=u.apto AND p.status='aguardando') pendentes,
      GROUP_CONCAT(u.name, ', ') nomes
    FROM users u WHERE u.role='morador' GROUP BY u.torre, u.apto ORDER BY u.torre, CAST(u.apto AS INTEGER)`);
  return { apartments: rows };
});

route('GET', '/api/admin/apartments/:torre/:apto', async ({ user, params }) => {
  need(user, 'admin');
  const torre = decodeURIComponent(params.torre), apto = decodeURIComponent(params.apto);
  const titulares = [];
  for (const u of await apartmentResidents(torre, apto)) titulares.push({
    ...publicUser(u), created_at: u.created_at,
    pessoas: await db.all('SELECT id,name,vinculo FROM household WHERE user_id=? ORDER BY id', u.id),
  });
  if (!titulares.length) throw new HttpError(404, 'Apartamento sem cadastro.');
  const packages = (await db.all('SELECT * FROM packages WHERE torre=? AND apto=? ORDER BY received_at DESC LIMIT 30', torre, apto)).map(pkgOut);
  return { torre, apto, titulares, packages };
});

route('GET', '/api/admin/packages', async ({ user, url }) => {
  need(user, 'admin');
  const status = url.searchParams.get('status');
  const q = norm(url.searchParams.get('q') || '');
  let rows = status
    ? await db.all('SELECT * FROM packages WHERE status=? ORDER BY received_at DESC LIMIT 200', status)
    : await db.all('SELECT * FROM packages ORDER BY received_at DESC LIMIT 200');
  if (q) rows = rows.filter((p) => norm(`${p.recipient_label} ${p.matched_name} ${p.torre} ${p.apto} ${p.code}`).includes(q));
  return { packages: rows.map(pkgOut) };
});

route('POST', '/api/admin/packages', async ({ user, body }) => {
  need(user, 'admin');
  const label = clean(body.recipient_label);
  const torre = clean(body.torre, 5).toUpperCase(), apto = clean(body.apto, 10);
  if (label.length < 2) throw new HttpError(400, 'Informe o nome do destinatário como está na etiqueta.');
  if (!body.photo) throw new HttpError(400, 'Tire ou anexe a foto da encomenda.');
  const residents = await apartmentResidents(torre, apto);
  if (!residents.length) throw new HttpError(400, 'Escolha um apartamento com morador cadastrado.');
  const photo = await savePhoto(body.photo);
  const code = await newCode();
  const r = await db.run(`INSERT INTO packages(torre,apto,recipient_label,matched_name,description,photo,code,registered_by)
    VALUES(?,?,?,?,?,?,?,?)`, torre, apto, label, clean(body.matched_name) || null, clean(body.description, 200) || null, photo, code, user.id);
  const pid = Number(r.lastInsertRowid);
  const ins = (...a) => db.run('INSERT INTO notifications(user_id,package_id,title,body) VALUES(?,?,?,?)', ...a);
  for (const m of residents) {
    await ins(m.id, pid, 'Chegou uma encomenda',
      `Encomenda para ${label} está na administração. Apresente o código ${code} para retirar.`);
  }
  return { package: pkgOut(await db.get('SELECT * FROM packages WHERE id=?', pid)), notified: residents.map((m) => m.name) };
});

route('GET', '/api/admin/packages/code/:code', async ({ user, params }) => {
  need(user, 'admin');
  const p = await db.get('SELECT * FROM packages WHERE code=?', String(params.code).toUpperCase().replace(/[^A-Z0-9]/g, ''));
  if (!p) throw new HttpError(404, 'Nenhuma encomenda com este código.');
  return { package: pkgOut(p) };
});

route('POST', '/api/admin/packages/:id/pickup', async ({ user, params, body }) => {
  need(user, 'admin');
  const p = await db.get('SELECT * FROM packages WHERE id=?', params.id);
  if (!p) throw new HttpError(404, 'Encomenda não encontrada.');
  if (p.status === 'retirada') throw new HttpError(409, 'Esta encomenda já foi retirada.');
  const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code !== p.code) throw new HttpError(400, 'O código não confere com esta encomenda.');
  const by = clean(body.picked_up_by) || null;
  await db.run("UPDATE packages SET status='retirada', picked_up_at=datetime('now'), picked_up_by=?, confirmed_by=? WHERE id=?", by, user.id, p.id);
  for (const m of await apartmentResidents(p.torre, p.apto))
    await db.run('INSERT INTO notifications(user_id,package_id,title,body) VALUES(?,?,?,?)', m.id, p.id, 'Encomenda retirada', `A encomenda para ${p.recipient_label} (código ${p.code}) foi retirada${by ? ' por ' + by : ''}.`);
  return { package: pkgOut(await db.get('SELECT * FROM packages WHERE id=?', p.id)) };
});

// --- fotos (só usuários logados; morador só vê do próprio apto) ---
route('GET', '/api/photos/:name', async ({ user, params, res }) => {
  need(user);
  const name = path.basename(params.name);
  const p = await db.get('SELECT torre,apto FROM packages WHERE photo=?', name);
  if (!p) throw new HttpError(404, 'Foto não encontrada.');
  if (user.role === 'morador' && (p.torre !== user.torre || p.apto !== user.apto)) throw new HttpError(403, 'Acesso não permitido.');
  const ph = await db.get('SELECT mime,data FROM photos WHERE id=?', name);
  if (!ph) throw new HttpError(404, 'Foto não encontrada.');
  res.writeHead(200, { 'Content-Type': ph.mime, 'Cache-Control': 'private, max-age=86400' });
  res.end(Buffer.from(ph.data));
  return undefined; // resposta já enviada
});

// ---------- arquivos estáticos ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, 'public', path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    const idx = path.join(ROOT, 'public', 'index.html');
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
    return fs.createReadStream(idx).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/api/') && url.pathname !== '/healthz') return serveStatic(req, res, url);
  try {
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      const body = ['POST', 'PUT'].includes(req.method) ? await readBody(req) : {};
      const out = await r.fn({ req, res, url, body, params: m.groups || {}, user: await auth(req, url) });
      if (out !== undefined) send(res, 200, out);
      return;
    }
    send(res, 404, { error: 'Rota não encontrada.' });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: e instanceof HttpError ? e.message : 'Erro interno. Tente de novo.' });
  }
});

// ---------- primeiro boot: estrutura, administrador e (opcional) dados de exemplo ----------
async function boot() {
  if (DB_URL.startsWith('file:')) await client.execute('PRAGMA journal_mode = WAL');
  await client.executeMultiple(SCHEMA);
  await client.execute('PRAGMA foreign_keys = ON');
  if (!(await db.get("SELECT 1 FROM users WHERE role='admin'"))) {
    let pw = process.env.ADMIN_PASSWORD;
    if (!pw) {
      pw = crypto.randomBytes(6).toString('base64url');
      console.log('================================================================');
      console.log(`Conta de administração criada: ${ADMIN_EMAIL}  senha: ${pw}`);
      console.log('Guarde esta senha. Para escolher outra, defina ADMIN_PASSWORD antes do primeiro boot.');
      console.log('================================================================');
    } else console.log(`Conta de administração criada: ${ADMIN_EMAIL} (senha de ADMIN_PASSWORD)`);
    await db.run("INSERT INTO users(role,name,email,phone,torre,apto,pass_hash) VALUES('admin',?,?,NULL,NULL,NULL,?)", ADMIN_NAME, ADMIN_EMAIL, hashPass(pw));
  }
  if (SEED_DEMO && !(await db.get("SELECT 1 FROM users WHERE role='morador'"))) {
    const demo = [
      ['Maria Aparecida Souza', 'maria@exemplo.com', '(11) 98888-1001', 'A', '101', [['João Pedro Souza', 'Cônjuge'], ['Lucas Souza', 'Filho(a)']]],
      ['Carlos Eduardo Lima', 'carlos@exemplo.com', '(11) 98888-2002', 'A', '204', [['Fernanda Lima', 'Cônjuge']]],
      ['Ana Beatriz Rocha', 'ana@exemplo.com', '(11) 98888-3003', 'B', '302', [['Helena Rocha', 'Mãe']]],
      ['Roberto Nunes', 'roberto@exemplo.com', '(11) 98888-4004', 'C', '1101', []],
    ];
    for (const [name, email, phone, torre, apto, pessoas] of demo) {
      const r = await db.run("INSERT INTO users(role,name,email,phone,torre,apto,pass_hash) VALUES('morador',?,?,?,?,?,?)", name, email, phone, torre, apto, hashPass('morador123'));
      for (const [n, v] of pessoas) await db.run('INSERT INTO household(user_id,name,vinculo) VALUES(?,?,?)', r.lastInsertRowid, n, v);
    }
    console.log('Moradores de exemplo criados (senha morador123).');
  }
}

boot().then(() => {
  server.listen(PORT, '0.0.0.0', () => console.log(`Condomínio app ouvindo na porta ${PORT} (banco: ${DB_URL.split('?')[0].replace(/\/\/.*@/, '//')})`));
}).catch((e) => { console.error('Falha ao iniciar:', e); process.exit(1); });
