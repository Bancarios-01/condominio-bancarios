'use strict';
// ---------- estado e utilidades ----------
const S = { token: localStorage.getItem('tk') || '', user: null, view: null, torres: ['A', 'B', 'C', 'D'], unread: 0, poll: null };
const $ = (sel, el = document) => el.querySelector(sel);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const photo = (u) => (u ? u + '?t=' + encodeURIComponent(S.token) : '');
function when(utc) {
  if (!utc) return '';
  const d = new Date(utc.replace(' ', 'T') + 'Z');
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}
async function api(method, url, body) {
  const r = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && S.user) { logout(true); }
  if (!r.ok) throw new Error(data.error || 'Algo deu errado. Tente de novo.');
  return data;
}
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2800);
}
function showErr(form, msg) {
  let e = $('.err', form);
  if (!e) { e = document.createElement('p'); e.className = 'err'; e.setAttribute('role', 'alert'); form.prepend(e); }
  e.textContent = msg;
}
function formData(form) { return Object.fromEntries(new FormData(form).entries()); }
async function submitting(form, fn) {
  const b = $('button[type=submit]', form); if (b) b.disabled = true;
  try { await fn(); } catch (e) { showErr(form, e.message); } finally { if (b) b.disabled = false; }
}
const dlg = $('#dlg');
function openDialog(html, onMount) {
  $('#dlg-body').innerHTML = html; dlg.showModal(); if (onMount) onMount($('#dlg-body'));
}
dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); });

const ICON = {
  box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M9 21v-7h6v7"/></svg>',
  cam: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="4"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  bldg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="1"/><path d="M9 22v-4h6v4M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01"/></svg>',
};

const TABS = {
  morador: [['encomendas', 'Encomendas', ICON.box], ['avisos', 'Avisos', ICON.bell], ['apto', 'Meu apto', ICON.home]],
  admin: [['painel', 'Painel', ICON.list], ['registrar', 'Registrar', ICON.cam], ['retirada', 'Retirada', ICON.check], ['aptos', 'Apartamentos', ICON.bldg]],
};

// ---------- shell ----------
function renderShell() {
  const u = S.user;
  $('#top').hidden = !u; $('#tabs').hidden = !u;
  if (!u) return;
  $('#who').textContent = u.role === 'admin' ? 'Administração' : `${u.name.split(' ')[0]} · Torre ${u.torre}, apto ${u.apto}`;
  $('#tabs').innerHTML = '<div class="tabs-in">' + TABS[u.role].map(([id, label, ic]) =>
    `<button type="button" data-tab="${id}" ${S.view === id ? 'aria-current="page"' : ''}>${ic}<span>${label}</span>${id === 'avisos' && S.unread ? `<span class="badge" aria-label="${S.unread} não lidos">${S.unread}</span>` : ''}</button>`).join('') + '</div>';
}
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) go(b.dataset.tab); });
$('#logout').addEventListener('click', () => logout());

function go(view) {
  S.view = view; location.hash = view; renderShell(); window.scrollTo(0, 0);
  const fn = VIEWS[view]; if (fn) fn().catch((e) => { app.innerHTML = `<p class="err">${esc(e.message)}</p>`; });
}
async function logout(expired) {
  try { if (!expired) await api('POST', '/api/logout'); } catch {}
  S.token = ''; S.user = null; localStorage.removeItem('tk'); clearInterval(S.poll);
  renderShell(); viewLogin(expired ? 'Sua sessão expirou. Entre de novo.' : '');
}
async function afterLogin(data) {
  S.token = data.token; S.user = data.user; localStorage.setItem('tk', S.token);
  await refreshUnread();
  clearInterval(S.poll); S.poll = setInterval(refreshUnread, 20000);
  const h = location.hash.slice(1);
  go(TABS[S.user.role].some(([id]) => id === h) ? h : TABS[S.user.role][0][0]);
}
async function refreshUnread() {
  if (!S.user || S.user.role !== 'morador') return;
  try {
    const before = S.unread;
    const n = await api('GET', '/api/notifications'); S.unread = n.unread;
    if (S.unread !== before) { renderShell(); if (S.unread > before && before !== 0) toast('Você tem um novo aviso.'); if (S.view === 'encomendas' && S.unread > before) VIEWS.encomendas(); }
  } catch {}
}

