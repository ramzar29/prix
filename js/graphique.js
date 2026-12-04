// Graphique en escalier de l'historique des prix (SVG, sans bibliothèque) : une ligne et une couleur par magasin.

const NS = 'http://www.w3.org/2000/svg';
const JOUR = 86400000;
const el = (nom, attrs = {}, texte) => {
  const n = document.createElementNS(NS, nom);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (texte !== undefined) n.textContent = texte;
  return n;
};
const span = (classe, texte = '') => {
  const n = document.createElement('span');
  n.className = classe;
  n.textContent = texte;
  return n;
};

/** Couleur d'un magasin selon son rang d'ajout (--serie-N dans style.css) ; au-delà de 8 : gris. */
export const couleurMagasin = i => i < 8 ? `var(--serie-${i + 1})` : 'var(--doux)';

/**
 * series : [{ nom, points: [{ date, prix }], actuel (prix d'aujourd'hui ou null), vuLe (dernière fois où « actuel » a été vu) }]
 * Pointillé entre vuLe et aujourd'hui : prix pas revérifié depuis. Toucher le graphique : prix à cette date.
 */
export function graphique(series) {
  const maintenant = Date.now();
  const lignes = series.map((s, i) => {
    const pts = s.points.filter(p => p.prix > 0).map(p => ({ t: new Date(p.date).getTime(), prix: p.prix })).sort((a, b) => a.t - b.t);
    const vu = s.vuLe ? Math.max(new Date(s.vuLe).getTime(), pts.length ? pts[pts.length - 1].t : 0) : maintenant;
    return { nom: s.nom, couleur: couleurMagasin(i), pts, actuel: s.actuel > 0 ? s.actuel : null, vu: Math.min(vu, maintenant) };
  }).filter(l => l.pts.length);
  if (!lignes.length) return null;

  const L = 320, H = 150, g = 44, d = 10, h = 12, b = 22;
  const t0 = Math.min(...lignes.map(l => l.pts[0].t));
  const t1 = Math.max(t0 + JOUR, ...lignes.map(l => l.actuel ? maintenant : l.pts[l.pts.length - 1].t));
  const tous = lignes.flatMap(l => [...l.pts.map(p => p.prix), ...(l.actuel ? [l.actuel] : [])]);
  let min = Math.min(...tous), max = Math.max(...tous);
  if (max - min < 0.01) { min *= 0.9; max *= 1.1; }
  const marge = (max - min) * 0.12; min -= marge; max += marge;
  const x = t => g + (t - t0) / (t1 - t0) * (L - g - d);
  const y = p => h + (1 - (p - min) / (max - min)) * (H - h - b);

  const svg = el('svg', { viewBox: `0 0 ${L} ${H}`, class: 'graphique', role: 'img',
    'aria-label': 'Historique du prix' + (lignes.length > 1 ? ' : ' + lignes.map(l => l.nom).join(', ') : '') });
  const fmt = v => v.toLocaleString('fr-CA', { maximumFractionDigits: v >= 100 ? 0 : 2 }) + ' $';
  [max - marge, min + marge].forEach(v => {
    svg.append(el('line', { x1: g, x2: L - d, y1: y(v), y2: y(v), class: 'repere' }),
      el('text', { x: g - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'etiquette' }, fmt(v)));
  });
  for (const l of lignes) {
    const fin = l.pts[l.pts.length - 1];
    const vieux = l.actuel && maintenant - l.vu > JOUR;
    let chemin = `M${x(l.pts[0].t)},${y(l.pts[0].prix)}`;
    l.pts.slice(1).forEach(p => { chemin += ` H${x(p.t)} V${y(p.prix)}`; });
    if (l.actuel) chemin += ` H${x(vieux ? l.vu : maintenant)} V${y(l.actuel)}`;
    svg.append(el('path', { d: chemin, class: 'courbe', style: 'stroke:' + l.couleur }));
    if (vieux) svg.append(el('path', { d: `M${x(l.vu)},${y(l.actuel)} H${x(maintenant)}`, class: 'courbe vieux', style: 'stroke:' + l.couleur }));
    l.pts.forEach(p => svg.append(el('circle', { cx: x(p.t), cy: y(p.prix), r: 3, class: 'point', style: 'fill:' + l.couleur })));
    svg.append(el('circle', { cx: x(l.actuel ? maintenant : fin.t), cy: y(l.actuel || fin.prix), r: 4.5, class: 'point', style: 'fill:' + l.couleur }));
  }
  const date = t => new Date(t).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short' });
  svg.append(el('text', { x: g, y: H - 6, class: 'etiquette' }, date(t0)),
    el('text', { x: L - d, y: H - 6, 'text-anchor': 'end', class: 'etiquette' }, date(t1)));

  // Doigt ou souris sur le graphique : ligne verticale + prix de chaque magasin à cette date.
  const curseur = el('line', { y1: h, y2: H - b, class: 'curseur', visibility: 'hidden' });
  svg.append(curseur);
  const lecture = document.createElement('div');
  lecture.className = 'lecture-graphique';
  lecture.textContent = 'Touche le graphique pour voir les prix à une date.';
  const montrer = e => {
    const r = svg.getBoundingClientRect();
    const px = Math.min(L - d, Math.max(g, (e.clientX - r.left) / r.width * L));
    const t = t0 + (px - g) / (L - g - d) * (t1 - t0);
    curseur.setAttribute('x1', px); curseur.setAttribute('x2', px); curseur.setAttribute('visibility', 'visible');
    lecture.replaceChildren(date(t) + ' :');
    for (const l of lignes) {
      const p = l.pts.filter(q => q.t <= t + 1).pop();
      if (!p) continue;
      const bloc = span('lecture-prix');
      if (lignes.length > 1) {
        const puce = span('puce-magasin');
        puce.style.background = l.couleur;
        bloc.append(puce, l.nom + ' ');
      }
      bloc.append(p.prix.toLocaleString('fr-CA', { style: 'currency', currency: 'CAD' }));
      lecture.append(bloc);
    }
  };
  svg.addEventListener('pointerdown', montrer);
  svg.addEventListener('pointermove', montrer);
  const boite = document.createElement('div');
  boite.append(svg, lecture);
  return boite;
}
