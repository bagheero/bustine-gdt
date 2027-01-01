// Sceglie quale set di carte (edizione) usare per un gioco.
// BGG descrive i set solo con un nome e una nota liberi: si abbina in automatico
// solo se quei testi corrispondono chiaramente all'edizione che possiedi.

const pulisci = s => ' ' + String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
const LINGUE = {
  italian: ['italian', 'italiano', 'italiana', 'ita'], english: ['english', 'inglese', 'eng'], german: ['german', 'deutsch', 'tedesco', 'tedesca'],
  french: ['french', 'francais', 'francese'], spanish: ['spanish', 'espanol', 'spagnolo', 'spagnola'], polish: ['polish', 'polski', 'polacco'],
  portuguese: ['portuguese', 'portoghese', 'brazilian'], dutch: ['dutch', 'olandese'], russian: ['russian', 'russo'], czech: ['czech'], hungarian: ['hungarian'],
  chinese: ['chinese', 'cinese'], japanese: ['japanese', 'giapponese'], korean: ['korean', 'coreano'], greek: ['greek'], swedish: ['swedish'], ukrainian: ['ukrainian'],
};
const GENERICHE = new Set('edition edizione ed version versione the la il lo le gli di and of set card cards carte game games base core standard sleeve sleeves first printing multilingual a in for with'.split(' '));
const lingueIn = t => Object.keys(LINGUE).filter(l => LINGUE[l].some(p => t.includes(' ' + p + ' ')));
const ordinale = t => /\b(2nd|second|seconda|2e)\b/.test(t) ? 2 : /\b(3rd|third|terza)\b/.test(t) ? 3 : /\b(4th|fourth|quarta)\b/.test(t) ? 4 : /\b(1st|first|prima)\b/.test(t) ? 1 : 0;

export function punti(set, ed, gioco) {
  const t = pulisci(set.nome + ' ' + (set.note || ''));
  if (!t.trim()) return 0;
  let p = 0;
  const mie = lingueIn(pulisci(ed.lingua)), sue = lingueIn(t);
  if (mie.length && sue.length) { if (!sue.some(l => mie.includes(l))) return -9; p += 3; }
  const o = ordinale(pulisci(ed.nome)), os = ordinale(t);
  if (o && os) { if (o !== os) return -9; p += 4; }
  if (ed.anno && t.includes(' ' + ed.anno + ' ')) p += 4;
  if (String(ed.editore || '').split(/[,;|]/).some(e => pulisci(e).trim().length > 2 && t.includes(pulisci(e)))) p += 3;
  const delGioco = new Set(pulisci(gioco).trim().split(' ')), escluse = new Set(Object.values(LINGUE).flat());
  const parole = new Set(pulisci(ed.nome).trim().split(' ').filter(w => w.length > 2 && !GENERICHE.has(w) && !delGioco.has(w) && !escluse.has(w) && !/^\d+$/.test(w) && !ordinale(' ' + w + ' ')));
  return p + Math.min(6, 2 * [...parole].filter(w => t.includes(' ' + w + ' ')).length);
}

const impronta = s => s.carte.map(c => [c.n, Math.min(c.w, c.h), Math.max(c.w, c.h)].join('x')).sort().join('|');

// Restituisce { base, extra, set, come }: come = 'unica' | 'uguali' | 'scelta' | 'auto' | 'manca'
export function risolvi(g, scelta) {
  const tutti = g.set || [], base = tutti.filter(s => !s.extra), extra = tutti.filter(s => s.extra);
  const r = (set, come) => ({ base, extra, set, come });
  const mia = scelta?.set && base.find(s => s.id === scelta.set);
  if (mia) return r(mia, 'scelta');
  if (!base.length) return r(null, 'nessuna');
  if (base.length === 1) return r(base[0], 'unica');
  if (new Set(base.map(impronta)).size === 1) return r(base[0], 'uguali');
  if (g.ed) {
    const c = base.map(s => [punti(s, g.ed, g.nome), s]).sort((a, b) => b[0] - a[0]);
    if (c[0][0] >= 3 && c[0][0] - c[1][0] >= 2) return r(c[0][1], 'auto');
  }
  return r(null, 'manca');
}

/* ---------- versioni BGG (per copertina e nome dell'edizione) ---------- */
export const linguaDi = nome => lingueIn(pulisci(nome));

// Cerca nell'elenco [[id, nome]] la versione che corrisponde alla copia indicata nella collezione.
export function trovaVersione(elenco, ed) {
  if (!ed || !elenco?.length) return '';
  if (ed.id) return String(ed.id);
  const uguale = ed.nome && elenco.filter(([, n]) => pulisci(n) === pulisci(ed.nome));
  if (uguale?.length === 1) return uguale[0][0];
  const mie = lingueIn(pulisci(ed.lingua));
  let c = mie.length === 1 ? elenco.filter(([, n]) => linguaDi(n).includes(mie[0])) : [];
  if (c.length > 1) {
    const r = c.filter(([, n]) => (ed.anno && pulisci(n).includes(' ' + ed.anno + ' ')) || (ed.editore && pulisci(n).includes(pulisci(ed.editore))));
    if (r.length) c = r;
  }
  return c.length === 1 ? c[0][0] : '';
}
// Prima versione in una certa lingua: serve solo per mostrare una copertina plausibile.
export const perLingua = (elenco, lingua) => (lingua && elenco?.find(([, n]) => linguaDi(n).includes(lingua))?.[0]) || '';