// ---------- login / cadastro ----------
function viewLogin(msg = '', mode = 'login') {
  const torres = S.torres.map((t) => `<option value="${t}">Torre ${t}</option>`).join('');
  app.innerHTML = `
  <section class="hero">
    <img class="hero-logo" src="/logo.png" alt="Condomínio Conjunto Residencial dos Bancários I">
    <h1>Moradores e encomendas, num só lugar.</h1>
    <p class="muted">Cadastre quem mora com você e receba aviso quando chegar uma encomenda na portaria.</p>
  </section>
  <div class="switch" role="group" aria-label="Escolha">
    <button type="button" data-mode="login" aria-pressed="${mode === 'login'}">Entrar</button>
    <button type="button" data-mode="cad" aria-pressed="${mode === 'cad'}">Sou morador, quero me cadastrar</button>
  </div>
  <div class="block">
  ${mode === 'login' ? `
    <form id="f-login" novalidate>
      ${msg ? `<p class="err" role="alert">${esc(msg)}</p>` : ''}
      <label>E-mail<input name="email" type="email" autocomplete="email" required></label>
      <label>Senha<input name="password" type="password" autocomplete="current-password" required></label>
      <button type="submit">Entrar</button>
    </form>
    ${S.demo ? `<div class="demo small muted">
      <p><b>Conta de exemplo</b> (dados fictícios):</p>
      <p>Morador: <code>maria@exemplo.com</code> / <code>morador123</code></p>
    </div>` : ''}` : `
    <form id="f-cad" novalidate>
      <h2>Cadastro do morador</h2>
      <label>Nome completo<input name="name" autocomplete="name" required></label>
      <div class="row r3">
        <label>Torre<select name="torre" required><option value="">Escolha</option>${torres}</select></label>
        <label>Apartamento<input name="apto" inputmode="numeric" placeholder="ex.: 101" required></label>
      </div>
      <label>Telefone (com DDD)<input name="phone" type="tel" autocomplete="tel" placeholder="(11) 90000-0000" required></label>
      <label>E-mail<input name="email" type="email" autocomplete="email" required></label>
      <label>Senha (mínimo 6 caracteres)<input name="password" type="password" autocomplete="new-password" minlength="6" required></label>
      <button type="submit">Criar meu cadastro</button>
      <p class="small muted">Depois de entrar, você inclui as pessoas que moram com você em "Meu apto".</p>
    </form>`}
  </div>`;
  app.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => viewLogin('', b.dataset.mode)));
  const fl = $('#f-login');
  if (fl) fl.addEventListener('submit', (e) => { e.preventDefault(); submitting(fl, async () => afterLogin(await api('POST', '/api/login', formData(fl)))); });
  const fc = $('#f-cad');
  if (fc) fc.addEventListener('submit', (e) => { e.preventDefault(); submitting(fc, async () => { const d = await api('POST', '/api/register', formData(fc)); toast('Cadastro criado. Bem-vindo!'); location.hash = 'apto'; await afterLogin(d); }); });
}

// ---------- componentes ----------
function stub(p, big) {
  const used = p.status === 'retirada';
  return `<div class="stub ${big ? 'big' : ''} ${used ? 'used' : ''}"><small>${used ? 'Código já usado' : 'Código de retirada'}</small><span class="code">${esc(p.code)}</span></div>`;
}
function pkgRow(p, opts = {}) {
  const st = p.status === 'retirada' ? `<span class="tag done">Retirada ${when(p.picked_up_at)}</span>` : '<span class="tag wait">Aguardando retirada</span>';
  return `<div class="pkg">
    <button type="button" class="thumb" data-photo="${esc(p.photo_url)}" aria-label="Ver foto da encomenda"><img class="thumb" src="${esc(photo(p.photo_url))}" alt="Foto da encomenda para ${esc(p.recipient_label)}" loading="lazy"></button>
    <div>
      <div class="name">${esc(p.recipient_label)}</div>
      <div class="meta">${opts.apto ? `Torre ${esc(p.torre)}, apto ${esc(p.apto)} · ` : ''}chegou ${when(p.received_at)}${p.description ? ' · ' + esc(p.description) : ''}</div>
      <div style="margin-top:.3rem">${st}</div>
      ${opts.code ? stub(p) : ''}
      ${opts.pickup && p.status !== 'retirada' ? `<div style="margin-top:.5rem"><button type="button" class="small" data-pickup="${p.code}">Confirmar retirada</button></div>` : ''}
      ${p.picked_up_by ? `<div class="meta">Retirada por ${esc(p.picked_up_by)}</div>` : ''}
    </div>
  </div>`;
}
app.addEventListener('click', (e) => {
  const ph = e.target.closest('[data-photo]');
  if (ph && ph.dataset.photo) openDialog(`<img class="full" src="${esc(photo(ph.dataset.photo))}" alt="Foto da encomenda"><div class="dlg-actions"><button type="button" class="ghost" data-close>Fechar</button></div>`);
  const pk = e.target.closest('[data-pickup]');
  if (pk) { go('retirada'); setTimeout(() => { const i = $('#code'); if (i) { i.value = pk.dataset.pickup; $('#f-code').requestSubmit(); } }, 50); }
});

