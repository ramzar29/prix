// Lecture du texte d'une capture d'écran Flipp, directement sur le téléphone (Tesseract.js, en français).
// La bibliothèque est téléchargée seulement la première fois qu'on lit une capture.
//
// Deux passages :
//   1. la colonne du texte des articles seule (sans les images de produits qui faussent la lecture des gros prix) ;
//   2. l'image entière, seulement pour trouver les en-têtes de magasin (« IGA … Ajouter un article »).

const SCRIPT = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
// Colonne du texte dans Flipp : entre l'image du produit (à gauche) et le bouton « Qté » (à droite), en % de la largeur.
const COLONNE = [0.30, 0.81];
let chargementScript = null;
let travailleur = null;

function chargerScript() {
  if (window.Tesseract) return Promise.resolve();
  if (!chargementScript) {
    chargementScript = new Promise((ok, echec) => {
      const s = document.createElement('script');
      s.src = SCRIPT;
      s.onload = ok;
      s.onerror = () => { chargementScript = null; echec(new Error('lecteur-indisponible')); };
      document.head.append(s);
    });
  }
  return chargementScript;
}

const lignesDe = data => (data.lines || []).map(l => ({
  texte: String(l.text || '').replace(/\s+/g, ' ').trim(),
  y: (l.bbox.y0 + l.bbox.y1) / 2,
  mots: (l.words || []).map(m => ({ texte: m.text, x0: m.bbox.x0, x1: m.bbox.x1 }))
})).filter(l => l.texte);

/**
 * Lit une image (File/Blob). Renvoie { largeur, hauteur, colonne: [{ texte, y }], entetes: [{ nom, y }] }.
 * progres(p) reçoit un nombre entre 0 et 1.
 */
export async function lireImage(image, progres = () => {}) {
  await chargerScript();
  let etape = 0;
  if (!travailleur) {
    travailleur = await window.Tesseract.createWorker('fra', 1, {
      logger: m => { if (m.status === 'recognizing text') progres((etape + m.progress) / 2); }
    });
  }
  const bmp = await createImageBitmap(image);
  const largeur = bmp.width, hauteur = bmp.height;

  // 1. Colonne du texte des articles.
  const x0 = Math.round(largeur * COLONNE[0]), l = Math.round(largeur * (COLONNE[1] - COLONNE[0]));
  const toile = document.createElement('canvas');
  toile.width = l; toile.height = hauteur;
  const g = toile.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, l, hauteur);
  g.drawImage(bmp, x0, 0, l, hauteur, 0, 0, l, hauteur);
  bmp.close && bmp.close();
  const colonne = lignesDe((await travailleur.recognize(toile)).data).map(({ texte, y }) => ({ texte, y }));

  // 2. Image entière : en-têtes de magasin.
  etape = 1;
  const entetes = [];
  for (const ligne of lignesDe((await travailleur.recognize(image)).data)) {
    if (!/ajouter\s+u/i.test(ligne.texte)) continue;
    const nom = ligne.mots.filter(m => m.x1 < largeur * 0.5).map(m => m.texte).join(' ').trim();
    entetes.push({ nom, y: ligne.y });
  }
  progres(1);
  return { largeur, hauteur, colonne, entetes };
}
