// Sceglie quali giochi aggiungere per avanzare meno bustine possibile.
// voci: [{id, n}], posti: bustine libere. A parità di avanzo preferisce più giochi.
export function riempi(voci, posti) {
  posti = Math.floor(posti);
  if (!(posti > 0)) return [];
  const utili = voci.filter(v => v.n > 0 && v.n <= posti);
  const quanti = new Int32Array(posti + 1).fill(-1); // quanti giochi per arrivare esattamente a questa somma
  quanti[0] = 0;
  const presi = utili.map(v => {
    const p = new Uint8Array(posti + 1);
    for (let s = posti; s >= v.n; s--) {
      if (quanti[s - v.n] >= 0 && quanti[s - v.n] + 1 > quanti[s]) { quanti[s] = quanti[s - v.n] + 1; p[s] = 1; }
    }
    return p;
  });
  let s = posti;
  while (quanti[s] < 0) s--;
  const scelti = [];
  for (let i = utili.length - 1; i >= 0; i--) if (presi[i][s]) { scelti.push(utili[i].id); s -= utili[i].n; }
  return scelti;
}