// ---------- morador ----------
const VIEWS = {};
VIEWS.encomendas = async () => {
  const { packages } = await api('GET', '/api/my/packages');
  const wait = packages.filter((p) => p.status === 'aguardando'), done = packages.filter((p) => p.status !== 'aguardando');
  app.innerHTML = `
    <h1>Encomendas</h1>
    <p class="muted">Para retirar, mostre o código na administração.</p>
    <div class="block">
      ${wait.length ? wait.map((p) => pkgRow(p, { code: true })).join('') : '<p class="empty">Nenhuma encomenda esperando por você agora.<br>Quando chegar uma, você recebe um aviso aqui.</p>'}
    </div>
    ${done.length ? `<div class="section-head"><h2>Já retiradas</h2></div><div class="block">${done.map((p) => pkgRow(p, { code: true })).join('')}</div>` : ''}`;
};
VIEWS.avisos = async () => {
  const { items } = await api('GET', '/api/notifications');
  app.innerHTML = `<h1>Avisos</h1><div class="block">${items.length ? items.map((n) => `
    <div class="notif ${n.read ? '' : 'unread'} ${n.photo_url ? '' : 'nophoto'}">
      ${n.photo_url ? `<button type="button" class="thumb" data-photo="${esc(n.photo_url)}" aria-label="Ver foto"><img class="thumb" src="${esc(photo(n.photo_url))}" alt="Foto da encomenda" loading="lazy"></button>` : ''}
      <div><div class="name">${esc(n.title)}</div><p class="small" style="margin:.1rem 0">${esc(n.body)}</p><div class="small muted">${when(n.created_at)}</div>
      ${n.code && n.status === 'aguardando' && n.title.startsWith('Chegou') ? stub(n) : ''}</div>
    </div>`).join('') : '<p class="empty">Sem avisos por enquanto.</p>'}</div>`;
  if (S.unread) { await api('POST', '/api/notifications/read'); S.unread = 0; renderShell(); }
};
VIEWS.apto = async () => {
  const [{ people }, { user }] = await Promise.all([api('GET', '/api/household'), api('GET', '/api/me')]);
  S.user = user;
  app.innerHTML = `
    <h1>Torre ${esc(user.torre)}, apto ${esc(user.apto)}</h1>
    <div class="section-head"><h2>Quem mora aqui</h2><button type="button" class="small" id="add">Incluir pessoa</button></div>
    <div class="block">
      <ul class="list">
        <li><div class="grow"><div class="name">${esc(user.name)}</div><div class="small muted">Titular do cadastro</div></div></li>
        ${people.map((p) => `<li><div class="grow"><div class="name">${esc(p.name)}</div><div class="small muted">${esc(p.vinculo)}</div></div>
          <button type="button" class="ghost small" data-edit="${p.id}">Editar</button></li>`).join('')}
      </ul>
      ${people.length ? '' : '<p class="small muted" style="margin-top:.5rem">Inclua quem mora com você: assim a portaria encontra o apartamento certo quando chegar encomenda no nome dessa pessoa.</p>'}
    </div>
    <div class="section-head"><h2>Meus dados</h2></div>
    <div class="block">
      <form id="f-me" novalidate>
        <label>Nome completo<input name="name" value="${esc(user.name)}" required></label>
        <label>Telefone<input name="phone" type="tel" value="${esc(user.phone)}"></label>
        <label>E-mail<input name="email" type="email" value="${esc(user.email)}"></label>
        <details><summary class="small" style="min-height:44px;display:flex;align-items:center;cursor:pointer">Trocar senha</summary>
          <div style="display:grid;gap:.8rem;margin-top:.4rem">
            <label>Senha atual<input name="current_password" type="password" autocomplete="current-password"></label>
            <label>Nova senha<input name="new_password" type="password" autocomplete="new-password"></label>
          </div></details>
        <button type="submit" class="ghost">Salvar meus dados</button>
        <p class="small muted">Torre e apartamento só a administração altera.</p>
      </form>
    </div>`;
  const VINC = ['Cônjuge', 'Filho(a)', 'Pai', 'Mãe', 'Irmão(ã)', 'Avô/Avó', 'Neto(a)', 'Outro parente', 'Inquilino(a)', 'Funcionário(a) doméstico(a)', 'Outro'];
  const personForm = (p = {}) => openDialog(`
    <form id="f-p" novalidate>
      <h2>${p.id ? 'Editar pessoa' : 'Incluir pessoa'}</h2>
      <label>Nome completo<input name="name" value="${esc(p.name || '')}" required></label>
      <label>Vínculo com você<select name="vinculo" required><option value="">Escolha</option>${VINC.map((v) => `<option ${v === p.vinculo ? 'selected' : ''}>${v}</option>`).join('')}
        ${p.vinculo && !VINC.includes(p.vinculo) ? `<option selected>${esc(p.vinculo)}</option>` : ''}</select></label>
      <div class="dlg-actions">
        ${p.id ? '<button type="button" class="danger" id="del" style="margin-right:auto">Remover</button>' : ''}
        <button type="button" class="ghost" data-close>Cancelar</button>
        <button type="submit">${p.id ? 'Salvar' : 'Incluir'}</button>
      </div>
    </form>`, (el) => {
    const f = $('#f-p', el); $('input', f).focus();
    f.addEventListener('submit', (e) => { e.preventDefault(); submitting(f, async () => {
      await api(p.id ? 'PUT' : 'POST', '/api/household' + (p.id ? '/' + p.id : ''), formData(f));
      dlg.close(); toast(p.id ? 'Dados atualizados.' : 'Pessoa incluída.'); VIEWS.apto();
    }); });
    const d = $('#del', el);
    if (d) d.addEventListener('click', async () => {
      if (!confirm(`Remover ${p.name} do apartamento?`)) return;
      try { await api('DELETE', '/api/household/' + p.id); dlg.close(); toast('Pessoa removida.'); VIEWS.apto(); } catch (er) { showErr(f, er.message); }
    });
  });
  $('#add').addEventListener('click', () => personForm());
  app.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => personForm(people.find((x) => String(x.id) === b.dataset.edit))));
  const fm = $('#f-me');
  fm.addEventListener('submit', (e) => { e.preventDefault(); submitting(fm, async () => { const d = await api('PUT', '/api/me', formData(fm)); S.user = d.user; renderShell(); toast('Dados salvos.'); VIEWS.apto(); }); });
};

