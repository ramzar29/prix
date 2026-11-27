// Épicerie : transformer le texte d'une capture Flipp en articles + comparer avec les semaines passées.
// Fonctions « pures » (sans affichage) pour pouvoir les tester facilement.

/** « Légumes Géant-Vert » -> « legumes geant vert » (sans accents, sans ponctuation). */
export const cle = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

const PETITS_MOTS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'et', 'a', 'au', 'aux', 'en', 'sans', 'avec',
  'pour', 'par', 'sur', 'un', 'une', 'ou']);
const IGNORES = new Set([...PETITS_MOTS, 'prix', 'format', 'paquet', 'paq', 'emballage', 'choix', 'assortis', 'assorties',
  'variete', 'varietes', 'g', 'kg', 'ml', 'lb', 'unite', 'unites', 'bio', 'frais', 'fraiche', 'fraiches']);

/** Mot principal d'un article : « BEURRE COMPLIMENTS » -> « beurre », « Bleuets » -> « bleuet ». */
export function motCle(nom) {
  for (const t of cle(nom).split(' ')) {
    if (t.length < 3 || /^\d/.test(t) || IGNORES.has(t)) continue;
    return t.length > 4 ? t.replace(/[sx]$/, '') : t;
  }
  return cle(nom);
}

/** Lundi de la semaine (date locale) au format AAAA-MM-JJ : sert à regrouper une liste. */
export function semaineDe(d = new Date()) {
  const j = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  j.setDate(j.getDate() - ((j.getDay() + 6) % 7));
  return j.getFullYear() + '-' + String(j.getMonth() + 1).padStart(2, '0') + '-' + String(j.getDate()).padStart(2, '0');
}

// ------------------------------------------------------------------ lecture de la capture

const majuscules = t => {
  const lettres = t.match(/\p{L}/gu) || [];
  if (lettres.length < 2) return false;
  return lettres.filter(c => c === c.toUpperCase() && c !== c.toLowerCase()).length / lettres.length >= 0.8;
};
const ressemblePrix = t => /\d[,.]\d{2}|\d\s*¢|\$|revient|achat|carte|pour\s+\d/i.test(t);

/** « AILES DE POULET, LANIÈRES, BU… » -> « Ailes de Poulet, Lanières, Bu ». */
export function nettoyerNom(nom) {
  const s = String(nom).replace(/(\.{2,}|…)+\s*$/, '').replace(/[\s,;:-]+$/, '').replace(/\s+/g, ' ').trim();
  return s.toLowerCase().split(' ').map((m, i) => (i > 0 && PETITS_MOTS.has(cle(m))) ? m
    : m.charAt(0).toUpperCase() + m.slice(1)).join(' ');
}

/** Prix pour 1 unité tiré des lignes sous le nom (null si Flipp ne l'affiche pas en entier). */
export function prixDe(info) {
  const t = String(info).replace(/\s+/g, ' ');
  const nombre = s => Math.round(parseFloat(s.replace(',', '.')) * 100) / 100;
  let m = t.match(/revient\s*[àa]\s*(\d+[,.]\d{2})/i);
  if (m) return nombre(m[1]);
  m = t.match(/(\d{1,2})\s*(?:\/|pour)\s*(\d+[,.]\d{2})/i);
  if (m && +m[1] >= 2) return Math.round(nombre(m[2]) / +m[1] * 100) / 100;
  m = t.match(/(\d+[,.]\d{2})/);
  if (m) return nombre(m[1]);
  m = t.match(/(\d{2,3})\s*¢/);
  if (m) return +m[1] / 100;
  return null;
}

/**
 * Transforme le résultat de lireImage() en articles { magasin, article, prix, texte }.
 * magasinDepart : magasin en cours si la capture commence au milieu d'une liste (en-tête hors de l'écran).
 */
