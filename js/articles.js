// Articles à plusieurs magasins. Le serveur donne une ligne par magasin ; les lignes d'un même article ont le même « groupe ».
// Fonctions « pures » (sans affichage).

const nb = v => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : Number(v);

export const groupeDe = a => a.groupe || a.id;
export const nomMagasin = a => a.magasinNom || a.magasin || 'Magasin';

/** Article sans nom (site bloqué) : « …/pdp/matrix-portable-net-0860604p.html » -> « Matrix portable net ». */
export function nomDuLien(url) {
  let m = String(url || '').replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0].split('/')
    .filter(x => /[a-z]{3,}-/i.test(x)).sort((x, y) => y.length - x.length)[0];
  if (!m) return '';
  try { m = decodeURIComponent(m); } catch { /* lien mal encodé : tel quel */ }
  m = m.replace(/\.[a-z]+$/i, '').split('-').filter(x => x && !/\d{5,}/.test(x)).join(' ');
  return m.charAt(0).toUpperCase() + m.slice(1);
}

/** Un prix compte pour « le meilleur » s'il est en stock et en dollars canadiens. */
const comparable = a => a.dispo !== 'rupture' && (!a.devise || a.devise === 'CAD');

/** Le magasin au meilleur prix (rupture ou autre devise : seulement s'il n'y a rien d'autre). null si aucun prix. */
export function meilleurMagasin(magasins) {
  const avecPrix = magasins.filter(a => nb(a.prix) > 0);
  const bons = avecPrix.filter(comparable);
  return (bons.length ? bons : avecPrix).reduce((m, a) => (!m || nb(a.prix) < nb(m.prix) ? a : m), null);
}

/** Lignes du serveur -> articles. magasins est dans l'ordre d'ajout (= ordre des couleurs). */
export function regrouper(lignes) {
  const g = new Map();
  for (const a of lignes) g.set(groupeDe(a), [...(g.get(groupeDe(a)) || []), a]);
  return [...g].map(([id, magasins]) => {
    magasins.sort((x, y) => String(x.ajouteLe).localeCompare(String(y.ajouteLe)));
    const p = magasins[0];
    return { id, magasins, nom: magasins.map(a => a.nom).find(Boolean) || nomDuLien(p.url) || nomMagasin(p), rappel: p.rappel || '',
      ajoutePar: p.ajoutePar, ajouteLe: p.ajouteLe, meilleur: meilleurMagasin(magasins),
      aVerifier: magasins.filter(a => a.statut === 'a-verifier') };
  });
}
