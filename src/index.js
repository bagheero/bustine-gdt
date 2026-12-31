// Bustine e giochi: server (Cloudflare Worker + D1).
// Segreti da impostare nel pannello Cloudflare: CODICE_SETUP, BGG_TOKEN.

const GIORNO = 864e5;
const DURATA_SESSIONE = 30 * GIORNO;
const TENTATIVI_MAX = 8;
const BLOCCO = 15 * 60e3;
const PER_GIRO = 4; // giochi letti a ogni chiamata, uno al secondo

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS utenti (id TEXT PRIMARY KEY, nome TEXT NOT NULL UNIQUE, sale TEXT NOT NULL, hash TEXT NOT NULL,
    admin INTEGER NOT NULL DEFAULT 0, provvisoria INTEGER NOT NULL DEFAULT 0, bgg TEXT NOT NULL DEFAULT '', creato INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessioni (hash TEXT PRIMARY KEY, utente TEXT NOT NULL, scade INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS tentativi (chiave TEXT PRIMARY KEY, n INTEGER NOT NULL, scade INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS documenti (utente TEXT NOT NULL, percorso TEXT NOT NULL, corpo TEXT NOT NULL, PRIMARY KEY (utente, percorso))`,
  `CREATE TABLE IF NOT EXISTS collezioni (utente TEXT PRIMARY KEY, t INTEGER NOT NULL, giochi TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS misure (id TEXT PRIMARY KEY, t INTEGER NOT NULL, carte TEXT NOT NULL, nota TEXT NOT NULL DEFAULT '')`,
];

class Errore extends Error {
  constructor(stato, codice, testo) { super(testo); this.stato = stato; this.codice = codice; }
}
const json = (dati, stato = 200, extra = {}) =>
  new Response(JSON.stringify(dati), { status: stato, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });
const esa = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async s => esa(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const casuale = () => esa(crypto.getRandomValues(new Uint8Array(32)));
const uguali = async (a, b) => { // confronto a tempo costante
  const [x, y] = [await sha(a), await sha(b)];
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
};
const attesa = ms => new Promise(r => setTimeout(r, ms));

let pronto;
const prepara = env => (pronto ??= env.DB.batch(SCHEMA.map(s => env.DB.prepare(s))).catch(e => { pronto = null; throw e; }));

async function corpo(req) {
  if (!(req.headers.get('content-type') || '').startsWith('application/json')) throw new Errore(415, 'formato', 'Formato non valido.');
  const t = await req.text();
  if (t.length > 400000) throw new Errore(413, 'grande', 'Troppi dati.');
  try {
    const d = JSON.parse(t);
    if (d && typeof d === 'object' && !Array.isArray(d)) return d;
  } catch { /* sotto */ }
  throw new Errore(400, 'formato', 'Dati non validi.');
}
const vNome = n => {
  const s = String(n || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(s)) throw new Errore(400, 'nome', 'Il nome utente vuole da 3 a 30 caratteri: lettere, numeri, punto, trattino.');
  return s;
};
// La password non arriva mai qui: il browser manda una chiave derivata (PBKDF2, 600.000 giri).
const vChiave = c => {
  if (!/^[0-9a-f]{64}$/.test(String(c))) throw new Errore(400, 'password', 'Password non valida.');
  return String(c);
};

/* ---------- sessioni e tentativi ---------- */
const biscotto = (v, sec) => `__Host-sessione=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${sec}`;
const leggiBiscotto = req => /(?:^|;\s*)__Host-sessione=([0-9a-f]{64})/.exec(req.headers.get('cookie') || '')?.[1];

async function apriSessione(env, utente) {
  const v = casuale();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessioni WHERE scade < ?').bind(Date.now()),
    env.DB.prepare('INSERT INTO sessioni (hash, utente, scade) VALUES (?, ?, ?)').bind(await sha(v), utente, Date.now() + DURATA_SESSIONE),
  ]);
  return { 'set-cookie': biscotto(v, DURATA_SESSIONE / 1000) };
}
async function chi(req, env) {
  const v = leggiBiscotto(req);
  if (!v) return null;
  return env.DB.prepare('SELECT u.* FROM sessioni s JOIN utenti u ON u.id = s.utente WHERE s.hash = ? AND s.scade > ?').bind(await sha(v), Date.now()).first();
}
async function controllaTentativi(env, chiavi) {
  const r = await env.DB.prepare('SELECT MAX(n) AS n FROM tentativi WHERE chiave IN (SELECT value FROM json_each(?)) AND scade > ?').bind(JSON.stringify(chiavi), Date.now()).first();
  if ((r?.n || 0) >= TENTATIVI_MAX) throw new Errore(429, 'troppi', 'Troppi tentativi. Riprova tra 15 minuti.');
}
const segnaTentativo = (env, chiavi) => env.DB.batch([
  env.DB.prepare('DELETE FROM tentativi WHERE scade < ?').bind(Date.now()),
  ...chiavi.map(c => env.DB.prepare('INSERT INTO tentativi (chiave, n, scade) VALUES (?, 1, ?) ON CONFLICT(chiave) DO UPDATE SET n = n + 1, scade = excluded.scade').bind(c, Date.now() + BLOCCO)),
]);
const pubblico = u => ({ nome: u.nome, admin: !!u.admin, provvisoria: !!u.provvisoria, bgg: u.bgg });

/* ---------- BGG ---------- */
const decodifica = s => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
  if (e[0] !== '#') return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()];
  const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
export function leggiCollezione(xml) {
  const giochi = new Map();
  for (const m of xml.matchAll(/<item\b([^>]*)>([\s\S]*?)<\/item>/g)) {
    const id = /\bobjectid="(\d+)"/.exec(m[1])?.[1];
    const nome = /<name\b[^>]*>([\s\S]*?)<\/name>/.exec(m[2])?.[1];
    if (id && nome) giochi.set(id, { id, nome: decodifica(nome).trim().slice(0, 200) });
  }
  return [...giochi.values()];
}
export function leggiCarte(dati) {
  const set = (Array.isArray(dati?.cardSets) ? dati.cardSets : []).filter(s => s?.cardTypes?.length);
  const base = set.filter(s => !s.addon); // più set di base = edizioni alternative: si usa il primo
  return {
    carte: (base[0]?.cardTypes || []).slice(0, 60).map(c => ({ nome: String(c.name || 'Carte').slice(0, 120), n: parseInt(c.quantity, 10) || 0, w: parseFloat(c.width) || 0, h: parseFloat(c.height) || 0 })),
    nota: [base.length > 1 ? `${base.length} edizioni su BGG, usata la prima: controlla che sia la tua` : '', set.length > base.length ? 'extra opzionali non contati' : ''].filter(Boolean).join('; '),
  };
}
const agente = 'BustineEGiochi/1.0 (personal card sleeve tracker)';

async function aggiornaCollezione(env, u) {
  if (!env.BGG_TOKEN) throw new Errore(409, 'token', 'Manca ancora il token di BGG.');
  if (!u.bgg) throw new Errore(400, 'bgg', 'Scrivi prima il tuo nome utente BGG.');
  const prima = await env.DB.prepare('SELECT t, giochi FROM collezioni WHERE utente = ?').bind(u.id).first();
  const url = `${env.BGG_URL || 'https://boardgamegeek.com'}/xmlapi2/collection?own=1&username=${encodeURIComponent(u.bgg)}`;
  let r;
  try { r = await fetch(url, { headers: { authorization: 'Bearer ' + env.BGG_TOKEN.trim(), 'user-agent': agente } }); }
  catch { throw new Errore(502, 'rete', 'BGG non risponde. Riprova più tardi.'); }
  if (r.status === 202) return { attendi: true };
  if (r.status === 401 || r.status === 403) throw new Errore(502, 'token', 'BGG ha rifiutato il token. Controlla che sia giusto e approvato.');
  if (r.status === 429 || r.status >= 500) return { attendi: true };
  if (!r.ok) throw new Errore(502, 'bgg', 'BGG ha risposto con un errore (' + r.status + ').');
  const xml = await r.text();
  if (/<errors?>/.test(xml)) throw new Errore(400, 'bgg', 'BGG non trova questo nome utente.');
  const giochi = leggiCollezione(xml);
  if (!giochi.length) throw new Errore(502, 'vuota', 'BGG ha risposto con una collezione vuota: non cambio niente.');
  const vecchi = new Map(prima ? JSON.parse(prima.giochi).map(g => [g.id, g]) : []);
  for (const g of giochi) { const v = vecchi.get(g.id); if (v?.carte) { g.carte = v.carte; g.nota = v.nota; } }
  await env.DB.prepare('INSERT INTO collezioni (utente, t, giochi) VALUES (?, ?, ?) ON CONFLICT(utente) DO UPDATE SET t = excluded.t, giochi = excluded.giochi').bind(u.id, Date.now(), JSON.stringify(giochi)).run();
  const ids = new Set(giochi.map(g => g.id));
  return { totale: giochi.length, primo: !prima, aggiunti: giochi.filter(g => !vecchi.has(g.id)).map(g => g.nome), tolti: [...vecchi.values()].filter(g => !ids.has(g.id)).map(g => g.nome) };
}

async function aggiornaMisure(env, u, salta) {
  const c = await env.DB.prepare('SELECT giochi FROM collezioni WHERE utente = ?').bind(u.id).first();
  if (!c) return { mancano: 0, falliti: [] };
  const ids = JSON.parse(c.giochi).map(g => g.id);
  // Le misure lette restano per sempre; dove BGG non aveva dati si riprova dopo 30 giorni.
  const { results } = await env.DB.prepare(`SELECT id FROM misure WHERE id IN (SELECT value FROM json_each(?)) AND (carte <> '[]' OR t > ?)`).bind(JSON.stringify(ids), Date.now() - 30 * GIORNO).all();
  const fatti = new Set([...results.map(r => r.id), ...salta]);
  const da = ids.filter(id => !fatti.has(id)), falliti = [], salva = [];
  let bloccato = false;
  for (const [i, id] of da.slice(0, PER_GIRO).entries()) {
    if (i) await attesa(1000);
    try {
      const r = await fetch(`${env.GEEKDO_URL || 'https://api.geekdo.com'}/api/cardsetsbygame?objectid=${id}`, { headers: { accept: 'application/json', 'user-agent': agente } });
      if (r.status === 401 || r.status === 403 || r.status === 429) { bloccato = true; break; }
      if (!r.ok) { falliti.push(id); continue; }
      const m = leggiCarte(await r.json());
      salva.push(env.DB.prepare('INSERT INTO misure (id, t, carte, nota) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET t = excluded.t, carte = excluded.carte, nota = excluded.nota').bind(id, Date.now(), JSON.stringify(m.carte), m.nota));
    } catch { falliti.push(id); }
  }
  if (salva.length) await env.DB.batch(salva);
  return { mancano: da.length - salva.length - falliti.length, falliti, bloccato };
}

async function tuttiIDati(env, u) {
  const [docs, col] = await env.DB.batch([
    env.DB.prepare('SELECT percorso, corpo FROM documenti WHERE utente = ?').bind(u.id),
    env.DB.prepare('SELECT t, giochi FROM collezioni WHERE utente = ?').bind(u.id),
  ]);
  const documenti = Object.fromEntries(docs.results.map(d => [d.percorso, JSON.parse(d.corpo)]));
  if (col.results[0]) {
    const giochi = JSON.parse(col.results[0].giochi);
    const { results } = await env.DB.prepare('SELECT id, carte, nota FROM misure WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(giochi.map(g => g.id))).all();
    const m = new Map(results.map(r => [r.id, r]));
    documenti['bgg/collezione'] = { t: col.results[0].t, g: giochi.map(g => {
      const x = m.get(g.id), carte = x ? JSON.parse(x.carte) : [];
      return carte.length ? { id: g.id, nome: g.nome, nota: x.nota, carte } : { id: g.id, nome: g.nome, nota: g.nota || '', carte: g.carte || [] };
    }) };
  }
  return documenti;
}

/* ---------- richieste ---------- */
async function gestisci(req, env, url) {
  const via = req.method + ' ' + url.pathname;
  if (req.method !== 'GET' && req.headers.get('origin') !== url.origin) throw new Errore(403, 'origine', 'Richiesta rifiutata.');
  await prepara(env);
  const ip = req.headers.get('cf-connecting-ip') || 'locale';

  if (via === 'GET /api/stato') {
    const u = await chi(req, env);
    const primo = !u && !(await env.DB.prepare('SELECT 1 FROM utenti LIMIT 1').first());
    return json({ utente: u && pubblico(u), primo, codice: !!env.CODICE_SETUP, token: !!u && !!env.BGG_TOKEN });
  }
  if (via === 'POST /api/primo') { // crea il primo amministratore, una volta sola
    const d = await corpo(req), k = ['primo|' + ip];
    await controllaTentativi(env, k);
    if (!env.CODICE_SETUP || !(await uguali(String(d.codice || ''), env.CODICE_SETUP.trim()))) { await segnaTentativo(env, k); throw new Errore(403, 'codice', 'Codice di attivazione sbagliato.'); }
    const nome = vNome(d.nome), chiave = vChiave(d.chiave), sale = casuale(), id = crypto.randomUUID();
    const r = await env.DB.prepare('INSERT INTO utenti (id, nome, sale, hash, admin, creato) SELECT ?, ?, ?, ?, 1, ? WHERE NOT EXISTS (SELECT 1 FROM utenti)').bind(id, nome, sale, await sha(sale + ':' + chiave), Date.now()).run();
    if (!r.meta.changes) throw new Errore(409, 'esiste', 'Il primo account esiste già.');
    return json({ ok: true }, 200, await apriSessione(env, id));
  }
  if (via === 'POST /api/entra') {
    const d = await corpo(req), nome = vNome(d.nome), chiave = vChiave(d.chiave), k = ['entra|' + nome + '|' + ip];
    await controllaTentativi(env, k);
    const u = await env.DB.prepare('SELECT * FROM utenti WHERE nome = ?').bind(nome).first();
    const ok = await uguali(await sha((u?.sale || 'x') + ':' + chiave), u?.hash || 'x');
    if (!u || !ok) { await segnaTentativo(env, k); throw new Errore(401, 'credenziali', 'Nome utente o password sbagliati.'); }
    await env.DB.prepare('DELETE FROM tentativi WHERE chiave = ?').bind(k[0]).run();
    return json({ ok: true }, 200, await apriSessione(env, u.id));
  }

  const u = await chi(req, env);
  if (!u) throw new Errore(401, 'accesso', 'Accesso scaduto: entra di nuovo.');

  if (via === 'POST /api/esci') {
    await env.DB.prepare('DELETE FROM sessioni WHERE hash = ?').bind(await sha(leggiBiscotto(req))).run();
    return json({ ok: true }, 200, { 'set-cookie': biscotto('', 0) });
  }
  if (via === 'POST /api/password') {
    const d = await corpo(req), nuova = vChiave(d.nuova), k = ['cambio|' + u.id];
    await controllaTentativi(env, k);
    if (!(await uguali(await sha(u.sale + ':' + vChiave(d.attuale)), u.hash))) { await segnaTentativo(env, k); throw new Errore(403, 'credenziali', 'La password attuale non è giusta.'); }
    if (nuova === d.attuale) throw new Errore(400, 'uguale', 'Scegli una password diversa da quella attuale.');
    const sale = casuale();
    await env.DB.batch([
      env.DB.prepare('UPDATE utenti SET sale = ?, hash = ?, provvisoria = 0 WHERE id = ?').bind(sale, await sha(sale + ':' + nuova), u.id),
      env.DB.prepare('DELETE FROM sessioni WHERE utente = ?').bind(u.id),
    ]);
    return json({ ok: true }, 200, await apriSessione(env, u.id));
  }
  if (u.provvisoria) throw new Errore(403, 'provvisoria', 'Scegli prima una password tua.');

  if (via === 'GET /api/dati') return json({ documenti: await tuttiIDati(env, u) });
  if (url.pathname === '/api/documento') {
    const p = url.searchParams.get('p') || '';
    if (!/^(mie|uso|acquisti|piano)\/[A-Za-z0-9_-]{1,80}$/.test(p)) throw new Errore(400, 'percorso', 'Percorso non valido.');
    if (req.method === 'PUT') {
      const testo = JSON.stringify(await corpo(req));
      if (testo.length > 60000) throw new Errore(413, 'grande', 'Troppi dati.');
      const r = await env.DB.prepare(`INSERT INTO documenti (utente, percorso, corpo) SELECT ?1, ?2, ?3
        WHERE (SELECT COUNT(*) FROM documenti WHERE utente = ?1) < 5000 OR EXISTS (SELECT 1 FROM documenti WHERE utente = ?1 AND percorso = ?2)
        ON CONFLICT(utente, percorso) DO UPDATE SET corpo = excluded.corpo`).bind(u.id, p, testo).run();
      if (!r.meta.changes) throw new Errore(409, 'pieno', 'Archivio pieno.');
      return json({ ok: true });
    }
    if (req.method === 'DELETE') {
      await env.DB.prepare('DELETE FROM documenti WHERE utente = ? AND percorso = ?').bind(u.id, p).run();
      return json({ ok: true });
    }
  }
  if (via === 'PUT /api/bgg') {
    const bgg = String((await corpo(req)).bgg || '').trim();
    if (!/^[\w .-]{1,40}$/.test(bgg)) throw new Errore(400, 'bgg', 'Nome utente BGG non valido.');
    await env.DB.prepare('UPDATE utenti SET bgg = ? WHERE id = ?').bind(bgg, u.id).run();
    return json({ ok: true });
  }
  if (via === 'POST /api/bgg/collezione') return json(await aggiornaCollezione(env, u));
  if (via === 'POST /api/bgg/misure') {
    const salta = (await corpo(req)).salta;
    return json(await aggiornaMisure(env, u, (Array.isArray(salta) ? salta : []).slice(0, 2000).map(String)));
  }
  if (via === 'POST /api/importa') { // file o copia e incolla: vale solo per chi importa
    const d = await corpo(req);
    const g = (Array.isArray(d.g) ? d.g : []).slice(0, 3000).filter(x => /^\d{1,9}$/.test(x?.id) && x.nome).map(x => ({ id: String(x.id), nome: String(x.nome).slice(0, 200), ...(Array.isArray(x.carte) && { nota: String(x.nota || '').slice(0, 200),
      carte: x.carte.slice(0, 60).map(c => ({ nome: String(c?.nome || '').slice(0, 120), n: +c?.n || 0, w: +c?.w || 0, h: +c?.h || 0 })) }) }));
    if (!g.length) throw new Errore(400, 'vuota', 'Nessun gioco valido nei dati.');
    // I file non contengono le carte: si tengono quelle già importate.
    const prima = await env.DB.prepare('SELECT giochi FROM collezioni WHERE utente = ?').bind(u.id).first();
    const vecchi = new Map(prima ? JSON.parse(prima.giochi).map(x => [x.id, x]) : []);
    for (const x of g) { const v = vecchi.get(x.id); if (!x.carte && v?.carte) { x.carte = v.carte; x.nota = v.nota; } }
    await env.DB.prepare('INSERT INTO collezioni (utente, t, giochi) VALUES (?, ?, ?) ON CONFLICT(utente) DO UPDATE SET t = excluded.t, giochi = excluded.giochi').bind(u.id, Date.now(), JSON.stringify(g)).run();
    return json({ ok: true });
  }

  if (url.pathname.startsWith('/api/utenti')) {
    if (!u.admin) throw new Errore(403, 'admin', 'Solo l\'amministratore può gestire gli account.');
    if (via === 'GET /api/utenti') {
      const { results } = await env.DB.prepare('SELECT nome, admin, provvisoria, bgg, creato FROM utenti ORDER BY creato').all();
      return json({ utenti: results });
    }
    const d = await corpo(req), nome = vNome(d.nome);
    if (via === 'POST /api/utenti') {
      const sale = casuale();
      const r = await env.DB.prepare('INSERT INTO utenti (id, nome, sale, hash, provvisoria, creato) VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT(nome) DO NOTHING').bind(crypto.randomUUID(), nome, sale, await sha(sale + ':' + vChiave(d.chiave)), Date.now()).run();
      if (!r.meta.changes) throw new Errore(409, 'esiste', 'Questo nome utente esiste già.');
      return json({ ok: true });
    }
    if (nome === u.nome) throw new Errore(400, 'te', 'Questo è il tuo account.');
    const altro = await env.DB.prepare('SELECT id FROM utenti WHERE nome = ?').bind(nome).first();
    if (!altro) throw new Errore(404, 'nessuno', 'Account non trovato.');
    if (via === 'PUT /api/utenti') { // nuova password provvisoria
      const sale = casuale();
      await env.DB.batch([
        env.DB.prepare('UPDATE utenti SET sale = ?, hash = ?, provvisoria = 1 WHERE id = ?').bind(sale, await sha(sale + ':' + vChiave(d.chiave)), altro.id),
        env.DB.prepare('DELETE FROM sessioni WHERE utente = ?').bind(altro.id),
      ]);
      return json({ ok: true });
    }
    if (via === 'DELETE /api/utenti') {
      await env.DB.batch([...['sessioni', 'documenti', 'collezioni'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE utente = ?`).bind(altro.id)), env.DB.prepare('DELETE FROM utenti WHERE id = ?').bind(altro.id)]);
      return json({ ok: true });
    }
  }
  throw new Errore(404, 'niente', 'Pagina non trovata.');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await gestisci(req, env, url); }
    catch (e) {
      if (e instanceof Errore) return json({ codice: e.codice, errore: e.message }, e.stato);
      console.error(e);
      return json({ codice: 'interno', errore: 'Qualcosa non ha funzionato. Riprova.' }, 500);
    }
  },
};