export function analyserCapture({ hauteur, colonne, entetes }, magasinDepart = '') {
  // On ignore la barre d'état du téléphone (haut) et les boutons de navigation (bas).
  const dansEcran = y => y > hauteur * 0.05 && y < hauteur * 0.94;
  const evenements = [
    ...entetes.filter(e => dansEcran(e.y)).map(e => ({ type: 'magasin', y: e.y,
      nom: /^ma\s+liste$/i.test(e.nom) ? '' : e.nom.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+]+$/gu, '') })),
    ...colonne.filter(l => dansEcran(l.y) && !/^\W*ajouter\s+u/i.test(l.texte))
      // Petits signes parasites en début/fin de ligne (« _ BEURRE », « ; Avec carte »).
      .map(l => ({ type: 'texte', y: l.y, texte: l.texte.replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s+[^\p{L}\p{N}$¢….+]{1,2}$/u, '').trim() }))
      .filter(l => l.texte)
  ];
  evenements.sort((a, b) => a.y - b.y);

  const articles = [];
  let magasin = magasinDepart, cour = null;
  const terminer = () => {
    if (cour) {
      const article = nettoyerNom(cour.nom.join(' '));
      const texte = cour.info.join(' ').replace(/\s+/g, ' ').trim();
      if (cle(article).length >= 2) articles.push({ magasin, article, prix: prixDe(texte), texte: texte.slice(0, 150) });
    }
    cour = null;
  };
  for (const e of evenements) {
    if (e.type === 'magasin') { terminer(); magasin = e.nom; continue; }
    const t = e.texte;
    if (/^jusqu/i.test(t)) { terminer(); continue; }
    if (/^qt[eé]/i.test(t)) continue;
    const nom = majuscules(t) && !ressemblePrix(t);
    if (!cour) { if (/\p{L}{2}/u.test(t) && !ressemblePrix(t)) cour = { nom: [t], info: [] }; continue; }
    if (nom && cour.info.length) { terminer(); cour = { nom: [t], info: [] }; continue; }
    if (nom) cour.nom.push(t); else cour.info.push(t);
  }
  terminer();
  return articles;
}

/** Ajoute de nouveaux articles à la liste sans doublon (même magasin + même nom). */
export function fusionner(liste, nouveaux) {
  const res = liste.map(l => ({ ...l }));
  for (const n of nouveaux) {
    const existant = res.find(l => cle(l.magasin) === cle(n.magasin) && cle(l.article) === cle(n.article));
    if (!existant) res.push({ ...n });
    else if (!(existant.prix > 0) && n.prix > 0) existant.prix = n.prix;
  }
  return res;
}

// ------------------------------------------------------------------ comparaison

const paire = (a, b) => cle(a) + '|' + cle(b);
export function ensembleExclusions(exclusions = []) {
  const s = new Set();
  exclusions.forEach(x => { s.add(paire(x.a, x.b)); s.add(paire(x.b, x.a)); });
  return s;
}

/** Achats passés (autres semaines) du même article. Les plus récents d'abord. */
export function historiqueDe(article, epicerie, exclusions, semaine) {
  const mot = motCle(article);
  return epicerie
    .filter(r => r.prix > 0 && r.semaine !== semaine && motCle(r.article) === mot && !exclusions.has(paire(article, r.article)))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

/** Résultat de « Vérifier » : { trouves: [{ ligne, derniere, meilleur, pct }], sansHistorique: [ligne] }. */
export function comparer(lignes, epicerie, exclusionsBrutes, semaine) {
  const exclusions = ensembleExclusions(exclusionsBrutes);
  const trouves = [], sansHistorique = [];
  for (const ligne of lignes) {
    if (!(ligne.prix > 0)) continue;
    const hist = historiqueDe(ligne.article, epicerie, exclusions, semaine);
    if (!hist.length) { sansHistorique.push(ligne); continue; }
    const derniere = hist[0];
    const meilleur = hist.reduce((m, r) => (r.prix < m.prix ? r : m), hist[0]);
    trouves.push({ ligne, derniere, meilleur, pct: Math.round((ligne.prix - derniere.prix) / derniere.prix * 100) });
  }
  return { trouves, sansHistorique };
}

/** Recherche : tous les mots tapés doivent se trouver dans le nom de l'article. */
export function rechercher(epicerie, texte) {
  const mots = cle(texte).split(' ').filter(Boolean).map(m => m.length > 4 ? m.replace(/[sx]$/, '') : m);
  if (!mots.length) return [];
  return epicerie.filter(r => { const c = cle(r.article); return mots.every(m => c.includes(m)); })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

/** Pour l'écran Recherche vide : un résumé par mot principal (les plus achetés d'abord). */
export function groupes(epicerie) {
  const g = new Map();
  for (const r of epicerie) {
    const k = motCle(r.article);
    const o = g.get(k) || { mot: k, nom: r.article, nombre: 0, dernier: r };
    o.nombre++;
    if (String(r.date) > String(o.dernier.date)) { o.dernier = r; }
    g.set(k, o);
  }
  return [...g.values()].sort((a, b) => b.nombre - a.nombre || a.mot.localeCompare(b.mot));
}
