// Misure delle bustine e prodotti in commercio. Misure in mm.
// "w x h" è la misura scritta sulla confezione; "r" è la misura reale della bustina, quando il produttore la indica.

// [soprannome, larghezza, altezza]: una voce per ogni misura di bustina riconosciuta dal sito
export const FORMATI = [['Mini USA', 41, 63], ['Mini Chimera', 43, 65], ['Mini Euro', 45, 68], ['Sails of Glory', 50, 75], ['Catan', 54, 80], ['North Sea', 54, 86], ['Standard USA', 56, 87], ['USA Chimera', 57.5, 89], ['Euro', 59, 92], ['Space Alert', 61, 103], ['Tarocchi francesi', 61, 112], ['Standard', 63.5, 88], ['7 Wonders', 65, 100], ['Quadrata piccola', 70, 70], ['Lost Cities', 70, 110], ['Tarot', 70, 120], ['Quadrata media', 80, 80], ['Dixit', 80, 120], ['Extra Large', 88, 125]];

const MM = 'https://magicmerchant.it/catalogue/', DM = 'https://www.dadiemattoncini.it/giochi-da-tavolo/bustine-protettive/';
const GG = 'https://www.gamegenic.com/product/matte-board-game-sleeves/', SK = 'https://gameslore.com/acatalog/Games_Sleeve_Kings_Sleeves_300.html';
const SA = 'https://www.magictime.it/catalogo-2662-13-Accessori-tcg-Buste-Protettive-Sapphire-Sleeves.html';
const p = (marca, w, h, pezzi, url, altro) => ({ marca, w, h, pezzi, url, ...altro });

export const PRODOTTI = [
  p('PYN', 41, 63, 100, MM + '100-sleeves-pyn-41x63-bustine-protettive-x-giochi-da-tavolo-47778'),
  p('PYN', 43, 65, 100, MM + '100-sleeves-pyn-43x65-bustine-protettive-x-giochi-da-tavolo-47779'),
  p('PYN', 45, 68, 100, DM + 'pyn-45x68-confezione-da-100-bustine-protettive.html'),
  p('PYN', 50, 75, 100, MM + '100-sleeves-pyn-50x75-bustine-protettive-x-giochi-da-tavolo-47781'),
  p('PYN', 56, 87, 100, MM + '100-sleeves-pyn-56x87-bustine-protettive-x-giochi-da-tavolo-47782'),
  p('PYN', 57.5, 89, 100, MM + '100-sleeves-pyn-575x89-bustine-protettive-x-giochi-da-tavolo-47783'),
  p('PYN', 59, 92, 100, MM + '100-sleeves-pyn-59x92-bustine-protettive-x-giochi-da-tavolo-47784'),
  p('PYN', 61, 112, 100, MM + '100-sleeves-pyn-61x112-bustine-protettive-x-giochi-da-tavolo-47785'),
  p('PYN', 63.5, 88, 100, MM + '100-sleeves-pyn-635x88-bustine-protettive-x-giochi-da-tavolo-47786'),
  p('PYN', 65, 100, 100, MM + '100-sleeves-pyn-65x100-bustine-protettive-x-giochi-da-tavolo-47787'),
  p('PYN', 70, 70, 100, MM + '100-sleeves-pyn-70x70-bustine-protettive-x-giochi-da-tavolo-47789'),
  p('PYN', 70, 120, 100, MM + '100-sleeves-pyn-70x120-bustine-protettive-x-giochi-da-tavolo-47788'),
  p('PYN', 80, 120, 100, DM + 'pyn-80x120-confezione-da-100-bustine-protettive.html'),

  p('Sapphire', 41, 63, 100, SA), p('Sapphire', 56, 87, 100, SA), p('Sapphire', 63.5, 88, 100, SA),
  p('Sapphire', 45, 68, 100, MM + '100-sleeves-sapphire-mini-european-45x68-bustine-protettive-x-giochi-da-tavolo-30687'),
  p('Sapphire', 57.5, 89, 100, 'https://www.magicmerchant.it/catalogue/100-sleeves-sapphire-chimera-usa-575x89-bustine-protettive-x-giochi-da-tavolo-30689/'),
  p('Sapphire', 59, 92, 100, MM + '100-sleeves-sapphire-european-59x92-bustine-protettive-x-giochi-da-tavolo-30684/'),
  p('Sapphire', 52, 52, 100, MM + '100-sleeves-sapphire-ice-52x52-bustine-protettive-x-giochi-da-tavolo-85345'),
  p('Sapphire', 60, 60, 100, MM + '100-sleeves-sapphire-coral-60x60-bustine-protettive-x-giochi-da-tavolo-85344'),
  p('Sapphire', 54, 80, 100), p('Sapphire', 61, 112, 100), p('Sapphire', 65, 100, 100), p('Sapphire', 70, 70, 100),
  p('Sapphire', 70, 110, 100, MM + '100-sleeves-sapphire-lime-70x110-bustine-protettive-x-giochi-da-tavolo-46759'),
  p('Sapphire', 70, 120, 100, MM + '100-sleeves-sapphire-magnum-70x120-bustine-protettive-x-giochi-da-tavolo-33128/'),
  p('Sapphire', 80, 120, 100, MM + '100-sleeves-sapphire-gold-dixit-80x120-bustine-protettive-x-giochi-da-tavolo-30693'),

  p('Gamegenic', 41, 63, 50, GG, { nome: 'Mini American, giallo', r: [44, 67] }),
  p('Gamegenic', 44, 68, 50, GG, { nome: 'Mini European, rubino', r: [46, 71] }),
  p('Gamegenic', 57, 89, 50, GG, { nome: 'Standard American, verde', r: [59, 91] }),
  p('Gamegenic', 59, 92, 50, GG, { nome: 'Standard European, viola', r: [62, 94] }),
  p('Gamegenic', 63.5, 88, 50, GG, { nome: 'Standard Card Game, grigio', r: [66, 91] }),
  p('Gamegenic', 70, 120, 50, GG, { nome: 'Tarot, arancione', r: [73, 122] }),
  p('Gamegenic', 54, 80, 0, GG, { nome: 'Catan, rosso', r: [56, 82] }),
  p('Gamegenic', 65, 100, 0, GG, { nome: '7 Wonders, marrone', r: [67, 103] }),
  p('Gamegenic', 70, 70, 0, GG, { nome: 'Square, blu', r: [73, 73] }),
  p('Gamegenic', 70, 110, 60, GG, { nome: 'Lost Cities, magenta', r: [72, 112] }),
  p('Gamegenic', 80, 80, 0, GG, { nome: 'Big Square, lime', r: [82, 82] }),
  p('Gamegenic', 80, 120, 0, GG, { nome: 'Dixit, sabbia', r: [81, 122] }),

  ...[[41, 63], [43, 65], [45, 68], [50, 75], [52, 52], [56, 87], [59, 92], [63.5, 88], [65, 100], [70, 70], [70, 110], [78, 113], [80, 80], [80, 120]].map(([w, h]) => p('Sleeve Kings', w, h, 110, SK)),
  p('Sleeve Kings', 57, 89, 55, 'https://board-game.co.uk/product/sleeve-kings-55-x-premium-standard-american-card-sleeves-57-x-89mm', { nome: 'Premium' }),

  p('Paladin', 41, 63, 55, 'https://boardanddice.com/product/card-sleeves-galahad-mini-41x63-premium-mini-american/', { nome: 'Galahad', r: [44, 67] }),
  p('Paladin', 45, 68, 55, 'https://boardanddice.com/product-category/card-sleeves', { nome: 'Arthur' }),
  p('Paladin', 54, 80, 55, 'https://boardanddice.com/product-category/card-sleeves', { nome: 'Bedivere' }),
  p('Paladin', 57, 89, 55, 'https://boardanddice.com/product-category/card-sleeves', { nome: 'Gawain' }),
  p('Paladin', 63.5, 89, 55, 'https://boardanddice.com/product-category/card-sleeves', { nome: 'Percival' }),
  p('Paladin', 65, 100, 55, 'https://boardanddice.com/product-category/card-sleeves', { nome: 'Lancelot' }),
  p('Paladin', 80, 120, 55, 'https://boardanddice.com/product-category/card-sleeves', { nome: 'Gaheris' }),

  p('Dragon Shield', 57, 89, 100, 'https://www.miniaturemarket.com/dragon-shield-board-game-sleeves-american-standard-clear-non-glare-100-at-60203.html', { nome: 'American Standard', r: [59.5, 92] }),
];
export const MARCHE = [...new Set(PRODOTTI.map(x => x.marca))];

