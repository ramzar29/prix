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

// ---- Articles semblables (recherche) : « vivoactive 6 » ressemble à « Garmin vívoactive 6 active amoled… »
const VIDES = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'un', 'une', 'et', 'pour', 'avec', 'en', 'au', 'aux', 'sur',
  'the', 'and', 'for', 'with', 'of', 'in', 'on', 'new', 'neuf', 'canada', 'ca', 'com', 'amazon', 'best', 'buy', 'walmart']);
export const motsDe = s => new Set(String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').split(' ').filter(m => m && !VIDES.has(m) && (m.length > 1 || /\d/.test(m))));
const part = (a, b) => { if (!a.size) return 0; let n = 0; for (const m of a) if (b.has(m)) n++; return n / a.size; };

/** Articles de la liste qui ressemblent à la recherche (ou aux titres trouvés), du plus semblable au moins. */
export function semblables(q, titres, articles) {
  const mq = motsDe(q);
  return articles.map(art => {
    const ma = motsDe(art.nom);
    let score = mq.size ? part(mq, ma) : 0;
    for (const t of titres || []) { const mt = motsDe(t); if (mt.size >= 3) score = Math.max(score, part(mt, ma) * 0.95); }
    return { art, score };
  }).filter(x => x.score >= 0.75).sort((x, y) => y.score - x.score).map(x => x.art);
}

const hote = url => (String(url || '').match(/^https?:\/\/([^\/?#]+)/i) || ['', ''])[1].toLowerCase().replace(/^(www|m)\./, '');
/** Ce lien (ou ce magasin) est-il déjà suivi dans cet article ? */
export const dejaSuivi = (art, url) => !!art && art.magasins.some(a => a.url === url || hote(a.url) === hote(url));

/** Lignes du serveur -> articles. magasins est dans l'ordre d'ajout (= ordre des couleurs). */
export function regrouper(lignes) {
  const g = new Map();
  for (const a of lignes) g.set(groupeDe(a), [...(g.get(groupeDe(a)) || []), a]);
  return [...g].map(([id, magasins]) => {
    magasins.sort((x, y) => String(x.ajouteLe).localeCompare(String(y.ajouteLe)));
    const p = magasins[0];
    return { id, magasins, nom: magasins.map(a => a.nom).find(Boolean) || nomDuLien(p.url) || nomMagasin(p), rappel: p.rappel || '',
      ajoutePar: p.ajoutePar, ajouteLe: p.ajouteLe, meilleur: meilleurMagasin(magasins),
      aVerifier: magasins.filter(a => a.statut === 'a-verifier'),
      // Item commun : visible dans d'autres listes ; seule la liste qui l'a créé (proprietaire) le supprime.
      commun: !!p.commun, proprietaire: p.proprietaire !== false, communAvec: p.communAvec || [], lienActif: !!p.lienActif };
  });
}
