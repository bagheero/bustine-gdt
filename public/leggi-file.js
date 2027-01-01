// Legge la collezione esportata da BGG (CSV) o la risposta XML della collezione.
// Restituisce { giochi: [{id, nome}], doppie, scartati } oppure lancia un errore spiegabile.

export function righeCsv(testo) {
  testo = testo.replace(/^\ufeff/, '');
  const prima = testo.slice(0, (testo + '\n').search(/[\r\n]/));
  const sep = [',', ';', '\t'].map(s => [s, prima.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const righe = [];
  let riga = [], campo = '', dentro = false;
  for (let i = 0; i < testo.length; i++) {
    const c = testo[i];
    if (dentro) {
      if (c !== '"') campo += c;
      else if (testo[i + 1] === '"') { campo += '"'; i++; }
      else dentro = false;
    } else if (c === '"' && campo === '') dentro = true;
    else if (c === sep) { riga.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && testo[i + 1] === '\n') i++;
      riga.push(campo); campo = '';
      if (riga.some(x => x !== '')) righe.push(riga);
      riga = [];
    } else campo += c;
  }
  riga.push(campo);
  if (riga.some(x => x !== '')) righe.push(riga);
  return righe;
}

function daCsv(testo) {
  const [testa, ...righe] = righeCsv(testo);
  const col = n => (testa || []).findIndex(x => x.trim().toLowerCase() === n);
  const [iId, iNome, iOwn] = [col('objectid'), col('objectname'), col('own')];
  if (iId < 0 || iNome < 0) throw new Error('Questo CSV non è la collezione di BGG: mancano le colonne objectid e objectname.');
  const campo = (r, n) => { const i = col(n), v = i < 0 ? '' : (r[i] || '').trim(); return v === '0' ? '' : v; };
  return righe.map(r => ({ id: (r[iId] || '').trim(), nome: (r[iNome] || '').trim(), own: iOwn < 0 || (r[iOwn] || '').trim() === '1',
    ed: { nome: campo(r, 'version_nickname'), anno: campo(r, 'version_yearpublished'), lingua: campo(r, 'version_languages'), editore: campo(r, 'version_publishers') } }));
}

function daXml(testo) {
  const x = new DOMParser().parseFromString(testo, 'text/xml');
  if (x.querySelector('parsererror')) throw new Error('Il file XML è incompleto o rovinato: scaricalo di nuovo.');
  const nodi = [...x.querySelectorAll('items > item')];
  if (!nodi.length && x.querySelector('message')) throw new Error('BGG stava ancora preparando la collezione: aspetta un minuto e scarica di nuovo il file.');
  const val = (e, s) => [...e.querySelectorAll(s)].map(n => n.getAttribute('value')).filter(Boolean).join(', ');
  return nodi.map(e => {
    const own = e.querySelector('status')?.getAttribute('own');
    return { id: e.getAttribute('objectid') || '', nome: (e.querySelector('name')?.textContent || '').trim(), own: own == null || own === '1',
      ed: { id: e.querySelector('version > item')?.getAttribute('id') || '', nome: val(e, 'version > item > name[type="primary"]'), anno: val(e, 'version > item > yearpublished'), lingua: val(e, 'version > item > link[type="language"]'), editore: val(e, 'version > item > link[type="boardgamepublisher"]') } };
  });
}

export function leggiCollezione(testo) {
  const voci = /^\ufeff?\s*</.test(testo) ? daXml(testo) : daCsv(testo);
  const giochi = new Map();
  let doppie = 0, scartati = 0;
  for (const v of voci) {
    if (!/^\d{1,9}$/.test(v.id) || !v.nome || !v.own) { scartati++; continue; }
    const ed = Object.values(v.ed).some(Boolean) && v.ed;
    if (giochi.has(v.id)) { doppie++; if (ed && !giochi.get(v.id).ed) giochi.get(v.id).ed = ed; continue; } // più copie dello stesso gioco
    giochi.set(v.id, { id: v.id, nome: v.nome.slice(0, 200), ...(ed && { ed }) });
  }
  if (!giochi.size) throw new Error('Nel file non ci sono giochi segnati come posseduti (Own).');
  return { giochi: [...giochi.values()], doppie, scartati };
}

export async function testoDi(file) {
  if (file.size > 20e6) throw new Error('File troppo grande per essere una collezione.');
  const b = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); }
  catch { return new TextDecoder('windows-1252').decode(b); }
}
