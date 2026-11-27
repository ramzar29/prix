// Petit graphique en escalier de l'historique des prix (SVG, sans bibliothèque).

const NS = 'http://www.w3.org/2000/svg';
const el = (nom, attrs = {}) => {
  const n = document.createElementNS(NS, nom);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

export function graphique(points, prixActuel) {
  const pts = points.filter(p => p.prix > 0).map(p => ({ t: new Date(p.date).getTime(), prix: p.prix }));
  if (pts.length === 0) return null;
  const maintenant = Date.now();
  if (prixActuel > 0) pts.push({ t: maintenant, prix: prixActuel });
  const L = 320, H = 140, g = 44, d = 10, h = 12, b = 22;
  const t0 = pts[0].t, t1 = Math.max(pts[pts.length - 1].t, t0 + 86400000);
  let min = Math.min(...pts.map(p => p.prix)), max = Math.max(...pts.map(p => p.prix));
  if (max - min < 0.01) { min = min * 0.9; max = max * 1.1; }
  const marge = (max - min) * 0.12; min -= marge; max += marge;
  const x = t => g + (t - t0) / (t1 - t0) * (L - g - d);
  const y = p => h + (1 - (p - min) / (max - min)) * (H - h - b);

  const svg = el('svg', { viewBox: `0 0 ${L} ${H}`, class: 'graphique', role: 'img', 'aria-label': 'Historique du prix' });
  // Lignes de repère (min / max)
  const fmt = v => v.toLocaleString('fr-CA', { maximumFractionDigits: v >= 100 ? 0 : 2 }) + ' $';
  [max - marge, min + marge].forEach(v => {
    svg.append(el('line', { x1: g, x2: L - d, y1: y(v), y2: y(v), class: 'repere' }));
    const tx = el('text', { x: g - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'etiquette' });
    tx.textContent = fmt(v);
    svg.append(tx);
  });
  // Escalier
  let chemin = `M${x(pts[0].t)},${y(pts[0].prix)}`;
  for (let i = 1; i < pts.length; i++) chemin += ` H${x(pts[i].t)} V${y(pts[i].prix)}`;
  svg.append(el('path', { d: chemin, class: 'courbe' }));
  pts.slice(0, prixActuel > 0 ? -1 : undefined).forEach(p => svg.append(el('circle', { cx: x(p.t), cy: y(p.prix), r: 3, class: 'point' })));
  // Dates début / fin
  const date = t => new Date(t).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short' });
  const td = el('text', { x: g, y: H - 6, class: 'etiquette' }); td.textContent = date(t0);
  const tf = el('text', { x: L - d, y: H - 6, 'text-anchor': 'end', class: 'etiquette' }); tf.textContent = date(t1);
  svg.append(td, tf);
  return svg;
}