// ---------- administração ----------
VIEWS.painel = async () => {
  const [s, { packages }] = await Promise.all([api('GET', '/api/admin/summary'), api('GET', '/api/admin/packages?status=aguardando')]);
  app.innerHTML = `
    <h1>Painel da portaria</h1>
    <div class="stats">
      <div class="stat"><b>${s.aguardando}</b><span>aguardando retirada</span></div>
      <div class="stat"><b>${s.retiradas_hoje}</b><span>retiradas hoje</span></div>
      <div class="stat"><b>${s.apartamentos}</b><span>apartamentos cadastrados</span></div>
      <div class="stat"><b>${s.moradores}</b><span>pessoas cadastradas</span></div>
    </div>
    <button type="button" id="go-reg" style="width:100%;margin-bottom:1rem">${ICON.cam} Registrar encomenda</button>
    <div class="section-head"><h2>Na administração</h2><button type="button" class="link small" id="all">Ver histórico</button></div>
    <div class="block">${packages.length ? packages.map((p) => pkgRow(p, { apto: true, pickup: true })).join('') : '<p class="empty">Nenhuma encomenda aguardando retirada.</p>'}</div>`;
  $('#go-reg').addEventListener('click', () => go('registrar'));
  $('#all').addEventListener('click', () => go('historico'));
};

