// Échanges avec le serveur (Apps Script) + réglages gardés sur le téléphone.

const CLE = 'prix.';
const lireLS = (k, defaut = null) => {
  try { const v = localStorage.getItem(CLE + k); return v === null ? defaut : JSON.parse(v); } catch { return defaut; }
};
const ecrireLS = (k, v) => {
  try { v === null ? localStorage.removeItem(CLE + k) : localStorage.setItem(CLE + k, JSON.stringify(v)); } catch { /* plein */ }
};

export const config = {
  get api() { return lireLS('api'); },
  get jeton() { return lireLS('jeton'); },
  get moi() { return lireLS('moi'); },
  set moi(v) { ecrireLS('moi', v); },
  get filtre() { return lireLS('filtre', 'tous'); },
  set filtre(v) { ecrireLS('filtre', v); },
  get onglet() { return lireLS('onglet', 'articles'); },
  set onglet(v) { ecrireLS('onglet', v); },
  // Liste d'épicerie lue dans les captures : { semaine, enregistree, lignes: [{ magasin, article, prix, texte }] }
  get brouillon() { return lireLS('brouillon'); },
  set brouillon(v) { ecrireLS('brouillon', v); },
  // Rappels de ce téléphone : { endpoint ('' = désactivés), frequence, heure }
  get rappels() { return { endpoint: '', frequence: '7', heure: 18, ...lireLS('rappels', {}) }; },
  set rappels(v) { ecrireLS('rappels', v); },
  enregistrer(api, jeton) { ecrireLS('api', api); ecrireLS('jeton', jeton); },
  oublier() { ['api', 'jeton', 'moi', 'cache', 'attente', 'rappels'].forEach(k => ecrireLS(k, null)); },
  get configure() { return !!(this.api && this.jeton); }
};

export const cache = {
  get() { return lireLS('cache'); },
  set(v) { ecrireLS('cache', v); }
};

// Liens ajoutés hors ligne, envoyés au retour du réseau.
export const attente = {
  get() { return lireLS('attente', []); },
  ajouter(o) { ecrireLS('attente', [...this.get(), o]); },
  retirer(url) { ecrireLS('attente', this.get().filter(o => o.url !== url)); }
};

export async function appeler(action, donnees = {}, api = config.api, jeton = config.jeton, options = {}) {
  if (!api || !jeton) throw new Error('non-configure');
  const rep = await fetch(api, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ jeton, action, ...donnees }),
    redirect: 'follow', ...options
  });
  if (!rep.ok) throw new Error('HTTP ' + rep.status);
  const json = await rep.json();
  if (!json.ok) throw new Error(json.erreur || 'erreur-serveur');
  return json;
}

// ---- Lien d'invitation : https://…/prix/#invite=<base64> (le jeton reste dans le # : jamais envoyé à GitHub)
export function lienInvitation() {
  const code = btoa(unescape(encodeURIComponent(JSON.stringify({ u: config.api, j: config.jeton }))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return location.origin + location.pathname.replace(/index\.html$/, '') + '#invite=' + code;
}

export function lireInvitation(hash) {
  const m = String(hash || '').match(/invite=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try {
    const b = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const o = JSON.parse(decodeURIComponent(escape(atob(b + '==='.slice((b.length + 3) % 4)))));
    if (typeof o.u === 'string' && /^https:\/\/script\.google(usercontent)?\.com\//.test(o.u) && typeof o.j === 'string') return o;
  } catch { /* lien abîmé */ }
  return null;
}

/** Premier lien http(s) trouvé dans un texte partagé (Amazon partage « Regarde ça… https://a.co/d/… »). */
export function extraireLien(...textes) {
  for (const t of textes) {
    const m = String(t || '').match(/https?:\/\/[^\s<>"]+/i);
    if (m) return m[0].replace(/[).,;]+$/, '');
  }
  return null;
}
