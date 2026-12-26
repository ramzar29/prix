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
  // « Comment ça marche » à chaque ouverture (case « Afficher à l'ouverture »)
  get aideOuverture() { return lireLS('aideOuverture', true) !== false; },
  set aideOuverture(v) { ecrireLS('aideOuverture', !!v); },
  // Fenêtre « Installer l'app sur le bureau » déjà montrée une fois sur ce téléphone
  get installProposee() { return lireLS('installProposee', false) === true; },
  set installProposee(v) { ecrireLS('installProposee', !!v); },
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

// Feuille occupée par un autre traitement (verrou du script) : rien n'a été fait, on réessaie une fois.
const estOccupe = m => /verrouillage|lock timeout/i.test(String(m || ''));

export async function appeler(action, donnees = {}, api = config.api, jeton = config.jeton, options = {}) {
  try {
    return await appelerUneFois(action, donnees, api, jeton, options);
  } catch (e) {
    if (!estOccupe(e && e.message)) throw e;
    await new Promise(r => setTimeout(r, 5000));
    try { return await appelerUneFois(action, donnees, api, jeton, options); }
    catch (e2) { throw estOccupe(e2 && e2.message) ? new Error('serveur-occupe') : e2; }
  }
}

async function appelerUneFois(action, donnees, api, jeton, options) {
  if (!api || !jeton) throw new Error('non-configure');
  // Délai maximum : un site qui ne répond pas ne doit pas laisser l'app attendre sans fin.
  const arret = new AbortController();
  const minuterie = setTimeout(() => arret.abort(), action === 'chercher' ? 90000 : 60000);
  let rep, json;
  try {
    rep = await fetch(api, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ jeton, action, ...donnees }),
      redirect: 'follow', signal: arret.signal, ...options
    });
    if (!rep.ok) throw new Error('HTTP ' + rep.status);
    json = await rep.json();
  } catch (e) {
    if (arret.signal.aborted) throw new Error('delai-depasse');
    throw e;
  } finally { clearTimeout(minuterie); }
  if (!json.ok) throw new Error(json.erreur || 'erreur-serveur');
  return json;
}

// ---- Liens (le code reste dans le # : jamais envoyé à GitHub)
//   https://…/prix/#invite=<base64 { u, j }>  -> rejoindre MA liste (jeton de la liste)
//   https://…/prix/#creer=<base64 { u, c }>   -> « Partager l'app » : créer sa propre liste (code de partage)
const encoder = o => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const adresseApp = () => location.origin + location.pathname.replace(/index\.html$/, '');

export function lienInvitation() { return adresseApp() + '#invite=' + encoder({ u: config.api, j: config.jeton }); }
export function lienPartageApp(code) { return adresseApp() + '#creer=' + encoder({ u: config.api, c: code }); }
//   https://…/prix/#item=<base64 { u, c }>    -> item commun (code de l'item seulement : aucun accès au reste de la liste)
export function lienItem(code) { return adresseApp() + '#item=' + encoder({ u: config.api, c: code }); }

function lireLien(hash, cle, champ) {
  const m = String(hash || '').match(new RegExp(cle + '=([A-Za-z0-9_-]+)'));
  if (!m) return null;
  try {
    const b = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const o = JSON.parse(decodeURIComponent(escape(atob(b + '==='.slice((b.length + 3) % 4)))));
    if (typeof o.u === 'string' && /^https:\/\/script\.google(usercontent)?\.com\//.test(o.u) && typeof o[champ] === 'string') return o;
  } catch { /* lien abîmé */ }
  return null;
}
export const lireInvitation = hash => lireLien(hash, 'invite', 'j');
export const lireCreation = hash => lireLien(hash, 'creer', 'c');
export const lireItem = hash => lireLien(hash, 'item', 'c');

/** Premier lien http(s) trouvé dans un texte partagé (Amazon partage « Regarde ça… https://a.co/d/… »). */
export function extraireLien(...textes) {
  for (const t of textes) {
    const m = String(t || '').match(/https?:\/\/[^\s<>"]+/i);
    if (m) return m[0].replace(/[).,;]+$/, '');
  }
  return null;
}