VIEWS.historico = async (status = '', q = '') => {
  const { packages } = await api('GET', `/api/admin/packages?status=${status}&q=${encodeURIComponent(q)}`);
  app.innerHTML = `
    <h1>Histórico de encomendas</h1>
    <form class="searchbar" id="f-s"><input name="q" value="${esc(q)}" placeholder="Nome, apto ou código" aria-label="Buscar"><button type="submit" class="ghost">Buscar</button></form>
    <div class="chips" role="group" aria-label="Filtro">
      ${[['', 'Todas'], ['aguardando', 'Aguardando'], ['retirada', 'Retiradas']].map(([v, l]) => `<button type="button" data-st="${v}" aria-pressed="${status === v}">${l}</button>`).join('')}
    </div>
    <div class="block">${packages.length ? packages.map((p) => pkgRow(p, { apto: true, code: true, pickup: true })).join('') : '<p class="empty">Nada encontrado.</p>'}</div>`;
  $('#f-s').addEventListener('submit', (e) => { e.preventDefault(); VIEWS.historico(status, formData(e.target).q); });
  app.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => VIEWS.historico(b.dataset.st, q)));
};

// reduz a foto no próprio celular antes de enviar
function shrink(file, max = 1280) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src); resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => reject(new Error('Não consegui abrir essa imagem. Tente outra foto.'));
    img.src = URL.createObjectURL(file);
  });
}

VIEWS.registrar = async () => {
  const { apartments } = await api('GET', '/api/admin/apartments');
  const st = { photo: null, torre: '', apto: '', matched: '' };
  app.innerHTML = `
    <h1>Registrar encomenda</h1>
    <form id="f-reg" novalidate>
      <div>
        <div class="photo-drop" id="prev"><span>${ICON.cam}<br>Foto da encomenda</span></div>
        <div class="photo-actions" style="margin-top:.6rem">
          <label class="main">Tirar foto<input type="file" accept="image/*" capture="environment" data-ph></label>
          <label>Anexar da galeria<input type="file" accept="image/*" data-ph></label>
        </div>
      </div>
      <label>Destinatário (como está na etiqueta)<input name="recipient_label" id="lbl" autocomplete="off" placeholder="ex.: JOAO P SOUZA" required></label>
      <div id="cands" class="cands" aria-live="polite"></div>
      <div class="row r3">
        <label>Torre<select name="torre" id="torre"><option value="">—</option>${S.torres.map((t) => `<option>${t}</option>`).join('')}</select></label>
        <label>Apartamento<select name="apto" id="apto"><option value="">—</option></select></label>
      </div>
      <label>Observação (opcional)<input name="description" placeholder="ex.: caixa média, Mercado Livre"></label>
      <button type="submit">Registrar e avisar o morador</button>
    </form>`;
  const f = $('#f-reg'), torreSel = $('#torre'), aptoSel = $('#apto');
  const fillAptos = () => {
    const list = apartments.filter((a) => a.torre === torreSel.value);
    aptoSel.innerHTML = '<option value="">—</option>' + list.map((a) => `<option ${a.apto === st.apto ? 'selected' : ''}>${esc(a.apto)}</option>`).join('');
  };
  torreSel.addEventListener('change', () => { st.torre = torreSel.value; st.apto = ''; st.matched = ''; fillAptos(); markCand(); });
  aptoSel.addEventListener('change', () => { st.apto = aptoSel.value; st.matched = ''; markCand(); });
  app.querySelectorAll('[data-ph]').forEach((inp) => inp.addEventListener('change', async () => {
    const file = inp.files[0]; if (!file) return;
    try { st.photo = await shrink(file); $('#prev').innerHTML = `<img src="${st.photo}" alt="Prévia da foto da encomenda">`; $('#lbl').focus(); }
    catch (e) { showErr(f, e.message); }
  }));
  let cands = [], tmr;
  const markCand = () => app.querySelectorAll('.cand').forEach((b) => {
    const c = cands[+b.dataset.i]; b.setAttribute('aria-pressed', String(c.torre === st.torre && c.apto === st.apto && c.name === st.matched));
  });
  const renderCands = () => {
    const box = $('#cands');
    if (!$('#lbl').value.trim()) { box.innerHTML = ''; return; }
    box.innerHTML = cands.length
      ? '<p class="small muted" style="margin:0">Moradores encontrados, toque para escolher:</p>' + cands.map((c, i) =>
        `<button type="button" class="cand" data-i="${i}" aria-pressed="false"><b>${esc(c.name)}</b><br><span class="small muted">Torre ${esc(c.torre)}, apto ${esc(c.apto)} · ${esc(c.tipo)}</span></button>`).join('')
      : '<p class="small muted" style="margin:0">Nenhum morador com esse nome. Escolha torre e apartamento abaixo.</p>';
    box.querySelectorAll('.cand').forEach((b) => b.addEventListener('click', () => {
      const c = cands[+b.dataset.i]; st.torre = c.torre; st.apto = c.apto; st.matched = c.name;
      torreSel.value = c.torre; fillAptos(); aptoSel.value = c.apto; markCand();
    }));
    markCand();
  };
  $('#lbl').addEventListener('input', () => {
    clearTimeout(tmr);
    tmr = setTimeout(async () => {
      const q = $('#lbl').value.trim();
      cands = q.length >= 2 ? (await api('GET', '/api/admin/match?q=' + encodeURIComponent(q))).candidates : [];
      // destinatário claro: já seleciona o primeiro
      if (cands.length && (cands.length === 1 || cands[0].score - cands[1].score >= 0.25) && !st.matched) {
        const c = cands[0]; st.torre = c.torre; st.apto = c.apto; st.matched = c.name; torreSel.value = c.torre; fillAptos(); aptoSel.value = c.apto;
      }
      renderCands();
    }, 250);
  });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    submitting(f, async () => {
      if (!st.photo) throw new Error('Tire ou anexe a foto da encomenda.');
      const d = formData(f);
      if (!d.recipient_label.trim()) throw new Error('Informe o nome do destinatário como está na etiqueta.');
      if (!d.torre || !d.apto) throw new Error('Escolha o morador encontrado ou informe torre e apartamento.');
      const r = await api('POST', '/api/admin/packages', { ...d, photo: st.photo, matched_name: st.matched });
      const p = r.package;
      app.innerHTML = `
        <h1>Encomenda registrada</h1>
        <div class="block">
          <img class="full" style="width:100%;border-radius:10px;max-height:260px;object-fit:cover" src="${esc(photo(p.photo_url))}" alt="Foto da encomenda">
          <p style="margin-top:.8rem"><b>${esc(p.recipient_label)}</b><br><span class="muted">Torre ${esc(p.torre)}, apto ${esc(p.apto)}</span></p>
          ${stub(p, true)}
          <p class="small" style="margin-top:.8rem">Aviso enviado no app para: ${r.notified.map(esc).join(', ')}.</p>
        </div>
        <button type="button" id="again" style="width:100%">${ICON.cam} Registrar outra</button>
        <button type="button" class="ghost" id="back" style="width:100%;margin-top:.6rem">Voltar ao painel</button>`;
      $('#again').addEventListener('click', () => VIEWS.registrar());
      $('#back').addEventListener('click', () => go('painel'));
      window.scrollTo(0, 0);
    });
  });
};