const lati = (w, h) => [Math.min(w, h), Math.max(w, h)];

// Le bustine reali sono 2-4 mm più grandi della misura scritta: si accetta una carta più larga di 0,5 mm
// o più alta di 1 mm (per esempio 63,5 x 88,8 nella 63,5 x 88). A parità vince la bustina in cui la carta sta comoda.
const entra = (dx, dy) => dx >= -.5 && dy >= -1 && dx <= 3 && dy <= 4;
const scarto = (dx, dy) => [dx, dy].reduce((t, d) => t + (d < 0 ? -3 * d : d), 0);

// Misura di bustina per una carta, come "57.5x89"; se nessuna va bene resta la misura della carta.
export function formato(w, h) {
  const [a, b] = lati(w, h);
  if (!(a > 0)) return '';
  const f = FORMATI.map(([, x, y]) => ({ k: x + 'x' + y, dx: x - a, dy: y - b }))
    .filter(f => entra(f.dx, f.dy))
    .sort((p, q) => scarto(p.dx, p.dy) - scarto(q.dx, q.dy))[0];
  return f ? f.k : a + 'x' + b;
}

// Una bustina va bene se la misura scritta copre la carta (mezzo millimetro di tolleranza)
// oppure se la misura reale lascia almeno 1 mm.
export function adatta(x, w, h) {
  const [a, b] = lati(w, h), [pw, ph] = lati(x.w, x.h), dx = pw - a, dy = ph - b;
  const scritta = entra(dx, dy);
  const [rw, rh] = x.r ? lati(...x.r) : [0, 0];
  const reale = !!x.r && rw - a >= 1 && rh - b >= 1 && rw - a <= 5 && rh - b <= 7;
  return scritta || reale ? { scarto: scarto(dx, dy), giusta: dx < 0 || dy < 0 } : null;
}

// Il prodotto più vicino di ogni marca, con la marca preferita e quelli aggiunti a mano in testa.
export function prodottiPer(w, h, miei = [], preferita = '') {
  const ok = x => { const a = adatta(x, w, h); return a && { ...x, ...a }; };
  const mie = miei.map(x => ok({ ...x, mio: true })).filter(Boolean);
  const scelti = new Map();
  for (const x of PRODOTTI.map(ok).filter(Boolean)) { const v = scelti.get(x.marca); if (!v || x.scarto < v.scarto) scelti.set(x.marca, x); }
  return [...mie, ...scelti.values()].sort((a, b) => (b.marca === preferita) - (a.marca === preferita) || !!b.mio - !!a.mio || a.scarto - b.scarto);
}
export const cercaOnline = x => `https://www.amazon.it/s?k=${encodeURIComponent(`bustine ${x.marca} ${String(x.w).replace('.', ',')}x${x.h}`)}`;
