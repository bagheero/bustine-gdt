// Bustine GdT: server (Cloudflare Worker + D1).
// Segreti da impostare nel pannello Cloudflare: CODICE_SETUP, BGG_TOKEN.

const GIORNO = 864e5;
const DURATA_SESSIONE = 30 * GIORNO;
const TENTATIVI_MAX = 8;
const BLOCCO = 15 * 60e3;
const MAX_UTENTI = 300; // per restare nei limiti del piano gratuito
const PER_GIRO = 4; // giochi letti a ogni chiamata, uno al secondo

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS utenti (id TEXT PRIMARY KEY, nome TEXT NOT NULL UNIQUE, sale TEXT NOT NULL, hash TEXT NOT NULL,
    admin INTEGER NOT NULL DEFAULT 0, provvisoria INTEGER NOT NULL DEFAULT 0, bgg TEXT NOT NULL DEFAULT '', creato INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessioni (hash TEXT PRIMARY KEY, utente TEXT NOT NULL, scade INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS tentativi (chiave TEXT PRIMARY KEY, n INTEGER NOT NULL, scade INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS documenti (utente TEXT NOT NULL, percorso TEXT NOT NULL, corpo TEXT NOT NULL, PRIMARY KEY (utente, percorso))`,
  `CREATE TABLE IF NOT EXISTS collezioni (utente TEXT PRIMARY KEY, t INTEGER NOT NULL, giochi TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS recuperi (utente TEXT PRIMARY KEY, hash TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS impostazioni (chiave TEXT PRIMARY KEY, valore TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS misure (id TEXT PRIMARY KEY, t INTEGER NOT NULL, carte TEXT NOT NULL, nota TEXT NOT NULL DEFAULT '')`,
  // Tutti i set di un gioco (edizioni ed extra). "misure" resta per i giochi letti prima, che avevano un set solo.
  `CREATE TABLE IF NOT EXISTS edizioni (id TEXT PRIMARY KEY, t INTEGER NOT NULL, dati TEXT NOT NULL)`,
  // Copertina ed elenco delle versioni di ogni gioco, e dettagli delle versioni scelte.
  `CREATE TABLE IF NOT EXISTS schede (id TEXT PRIMARY KEY, t INTEGER NOT NULL, dati TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS versioni (id TEXT PRIMARY KEY, gioco TEXT NOT NULL, t INTEGER NOT NULL, dati TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS versioni_gioco ON versioni (gioco)`,
  // Titoli presi da BGG, per la ricerca. Mai quelli scritti dagli iscritti.
  `CREATE TABLE IF NOT EXISTS nomi (id TEXT PRIMARY KEY, nome TEXT NOT NULL, anno TEXT NOT NULL DEFAULT '')`,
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
// Al massimo "max" richieste per chiave in una finestra di tempo fissa.
async function limita(env, chiave, max, durata, testo) {
  const ora = Date.now();
  const r = await env.DB.prepare(`INSERT INTO tentativi (chiave, n, scade) VALUES (?1, 1, ?2) ON CONFLICT(chiave) DO UPDATE SET
    n = CASE WHEN scade < ?3 THEN 1 ELSE n + 1 END, scade = CASE WHEN scade < ?3 THEN ?2 ELSE scade END RETURNING n`).bind(chiave, ora + durata, ora).first();
  if (r.n > max) throw new Errore(429, 'troppi', testo);
}
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 simboli, senza I, O, 0, 1
function nuovoCodice() {
  const s = [...crypto.getRandomValues(new Uint8Array(20))].map(x => ALFABETO[x % 32]).join('');
  return s.match(/.{5}/g).join('-');
}
const improntaCodice = c => sha('recupero:' + String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
const salvaCodice = async (env, utente, codice) => env.DB.prepare('INSERT INTO recuperi (utente, hash) VALUES (?, ?) ON CONFLICT(utente) DO UPDATE SET hash = excluded.hash').bind(utente, await improntaCodice(codice));
const cancellaUtente = (env, id) => env.DB.batch([...['sessioni', 'documenti', 'collezioni', 'recuperi'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE utente = ?`).bind(id)), env.DB.prepare('DELETE FROM utenti WHERE id = ?').bind(id)]);
async function iscrizioni(env) { // aperte | chiuse | piene
  const [i, n] = await env.DB.batch([env.DB.prepare("SELECT valore FROM impostazioni WHERE chiave = 'iscrizioni'"), env.DB.prepare('SELECT COUNT(*) AS n FROM utenti')]);
  return i.results[0]?.valore === 'chiuse' ? 'chiuse' : n.results[0].n >= MAX_UTENTI ? 'piene' : 'aperte';
}
const RISERVATI = new Set(['admin', 'administrator', 'amministratore', 'amministrazione', 'bgg', 'boardgamegeek', 'supporto', 'support', 'root', 'sistema']);
const PERCORSO = /^(mie|uso|acquisti|piano|scelte|bustine)\/[A-Za-z0-9_-]{1,80}$/;
const pubblico = u => ({ nome: u.nome, admin: !!u.admin, provvisoria: !!u.provvisoria, bgg: u.bgg });

/* ---------- BGG ---------- */
const decodifica = s => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
  if (e[0] !== '#') return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()];
  const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
const attributo = (t, nome) => { const m = new RegExp('\\b' + nome + '="([^"]*)"').exec(t); return m ? decodifica(m[1]).trim() : ''; };
const breve = (x, n) => String(x ?? '').trim().slice(0, n);
const vEdizione = e => { // edizione posseduta, come indicata nella collezione BGG
  const r = { nome: breve(e?.nome, 150), anno: /^\d{4}$/.test(String(e?.anno ?? '')) ? String(e.anno) : '', lingua: breve(e?.lingua, 150), editore: breve(e?.editore, 200), ...(/^\d{1,9}$/.test(String(e?.id ?? '')) && { id: String(e.id) }) };
  return r.id || r.nome || r.anno || r.lingua || r.editore ? r : undefined;
};
export function leggiCollezione(xml) {
  const giochi = new Map();
  // Con version=1 ogni gioco contiene un altro <item> per l'edizione: si taglia all'inizio di ogni gioco.
  for (const pezzo of xml.split(/(?=<item\b[^>]*\bobjectid=)/)) {
    const id = /^<item\b[^>]*\bobjectid="(\d+)"/.exec(pezzo)?.[1];
    const nome = /<name\b[^>]*>([\s\S]*?)<\/name>/.exec(pezzo)?.[1];
    if (!id || !nome) continue;
    const v = /<version>([\s\S]*?)<\/version>/.exec(pezzo)?.[1] || '';
    const tag = (n, extra = '') => [...v.matchAll(new RegExp('<' + n + '\\b[^>]*>', 'g'))].map(m => m[0]).filter(t => t.includes(extra)).map(t => attributo(t, 'value'));
    const ed = v && vEdizione({ id: /<item\b[^>]*\bid="(\d+)"/.exec(v)?.[1], nome: tag('name', 'type="primary"')[0], anno: tag('yearpublished')[0], lingua: tag('link', 'type="language"').join(', '), editore: tag('link', 'type="boardgamepublisher"').join(', ') });
    if (!giochi.has(id) || (ed && !giochi.get(id).ed)) giochi.set(id, { id, nome: decodifica(nome).trim().slice(0, 200), ...(ed && { ed }) });
  }
  return [...giochi.values()];
}
export function leggiSet(dati) {
  return (Array.isArray(dati?.cardSets) ? dati.cardSets : []).filter(s => s?.cardTypes?.length).slice(0, 40).map((s, i) => ({
    id: /^\d+$/.test(String(s.objectid)) ? String(s.objectid) : 'n' + i, nome: breve(s.name, 200), ...(s.notes && { note: breve(s.notes, 500) }), ...(s.addon && { extra: true }),
    carte: s.cardTypes.slice(0, 60).map(c => ({ nome: breve(c.name || 'Carte', 120), n: parseInt(c.quantity, 10) || 0, w: parseFloat(c.width) || 0, h: parseFloat(c.height) || 0, ...(c.quantity_note && { nota: breve(c.quantity_note, 200) }) })),
  }));
}
// pic1657689 è il cartello "No image available" che BGG usa per le edizioni senza foto.
const immagine = u => (!/\/pic1657689\./.test(String(u)) && /^https:\/\/cf\.geekdo-images\.com\/[^\s"'<>]+$/.test(String(u)) ? String(u) : '');
const figure = i => ({ img: immagine(i?.images?.previewthumb) || immagine(i?.imageurl), sq: immagine(i?.images?.square200) || immagine(i?.images?.square) });
const nomi = l => (Array.isArray(l) ? l : []).map(x => breve(x?.name, 80)).filter(Boolean).join(', ').slice(0, 200);
export function leggiScheda(d) {
  const v = (d?.item?.links?.boardgameversion || []).filter(x => /^\d+$/.test(String(x?.objectid))).slice(0, 300).map(x => [String(x.objectid), breve(x.name, 120)]);
  return { ...figure(d?.item), v };
}
export function leggiVersione(d) {
  const i = d?.item || {}, nome = /\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*$/.exec(String(i.name || ''))?.[1] || i.name;
  return { ...figure(i), nome: breve(typeof i.versionname === 'string' && i.versionname ? i.versionname : nome, 150), anno: /^[1-9]\d{3}$/.test(String(i.yearpublished)) ? String(i.yearpublished) : '', lingua: nomi(i.links?.language), editore: nomi(i.links?.boardgamepublisher) };
}
const agente = 'BustineGdT/1.0 (personal card sleeve tracker)';

async function aggiornaCollezione(env, u) {
  if (!env.BGG_TOKEN) throw new Errore(409, 'token', 'Manca ancora il token di BGG.');
  if (!u.bgg) throw new Errore(400, 'bgg', 'Scrivi prima il tuo nome utente BGG.');
  const prima = await env.DB.prepare('SELECT t, giochi FROM collezioni WHERE utente = ?').bind(u.id).first();
  const url = `${env.BGG_URL || 'https://boardgamegeek.com'}/xmlapi2/collection?own=1&version=1&username=${encodeURIComponent(u.bgg)}`;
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
  for (const v of vecchi.values()) if (v.agg && !giochi.some(g => g.id === v.id)) giochi.push(v); // aggiunti a mano: restano
  for (const g of giochi) { const v = vecchi.get(g.id); if (v?.carte) { g.carte = v.carte; g.nota = v.nota; } if (!g.ed && v?.ed) g.ed = v.ed; }
  await env.DB.prepare('INSERT INTO collezioni (utente, t, giochi) VALUES (?, ?, ?) ON CONFLICT(utente) DO UPDATE SET t = excluded.t, giochi = excluded.giochi').bind(u.id, Date.now(), JSON.stringify(giochi)).run();
  const ids = new Set(giochi.map(g => g.id));
  return { totale: giochi.length, primo: !prima, aggiunti: giochi.filter(g => !vecchi.has(g.id)).map(g => g.nome), tolti: [...vecchi.values()].filter(g => !ids.has(g.id)).map(g => g.nome) };
}

/* ---------- ricerca e aggiunta di un gioco ---------- */
const salvaNome = (env, g) => env.DB.prepare("INSERT INTO nomi (id, nome, anno) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET nome = excluded.nome, anno = CASE WHEN excluded.anno <> '' THEN excluded.anno ELSE anno END").bind(g.id, g.nome, g.anno || '');
export function leggiRicerca(xml) {
  const m = new Map();
  for (const pezzo of xml.split(/(?=<item\b)/)) {
    const testa = /^<item\b[^>]*>/.exec(pezzo)?.[0], nome = /<name\b[^>]*>/.exec(pezzo)?.[0];
    const id = testa && /\bid="(\d+)"/.exec(testa)?.[1];
    if (!id || !nome) continue;
    const anno = attributo(/<yearpublished\b[^>]*>/.exec(pezzo)?.[0] || '', 'value');
    m.set(id, { id, nome: attributo(nome, 'value').slice(0, 200), anno: /^[1-9]\d{3}$/.test(anno) ? anno : '', ...(/type="boardgameexpansion"/.test(testa) && { esp: true }) });
  }
  return [...m.values()];
}
const liscio = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
async function cercaGiochi(env, q) {
  // Titoli già noti: la prima volta si parte dalla collezione dell'amministratore.
  if (!(await env.DB.prepare('SELECT 1 FROM nomi LIMIT 1').first())) await env.DB.prepare(`INSERT OR IGNORE INTO nomi (id, nome)
    SELECT json_extract(j.value, '$.id'), json_extract(j.value, '$.nome') FROM collezioni c JOIN utenti u ON u.id = c.utente, json_each(c.giochi) j WHERE u.admin = 1`).run();
  const { results } = await env.DB.prepare("SELECT id, nome, anno FROM nomi WHERE nome LIKE ? ESCAPE '\\' LIMIT 60").bind('%' + q.replace(/[\\%_]/g, '\\$&') + '%').all();
  const m = new Map(results.map(g => [g.id, g]));
  let completa = false;
  if (env.BGG_TOKEN) {
    try {
      const r = await fetch(`${env.BGG_URL || 'https://boardgamegeek.com'}/xmlapi2/search?type=boardgame,boardgameexpansion&query=${encodeURIComponent(q)}`, { headers: { authorization: 'Bearer ' + env.BGG_TOKEN.trim(), 'user-agent': agente }, signal: AbortSignal.timeout(8000) });
      if (r.ok) { completa = true; for (const g of leggiRicerca(await r.text())) m.set(g.id, g); }
    } catch { /* restano i titoli già noti */ }
  }
  const k = liscio(q), voto = g => { const n = liscio(g.nome); return n === k ? 0 : n.startsWith(k + ' ') ? 1 : n.startsWith(k) ? 2 : 3; };
  const giochi = [...m.values()].map(g => [voto(g), g]).sort((a, b) => a[0] - b[0] || !!a[1].esp - !!b[1].esp || a[1].nome.length - b[1].nome.length).slice(0, 25).map(x => x[1]);
  const foto = await copertineNote(env, giochi.map(g => g.id));
  return { completa, giochi: giochi.map(g => ({ ...g, ...(foto.has(g.id) && { sq: foto.get(g.id) }) })) };
}
// Copertine già lette. Chi non c'è va ancora chiesto a BGG; '' vuol dire che BGG non ha la foto.
async function copertineNote(env, ids) {
  const { results } = await env.DB.prepare("SELECT id, COALESCE(NULLIF(json_extract(dati, '$.sq'), ''), json_extract(dati, '$.img'), '') AS sq FROM schede WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)).all();
  return new Map(results.map(r => [r.id, r.sq]));
}
const salvaScheda = (env, id, d) => env.DB.prepare('INSERT INTO schede (id, t, dati) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET t = excluded.t, dati = excluded.dati').bind(id, Date.now(), JSON.stringify(leggiScheda(d)));
async function copertineRicerca(env, ids) {
  const note = await copertineNote(env, ids);
  const r = await leggiPochi(env, ids.filter(id => !note.has(id)), id => `geekitems?objecttype=thing&objectid=${id}`, (id, d) => salvaScheda(env, id, d));
  return { ...r, foto: Object.fromEntries(await copertineNote(env, ids)) };
}
async function aggiungiGioco(env, u, id) {
  const c = await env.DB.prepare('SELECT json_array_length(giochi) AS n, EXISTS (SELECT 1 FROM json_each(giochi) j WHERE json_extract(j.value, \'$.id\') = ?2) AS gia FROM collezioni WHERE utente = ?1').bind(u.id, id).first();
  if (c?.gia) throw new Errore(409, 'esiste', 'Questo gioco è già nella tua lista.');
  if (c?.n >= 3000) throw new Errore(409, 'pieno', 'La lista è piena.');
  let d;
  try {
    const r = await fetch(`${env.GEEKDO_URL || 'https://api.geekdo.com'}/api/geekitems?objecttype=thing&objectid=${id}`, { headers: { accept: 'application/json', 'user-agent': agente }, signal: AbortSignal.timeout(8000) });
    if (r.status === 404) throw new Errore(404, 'nessuno', 'Su BGG non c\'è un gioco con questo numero.');
    if (!r.ok) throw new Error('stato ' + r.status);
    d = await r.json();
  } catch (e) { if (e instanceof Errore) throw e; throw new Errore(502, 'rete', 'BGG non risponde. Riprova tra poco.'); }
  const i = d?.item, nome = breve(i?.name, 200), tipi = Array.isArray(i?.subtypes) ? i.subtypes : [i?.subtype].filter(Boolean);
  if (!nome || (tipi.length && !tipi.some(t => /^boardgame(expansion)?$/.test(t)))) throw new Errore(404, 'nessuno', 'Su BGG questo numero non corrisponde a un gioco da tavolo.');
  const g = { id, nome, agg: 1 }, anno = /^[1-9]\d{3}$/.test(String(i.yearpublished)) ? String(i.yearpublished) : '';
  await env.DB.batch([
    env.DB.prepare("INSERT INTO collezioni (utente, t, giochi) VALUES (?, 0, '[]') ON CONFLICT(utente) DO NOTHING").bind(u.id),
    env.DB.prepare(`UPDATE collezioni SET giochi = json_insert(giochi, '$[#]', json(?2)) WHERE utente = ?1 AND NOT EXISTS (SELECT 1 FROM json_each(giochi) j WHERE json_extract(j.value, '$.id') = ?3)`).bind(u.id, JSON.stringify(g), id),
    salvaNome(env, { id, nome, anno }),
    env.DB.prepare('INSERT INTO schede (id, t, dati) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET t = excluded.t, dati = excluded.dati').bind(id, Date.now(), JSON.stringify(leggiScheda(d))),
  ]);
  return { id, nome };
}
async function togliGioco(env, u, id) { // solo quelli aggiunti dall'iscritto: gli altri seguono la collezione BGG
  await env.DB.prepare(`UPDATE collezioni SET giochi = (SELECT COALESCE(json_group_array(json(j.value)), '[]') FROM json_each(collezioni.giochi) j
    WHERE NOT (json_extract(j.value, '$.id') = ?2 AND json_extract(j.value, '$.agg') = 1)) WHERE utente = ?1`).bind(u.id, id).run();
}

async function aggiornaMisure(env, u, salta) {
  const c = await env.DB.prepare('SELECT giochi FROM collezioni WHERE utente = ?').bind(u.id).first();
  if (!c) return { mancano: 0, falliti: [] };
  const ids = JSON.parse(c.giochi).map(g => g.id);
  // Le misure lette restano per sempre; dove BGG non aveva dati si riprova dopo 30 giorni.
  const { results } = await env.DB.prepare(`SELECT id FROM edizioni WHERE id IN (SELECT value FROM json_each(?1)) AND (dati <> '[]' OR t > ?2)
    UNION SELECT id FROM misure WHERE id IN (SELECT value FROM json_each(?1)) AND nota = '' AND (carte <> '[]' OR t > ?2)`).bind(JSON.stringify(ids), Date.now() - 30 * GIORNO).all();
  const fatti = new Set([...results.map(r => r.id), ...salta]);
  return leggiPochi(env, ids.filter(id => !fatti.has(id)), id => `cardsetsbygame?objectid=${id}`, (id, d) => env.DB.prepare('INSERT INTO edizioni (id, t, dati) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET t = excluded.t, dati = excluded.dati').bind(id, Date.now(), JSON.stringify(leggiSet(d))));
}
async function leggiPochi(env, da, indirizzo, salvaUno) {
  const falliti = [], salva = [];
  let bloccato = false;
  if (!da.length) return { mancano: 0, falliti, bloccato };
  // Un solo gruppo di letture alla volta per tutto il sito: con più iscritti insieme BGG riceve comunque circa una richiesta al secondo.
  const ora = Date.now(), turno = await env.DB.prepare(`INSERT INTO impostazioni (chiave, valore) VALUES ('turno', ?1) ON CONFLICT(chiave) DO UPDATE SET valore = excluded.valore WHERE CAST(valore AS INTEGER) < ?2`).bind(String(ora + 20000), ora).run();
  if (!turno.meta.changes) return { mancano: da.length, falliti, bloccato, occupato: true };
  try {
  for (const [i, id] of da.slice(0, PER_GIRO).entries()) {
    if (i) await attesa(1000);
    try {
      const r = await fetch(`${env.GEEKDO_URL || 'https://api.geekdo.com'}/api/${indirizzo(id)}`, { headers: { accept: 'application/json', 'user-agent': agente }, signal: AbortSignal.timeout(4000) });
      if (r.status === 401 || r.status === 403 || r.status === 429) { bloccato = true; break; }
      if (!r.ok) { falliti.push(id); continue; }
      salva.push(salvaUno(id, await r.json()));
    } catch { falliti.push(id); }
  }
  if (salva.length) await env.DB.batch(salva);
  } finally { await env.DB.prepare("UPDATE impostazioni SET valore = ? WHERE chiave = 'turno'").bind(String(Date.now() + 800)).run(); }
  return { mancano: da.length - salva.length - falliti.length, falliti, bloccato };
}
async function aggiornaSchede(env, u, salta) {
  const c = await env.DB.prepare('SELECT giochi FROM collezioni WHERE utente = ?').bind(u.id).first();
  if (!c) return { mancano: 0, falliti: [] };
  const ids = JSON.parse(c.giochi).map(g => g.id);
  // L'elenco delle edizioni cresce nel tempo: si rilegge dopo 180 giorni.
  const { results } = await env.DB.prepare('SELECT id FROM schede WHERE id IN (SELECT value FROM json_each(?)) AND t > ?').bind(JSON.stringify(ids), Date.now() - 180 * GIORNO).all();
  const fatti = new Set([...results.map(r => r.id), ...salta]);
  return leggiPochi(env, ids.filter(id => !fatti.has(id)), id => `geekitems?objecttype=thing&objectid=${id}`, (id, d) => env.DB.prepare('INSERT INTO schede (id, t, dati) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET t = excluded.t, dati = excluded.dati').bind(id, Date.now(), JSON.stringify(leggiScheda(d))));
}
async function aggiornaVersioni(env, u, coppie, salta) {
  // Si leggono solo versioni di giochi della propria collezione.
  const c = await env.DB.prepare('SELECT giochi FROM collezioni WHERE utente = ?').bind(u.id).first();
  const miei = new Map(c ? JSON.parse(c.giochi).map(g => [g.id, g.ed?.id]) : []);
  const chieste = new Map();
  for (const [g, v] of coppie) if (miei.has(String(g)) && /^\d{1,9}$/.test(String(v))) chieste.set(String(v), String(g));
  // Le edizioni senza foto si ricontrollano ogni 30 giorni: qualcuno potrebbe averla aggiunta.
  const { results } = await env.DB.prepare(`SELECT id FROM versioni WHERE id IN (SELECT value FROM json_each(?)) AND (t > ? OR (json_extract(dati, '$.sq') <> '' AND dati NOT LIKE '%/pic1657689.%'))`).bind(JSON.stringify([...chieste.keys()]), Date.now() - 30 * GIORNO).all();
  const fatti = new Set([...results.map(r => r.id), ...salta]);
  let da = [...chieste.keys()].filter(v => !fatti.has(v));
  const gruppo = da.slice(0, PER_GIRO * 3);
  const schede = await env.DB.prepare('SELECT id, dati FROM schede WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(gruppo.map(v => chieste.get(v)))).all();
  const note = new Map(schede.results.map(r => [r.id, new Set(JSON.parse(r.dati).v.map(x => x[0]))]));
  const estranee = new Set(gruppo.filter(v => !note.get(chieste.get(v))?.has(v) && miei.get(chieste.get(v)) !== v));
  da = da.filter(v => !estranee.has(v));
  const r = await leggiPochi(env, da, v => `geekitems?objecttype=version&objectid=${v}`, (v, d) => env.DB.prepare('INSERT INTO versioni (id, gioco, t, dati) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET t = excluded.t, dati = excluded.dati').bind(v, chieste.get(v), Date.now(), JSON.stringify(leggiVersione(d))));
  return { ...r, falliti: [...r.falliti, ...estranee] };
}

// Tutto è già JSON nel database: si unisce il testo senza rileggerlo, per restare nei limiti di CPU del piano gratuito.
async function tuttiIDati(env, u) {
  const miei = `SELECT json_extract(j.value, '$.id') FROM collezioni c, json_each(c.giochi) j WHERE c.utente = ?`;
  const [docs, col, edi, mis, sch, ver] = await env.DB.batch([
    env.DB.prepare('SELECT percorso AS id, corpo AS dati FROM documenti WHERE utente = ?').bind(u.id),
    env.DB.prepare('SELECT t, giochi FROM collezioni WHERE utente = ?').bind(u.id),
    env.DB.prepare(`SELECT id, dati FROM edizioni WHERE id IN (${miei})`).bind(u.id),
    env.DB.prepare(`SELECT id, carte AS dati FROM misure WHERE id IN (${miei})`).bind(u.id),
    env.DB.prepare(`SELECT id, dati FROM schede WHERE id IN (${miei})`).bind(u.id),
    env.DB.prepare(`SELECT id, dati FROM versioni WHERE gioco IN (${miei})`).bind(u.id),
  ]);
  const mappa = r => '{' + r.results.map(x => JSON.stringify(x.id) + ':' + x.dati).join(',') + '}';
  const c = col.results[0];
  return `{"documenti":${mappa(docs)},"collezione":${c ? `{"t":${Number(c.t)},"giochi":${c.giochi}}` : 'null'},"edizioni":${mappa(edi)},"misure":${mappa(mis)},"schede":${mappa(sch)},"versioni":${mappa(ver)}}`;
}

/* ---------- richieste ---------- */
async function gestisci(req, env, url) {
  const via = req.method + ' ' + url.pathname;
  if (req.method !== 'GET' && req.headers.get('origin') !== url.origin) throw new Errore(403, 'origine', 'Richiesta rifiutata.');
  await prepara(env);
  const ip = (await sha('ip:' + (req.headers.get('cf-connecting-ip') || 'locale') + ':' + (env.CODICE_SETUP || 'sale'))).slice(0, 32); // mai l'indirizzo in chiaro

  if (via === 'GET /api/stato') {
    const u = await chi(req, env);
    const primo = !u && !(await env.DB.prepare('SELECT 1 FROM utenti LIMIT 1').first());
    return json({ utente: u && pubblico(u), primo, iscrizioni: u ? undefined : await iscrizioni(env), recupero: u ? !!(await env.DB.prepare('SELECT 1 FROM recuperi WHERE utente = ?').bind(u.id).first()) : undefined, codice: !!env.CODICE_SETUP, token: !!u && !!env.BGG_TOKEN });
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
  if (via === 'POST /api/registra') {
    const d = await corpo(req);
    if (d.sito) return json({ ok: true, codice: nuovoCodice() }); // campo nascosto: lo riempiono solo i bot
    const nome = vNome(d.nome), chiave = vChiave(d.chiave), stato = await iscrizioni(env);
    if (RISERVATI.has(nome)) throw new Errore(409, 'esiste', 'Questo nome utente non è disponibile.');
    if (stato !== 'aperte') throw new Errore(403, 'iscrizioni', stato === 'piene' ? 'I posti sono finiti. Riprova più avanti.' : 'Le iscrizioni sono chiuse al momento.');
    await limita(env, 'registra-prova|' + ip, 30, GIORNO, 'Troppi tentativi da questa rete. Riprova domani.');
    if (await env.DB.prepare('SELECT 1 FROM utenti WHERE nome = ?').bind(nome).first()) throw new Errore(409, 'esiste', 'Questo nome utente esiste già: scegline un altro.');
    await limita(env, 'registra|' + ip, 5, GIORNO, 'Troppi account creati da questa rete. Riprova domani.');
    await limita(env, 'registra|tutti', 60, GIORNO, 'Oggi ci sono già state molte iscrizioni. Riprova domani.');
    const sale = casuale(), id = crypto.randomUUID(), codice = nuovoCodice();
    const r = await env.DB.prepare('INSERT INTO utenti (id, nome, sale, hash, creato) VALUES (?, ?, ?, ?, ?) ON CONFLICT(nome) DO NOTHING').bind(id, nome, sale, await sha(sale + ':' + chiave), Date.now()).run();
    if (!r.meta.changes) throw new Errore(409, 'esiste', 'Questo nome utente esiste già: scegline un altro.');
    await (await salvaCodice(env, id, codice)).run();
    return json({ ok: true, codice }, 200, await apriSessione(env, id));
  }
  if (via === 'POST /api/recupera') {
    const d = await corpo(req), nome = vNome(d.nome), chiave = vChiave(d.chiave), k = ['recupera|' + nome + '|' + ip];
    await limita(env, 'accessi|' + ip, 60, BLOCCO, 'Troppi tentativi. Riprova tra 15 minuti.');
    await controllaTentativi(env, k);
    const u = await env.DB.prepare('SELECT u.id, r.hash FROM utenti u JOIN recuperi r ON r.utente = u.id WHERE u.nome = ?').bind(nome).first();
    const ok = await uguali(await improntaCodice(d.codice), u?.hash || 'x');
    if (!u || !ok) { await segnaTentativo(env, k); throw new Errore(403, 'codice', 'Nome utente o codice di recupero sbagliati.'); }
    const sale = casuale(), codice = nuovoCodice(); // il codice vale una volta: se ne crea subito un altro
    await env.DB.batch([
      env.DB.prepare('UPDATE utenti SET sale = ?, hash = ?, provvisoria = 0 WHERE id = ?').bind(sale, await sha(sale + ':' + chiave), u.id),
      env.DB.prepare('DELETE FROM sessioni WHERE utente = ?').bind(u.id),
      await salvaCodice(env, u.id, codice),
    ]);
    return json({ ok: true, codice }, 200, await apriSessione(env, u.id));
  }
  if (via === 'POST /api/entra') {
    await limita(env, 'accessi|' + ip, 60, BLOCCO, 'Troppi tentativi. Riprova tra 15 minuti.');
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

  if (via === 'POST /api/codice' || via === 'DELETE /api/account') { // entrambe chiedono di nuovo la password
    const d = await corpo(req), k = ['cambio|' + u.id];
    await controllaTentativi(env, k);
    if (!(await uguali(await sha(u.sale + ':' + vChiave(d.chiave)), u.hash))) { await segnaTentativo(env, k); throw new Errore(403, 'credenziali', 'La password non è giusta.'); }
    if (via === 'POST /api/codice') { const codice = nuovoCodice(); await (await salvaCodice(env, u.id, codice)).run(); return json({ codice }); }
    if (u.admin) throw new Errore(400, 'admin', 'L\'account amministratore non si può eliminare da qui.');
    await cancellaUtente(env, u.id);
    return json({ ok: true }, 200, { 'set-cookie': biscotto('', 0) });
  }

  if (via === 'GET /api/dati') return new Response(await tuttiIDati(env, u), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  if (via === 'PUT /api/documenti') { // più documenti in una volta, per le azioni su molti giochi
    const l = (await corpo(req)).docs;
    if (!Array.isArray(l) || !l.length || l.length > 300 || !l.every(x => PERCORSO.test(x?.p) && (x.v === null || (typeof x.v === 'object' && !Array.isArray(x.v) && JSON.stringify(x.v).length <= 60000)))) throw new Errore(400, 'formato', 'Dati non validi.');
    const metti = l.filter(x => x.v), via = l.filter(x => !x.v).map(x => x.p);
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM documenti WHERE utente = ?').bind(u.id).first();
    if (metti.length && n.n + metti.length > 6000) throw new Errore(409, 'pieno', 'Archivio pieno.');
    await env.DB.batch([
      env.DB.prepare("INSERT INTO documenti (utente, percorso, corpo) SELECT ?1, json_extract(value, '$.p'), json_extract(value, '$.v') FROM json_each(?2) WHERE true ON CONFLICT(utente, percorso) DO UPDATE SET corpo = excluded.corpo").bind(u.id, JSON.stringify(metti)),
      env.DB.prepare('DELETE FROM documenti WHERE utente = ? AND percorso IN (SELECT value FROM json_each(?))').bind(u.id, JSON.stringify(via)),
    ]);
    return json({ ok: true });
  }
  if (url.pathname === '/api/documento') {
    const p = url.searchParams.get('p') || '';
    if (!PERCORSO.test(p)) throw new Errore(400, 'percorso', 'Percorso non valido.');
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
  if (via === 'GET /api/cerca') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
    if (q.length < 2) throw new Errore(400, 'corto', 'Scrivi almeno due lettere.');
    await limita(env, 'cerca|' + u.id, 60, 10 * 60e3, 'Troppe ricerche di fila. Riprova tra qualche minuto.');
    return json(await cercaGiochi(env, q));
  }
  if (via === 'POST /api/bgg/copertine') {
    const ids = [...new Set((await corpo(req)).ids)].map(String);
    if (!ids.length || ids.length > 25 || !ids.every(x => /^[1-9]\d{0,8}$/.test(x))) throw new Errore(400, 'id', 'Giochi non validi.');
    await limita(env, 'copertine|' + u.id, 200, 10 * 60e3, 'Troppe ricerche di fila. Riprova tra qualche minuto.');
    return json(await copertineRicerca(env, ids));
  }
  if (via === 'POST /api/gioco' || via === 'DELETE /api/gioco') {
    const id = String((await corpo(req)).id || '');
    if (!/^[1-9]\d{0,8}$/.test(id)) throw new Errore(400, 'id', 'Gioco non valido.');
    if (via.startsWith('DELETE')) { await togliGioco(env, u, id); return json({ ok: true }); }
    await limita(env, 'aggiungi|' + u.id, 120, 60 * 60e3, 'Hai aggiunto molti giochi di fila. Riprova più tardi.');
    return json(await aggiungiGioco(env, u, id));
  }
  if (via === 'PUT /api/bgg') {
    const bgg = String((await corpo(req)).bgg || '').trim();
    if (!/^[\w .-]{1,40}$/.test(bgg)) throw new Errore(400, 'bgg', 'Nome utente BGG non valido.');
    await env.DB.prepare('UPDATE utenti SET bgg = ? WHERE id = ?').bind(bgg, u.id).run();
    return json({ ok: true });
  }
  if (via === 'POST /api/bgg/collezione') return json(await aggiornaCollezione(env, u));
  if (['POST /api/bgg/misure', 'POST /api/bgg/schede', 'POST /api/bgg/versioni'].includes(via)) {
    const d = await corpo(req), salta = (Array.isArray(d.salta) ? d.salta : []).slice(0, 2000).map(String);
    if (via.endsWith('misure')) return json(await aggiornaMisure(env, u, salta));
    if (via.endsWith('schede')) return json(await aggiornaSchede(env, u, salta));
    return json(await aggiornaVersioni(env, u, (Array.isArray(d.coppie) ? d.coppie : []).filter(Array.isArray).slice(0, 2000), salta));
  }
  if (via === 'POST /api/importa') { // file o copia e incolla: vale solo per chi importa
    const d = await corpo(req);
    const g = (Array.isArray(d.g) ? d.g : []).slice(0, 3000).filter(x => /^\d{1,9}$/.test(x?.id) && x.nome).map(x => ({ id: String(x.id), nome: String(x.nome).slice(0, 200), ...(vEdizione(x.ed) && { ed: vEdizione(x.ed) }), ...(Array.isArray(x.carte) && { nota: String(x.nota || '').slice(0, 200),
      carte: x.carte.slice(0, 60).map(c => ({ nome: String(c?.nome || '').slice(0, 120), n: +c?.n || 0, w: +c?.w || 0, h: +c?.h || 0 })) }) }));
    if (!g.length) throw new Errore(400, 'vuota', 'Nessun gioco valido nei dati.');
    // I file non contengono le carte: si tengono quelle già importate.
    const prima = await env.DB.prepare('SELECT giochi FROM collezioni WHERE utente = ?').bind(u.id).first();
    const vecchi = new Map(prima ? JSON.parse(prima.giochi).map(x => [x.id, x]) : []);
    const nelFile = new Set(g.map(x => x.id));
    for (const v of vecchi.values()) if (v.agg && !nelFile.has(v.id)) g.push(v); // aggiunti uno per uno: restano
    for (const x of g) { const v = vecchi.get(x.id); if (!x.carte && v?.carte) { x.carte = v.carte; x.nota = v.nota; } if (!x.ed && v?.ed) x.ed = v.ed; }
    await env.DB.prepare('INSERT INTO collezioni (utente, t, giochi) VALUES (?, ?, ?) ON CONFLICT(utente) DO UPDATE SET t = excluded.t, giochi = excluded.giochi').bind(u.id, Date.now(), JSON.stringify(g)).run();
    return json({ ok: true });
  }

  if (url.pathname.startsWith('/api/utenti')) {
    if (!u.admin) throw new Errore(403, 'admin', 'Solo l\'amministratore può gestire gli account.');
    if (via === 'GET /api/utenti') {
      const { results } = await env.DB.prepare('SELECT nome, admin, provvisoria, bgg, creato FROM utenti ORDER BY admin DESC, creato DESC LIMIT 500').all();
      const i = await env.DB.prepare("SELECT valore FROM impostazioni WHERE chiave = 'iscrizioni'").first();
      return json({ utenti: results, aperte: i?.valore !== 'chiuse', massimo: MAX_UTENTI });
    }
    const d = await corpo(req);
    if (via === 'PUT /api/utenti/iscrizioni') {
      await env.DB.prepare("INSERT INTO impostazioni (chiave, valore) VALUES ('iscrizioni', ?) ON CONFLICT(chiave) DO UPDATE SET valore = excluded.valore").bind(d.aperte ? 'aperte' : 'chiuse').run();
      return json({ ok: true });
    }
    const nome = vNome(d.nome);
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
      await cancellaUtente(env, altro.id);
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