VIEWS.retirada = async () => {
  app.innerHTML = `
    <h1>Retirada</h1>
    <p class="muted">Digite o código que o morador mostrar.</p>
    <form id="f-code" class="block" novalidate>
      <label for="code">Código de retirada</label>
      <input id="code" name="code" class="codein" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC123" required>
      <button type="submit">Buscar encomenda</button>
    </form>
    <div id="res"></div>`;
  const f = $('#f-code');
  $('#code').focus();
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    submitting(f, async () => {
      $('.err', f)?.remove();
      const code = $('#code').value.trim().toUpperCase();
      const { package: p } = await api('GET', '/api/admin/packages/code/' + encodeURIComponent(code));
      const done = p.status === 'retirada';
      $('#res').innerHTML = `<div class="block">
        <img style="width:100%;border-radius:10px;max-height:280px;object-fit:cover;display:block" src="${esc(photo(p.photo_url))}" alt="Foto da encomenda">
        <p style="margin-top:.8rem"><b>${esc(p.recipient_label)}</b><br><span class="muted">Torre ${esc(p.torre)}, apto ${esc(p.apto)} · chegou ${when(p.received_at)}</span></p>
        ${done ? `<p class="err">Esta encomenda já foi retirada em ${when(p.picked_up_at)}${p.picked_up_by ? ' por ' + esc(p.picked_up_by) : ''}.</p>` : `
        <form id="f-pick" novalidate>
          <label>Quem está retirando (opcional)<input name="picked_up_by" placeholder="Nome de quem retirou"></label>
          <button type="submit">${ICON.check} Confirmar retirada</button>
        </form>`}
      </div>`;
      const fp = $('#f-pick');
      if (fp) fp.addEventListener('submit', (ev) => { ev.preventDefault(); submitting(fp, async () => {
        await api('POST', `/api/admin/packages/${p.id}/pickup`, { code: p.code, picked_up_by: formData(fp).picked_up_by });
        toast('Retirada confirmada.');
        $('#res').innerHTML = `<div class="block" style="text-align:center"><h2>Retirada confirmada</h2><p class="muted">${esc(p.recipient_label)}, torre ${esc(p.torre)}, apto ${esc(p.apto)}. O morador foi avisado.</p>${stub({ ...p, status: 'retirada' }, true)}</div>`;
        $('#code').value = '';
      }); });
    });
  });
};

VIEWS.aptos = async () => {
  const { apartments } = await api('GET', '/api/admin/apartments');
  app.innerHTML = `
    <h1>Apartamentos</h1>
    <form class="searchbar" id="f-a"><input id="qa" placeholder="Buscar por nome ou apto" aria-label="Buscar apartamento"><span></span></form>
    <div class="block" id="alist"></div>`;
  const draw = (q = '') => {
    const n = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const list = apartments.filter((a) => !q || n(`${a.torre} ${a.apto} ${a.nomes}`).includes(n(q)));
    $('#alist').innerHTML = list.length ? list.map((a) => `
      <button type="button" class="apt" data-t="${esc(a.torre)}" data-a="${esc(a.apto)}">
        <span class="num">${esc(a.torre)}-${esc(a.apto)}</span>
        <span class="grow"><span class="name" style="display:block">${esc(a.nomes)}</span>
        <span class="small muted">${a.titulares + a.dependentes} ${a.titulares + a.dependentes === 1 ? 'pessoa' : 'pessoas'}</span></span>
        ${a.pendentes ? `<span class="tag wait">${a.pendentes} encomenda${a.pendentes > 1 ? 's' : ''}</span>` : ''}
      </button>`).join('') : '<p class="empty">Nenhum apartamento encontrado.</p>';
    app.querySelectorAll('.apt').forEach((b) => b.addEventListener('click', () => ficha(b.dataset.t, b.dataset.a)));
  };
  $('#qa').addEventListener('input', (e) => draw(e.target.value));
  $('#f-a').addEventListener('submit', (e) => e.preventDefault());
  draw();
};
async function ficha(torre, apto) {
  const d = await api('GET', `/api/admin/apartments/${encodeURIComponent(torre)}/${encodeURIComponent(apto)}`);
  window.scrollTo(0, 0);
  app.innerHTML = `
    <button type="button" class="link" id="voltar">Voltar aos apartamentos</button>
    <h1>Torre ${esc(d.torre)}, apto ${esc(d.apto)}</h1>
    ${d.titulares.map((t) => `
      <div class="block">
        <p class="name" style="font-size:1.1rem;margin:0">${esc(t.name)}</p>
        <p class="small muted">Titular · cadastro em ${when(t.created_at).slice(0, 5)}</p>
        <p class="small" style="margin:0"><a href="tel:${esc(t.phone.replace(/[^\d+]/g, ''))}">${esc(t.phone)}</a><br><a href="mailto:${esc(t.email)}">${esc(t.email)}</a></p>
        <h3 style="margin-top:1rem">Moram com ${esc(t.name.split(' ')[0])}</h3>
        ${t.pessoas.length ? `<ul class="list">${t.pessoas.map((p) => `<li><div class="grow"><div class="name">${esc(p.name)}</div><div class="small muted">${esc(p.vinculo)}</div></div></li>`).join('')}</ul>` : '<p class="small muted">Ninguém cadastrado além do titular.</p>'}
      </div>`).join('')}
    <div class="section-head"><h2>Encomendas</h2></div>
    <div class="block">${d.packages.length ? d.packages.map((p) => pkgRow(p, { code: true, pickup: true })).join('') : '<p class="empty">Nenhuma encomenda registrada.</p>'}</div>`;
  $('#voltar').addEventListener('click', () => VIEWS.aptos());
}

// ---------- início ----------
(async function init() {
  try { const c = await api('GET', '/api/config'); S.torres = c.torres; S.demo = c.demo; } catch {}
  if (S.token) {
    try { const { user } = await api('GET', '/api/me'); await afterLogin({ token: S.token, user }); return; } catch { localStorage.removeItem('tk'); S.token = ''; }
  }
  renderShell(); viewLogin();
})();
