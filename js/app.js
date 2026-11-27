// Suivi de prix — interface.
import { config, cache, attente, appeler, lienInvitation, lireInvitation, extraireLien } from './api.js';
import { graphique } from './graphique.js';

const VERSION_APP = 'Prix · v3';
const racine = document.getElementById('app');

let donnees = cache.get() || { articles: [], historique: {}, utilisateurs: [], heure: null };
let chargement = false;
let erreur = null;
let detailId = null;      // article ouvert
let fenetre = null;       // 'reglages' | null
let partage = null;       // lien reçu par « Partager »
let saisie = '';          // texte de la case « lien » (gardé entre deux affichages)

// ------------------------------------------------------------------ outils

/** Crée un élément. Le texte passe toujours par textContent (jamais du HTML). */
function h(tag, attrs = {}, ...enfants) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const e of enfants.flat()) {
    if (e === null || e === undefined || e === false) continue;
    n.append(e instanceof Node ? e : document.createTextNode(String(e)));
  }
  return n;
}

const argent = v => (v === null || v === undefined || v === '' || isNaN(Number(v))) ? '—'
  : Number(v).toLocaleString('fr-CA', { style: 'currency', currency: 'CAD' });
const nb = v => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : Number(v);
const jour = d => d ? new Date(d).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: new Date(d).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }) : '';
const heure = d => d ? new Date(d).toLocaleString('fr-CA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
/** « 49,99 $ », « 1 234,56 », « $49.99 » -> 49.99 (null si incompris). */
function lirePrix(texte) {
  let s = String(texte || '').replace(/[^\d.,]/g, '');
  const v = s.lastIndexOf(','), p = s.lastIndexOf('.');
  if (v >= 0 && p >= 0) s = v > p ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (v >= 0) s = /,\d{1,2}$/.test(s) ? s.replace(/,(?=\d{1,2}$)/, '.').replace(/,/g, '') : s.replace(/,/g, '');
  const n = Math.round(parseFloat(s) * 100) / 100;
  return n > 0 && n < 1000000 ? n : null;
}
const lienSur = u => /^https:\/\//i.test(String(u || '')) ? u : null;

let minuterieToast;
function toast(texte, duree = 3500) {
  const t = document.getElementById('toast');
  t.textContent = texte;
  t.classList.add('visible');
  clearTimeout(minuterieToast);
  minuterieToast = setTimeout(() => t.classList.remove('visible'), duree);
}

function messageErreur(e) {
  const m = String(e && e.message || e);
  if (m === 'jeton-invalide') return 'Code d\'accès refusé : redemande le lien d\'invitation.';
  if (m === 'lien-invalide') return 'Ce n\'est pas un lien d\'article valide.';
  if (m === 'article-introuvable') return 'Cet article a été supprimé.';
  if (/Failed to fetch|NetworkError|HTTP/.test(m)) return 'Pas de connexion au serveur.';
  return 'Erreur : ' + m;
}

// ------------------------------------------------------------------ données

async function charger() {
  if (!config.configure || chargement) return;
  chargement = true; afficher();
  try {
    await envoyerEnAttente();
    const rep = await appeler('liste');
    donnees = { articles: rep.articles, historique: rep.historique, utilisateurs: rep.utilisateurs, heure: rep.heure };
    cache.set(donnees);
    erreur = null;
  } catch (e) {
    erreur = messageErreur(e);
  } finally {
    chargement = false; afficher();
  }
}

async function envoyerEnAttente() {
  for (const o of attente.get()) {
    await appeler('ajouter', o);
    attente.retirer(o.url);
  }
}

function remplacerArticle(a) {
  const i = donnees.articles.findIndex(x => x.id === a.id);
  if (i >= 0) donnees.articles[i] = a; else donnees.articles.push(a);
  cache.set(donnees);
}

async function ajouter(url, nom = '') {
  const lien = extraireLien(url);
  if (!lien) { toast('Colle d\'abord un lien d\'article (https://…).'); return false; }
  const demande = { url: lien, nom, par: config.moi || '' };
  if (!navigator.onLine) {
    attente.ajouter(demande);
    toast('Hors ligne : le lien sera ajouté au retour du réseau.');
    afficher();
    return true;
  }
  toast('Ajout en cours… lecture du prix', 15000);
  try {
    const rep = await appeler('ajouter', demande);
    remplacerArticle(rep.article);
    const a = rep.article;
    if (rep.doublon) toast('Déjà dans la liste : ' + (a.nom || a.magasin));
    else if (nb(a.prix)) toast('Ajouté : ' + argent(a.prix) + ' — ' + (a.nom || a.magasin).slice(0, 60));
    else toast('Ajouté. Prix à vérifier (le site ne se laisse pas lire automatiquement).', 5000);
    charger();
    return true;
  } catch (e) {
    toast(messageErreur(e), 5000);
    return false;
  } finally { afficher(); }
}

async function action(nom, donneesAction, succes) {
  try {
    const rep = await appeler(nom, donneesAction);
    if (rep.article) remplacerArticle(rep.article);
    if (succes) toast(succes);
    return rep;
  } catch (e) {
    toast(messageErreur(e), 5000);
    return null;
  } finally { afficher(); }
}

// ------------------------------------------------------------------ écrans

function afficher() {
  const y = window.scrollY;
  const avaitFocus = document.activeElement && document.activeElement.id === 'champ-lien';
  racine.replaceChildren();
  if (!config.configure) racine.append(ecranConfiguration());
  else if (!config.moi) racine.append(ecranPrenom());
  else {
    racine.append(ecranPrincipal());
    if (detailId) racine.append(ecranDetail());
    if (fenetre === 'reglages') racine.append(ecranReglages());
  }
  document.body.classList.toggle('bloque', !!(detailId || fenetre));
  window.scrollTo(0, y);
  if (avaitFocus && !detailId && !fenetre) document.getElementById('champ-lien')?.focus();
}

function ecranConfiguration() {
  const champ = h('input', { type: 'url', placeholder: 'Colle ici le lien d\'invitation', autocomplete: 'off' });
  return h('main', { class: 'accueil' },
    h('div', { class: 'logo' }, '$↓'),
    h('h1', {}, 'Suivi de prix'),
    h('p', {}, 'Pour commencer, ouvre le lien d\'invitation que tu as reçu (ou colle-le ci-dessous).'),
    champ,
    h('button', { class: 'principal', onclick: () => {
      const inv = lireInvitation(champ.value);
      if (!inv) { toast('Lien d\'invitation non reconnu.'); return; }
      connecter(inv);
    } }, 'Continuer'));
}

async function connecter(inv) {
  try {
    await appeler('ping', {}, inv.u, inv.j);
    config.enregistrer(inv.u, inv.j);
    toast('Connecté ✓');
    afficher();
    charger();
  } catch (e) {
    toast(messageErreur(e), 5000);
  }
}

function ecranPrenom() {
  const champ = h('input', { type: 'text', placeholder: 'Ton prénom', maxlength: 40, autocomplete: 'given-name' });
  const choisir = async nom => {
    nom = String(nom || '').trim();
    if (!nom) { toast('Écris ton prénom.'); return; }
    config.moi = nom;
    afficher();
    await action('ajouterUtilisateur', { nom });
    if (partage) { const p = partage; partage = null; ajouter(p.url, p.nom); }
  };
  return h('main', { class: 'accueil' },
    h('div', { class: 'logo' }, '$↓'),
    h('h1', {}, 'Qui es-tu ?'),
    h('p', {}, 'Ton prénom sera affiché sur les articles que tu ajoutes.'),
    donnees.utilisateurs.length ? h('div', { class: 'puces' },
      donnees.utilisateurs.map(u => h('button', { class: 'puce', onclick: () => choisir(u) }, u))) : null,
    champ,
    h('button', { class: 'principal', onclick: () => choisir(champ.value) }, 'C\'est moi'));
}

function ecranPrincipal() {
  const champ = h('input', { id: 'champ-lien', type: 'url', inputmode: 'url', placeholder: 'Colle le lien d\'un article', autocomplete: 'off',
    oninput: e => { saisie = e.target.value; },
    onkeydown: e => { if (e.key === 'Enter') valider(); } });
  champ.value = saisie;
  const valider = async () => {
    const valeur = champ.value;
    if (await ajouter(valeur)) { saisie = ''; const c = document.getElementById('champ-lien'); if (c) c.value = ''; }
  };
  const coller = async () => {
    try {
      const t = await navigator.clipboard.readText();
      const l = extraireLien(t);
      if (l) { champ.value = l; valider(); } else toast('Le presse-papiers ne contient pas de lien.');
    } catch { champ.focus(); toast('Appuie longuement dans la case puis « Coller ».'); }
  };

  const filtre = config.filtre;
  const personnes = [...new Set(donnees.articles.map(a => a.ajoutePar).filter(Boolean))].sort();
  const nbAVerifier = donnees.articles.filter(a => a.statut === 'a-verifier').length;
  let liste = [...donnees.articles];
  if (filtre === 'a-verifier') liste = liste.filter(a => a.statut === 'a-verifier');
  else if (filtre !== 'tous') liste = liste.filter(a => a.ajoutePar === filtre);
  liste.sort((a, b) => String(b.ajouteLe).localeCompare(String(a.ajouteLe)));
  const enAttente = attente.get();

  const puce = (valeur, texte) => h('button', { class: 'puce' + (filtre === valeur ? ' active' : ''),
    onclick: () => { config.filtre = valeur; afficher(); } }, texte);

  return h('div', {},
    h('header', { class: 'entete' },
      h('h1', {}, 'Suivi de prix'),
      h('button', { class: 'icone' + (chargement ? ' tourne' : ''), 'aria-label': 'Actualiser', onclick: charger }, '↻'),
      h('button', { class: 'icone', 'aria-label': 'Réglages', onclick: () => { fenetre = 'reglages'; afficher(); } }, '⚙')),
    h('main', { class: 'principal-contenu' },
      h('div', { class: 'ajout' },
        champ,
        h('div', { class: 'ajout-boutons' },
          navigator.clipboard && navigator.clipboard.readText ? h('button', { class: 'secondaire', onclick: coller }, '📋 Coller') : null,
          h('button', { class: 'principal', onclick: valider }, 'Ajouter'))),
      erreur ? h('p', { class: 'alerte' }, erreur) : null,
      h('div', { class: 'puces filtres' },
        puce('tous', 'Tous (' + donnees.articles.length + ')'),
        personnes.map(p => puce(p, p)),
        nbAVerifier ? puce('a-verifier', 'À vérifier (' + nbAVerifier + ')') : null),
      enAttente.map(o => h('div', { class: 'carte attente' }, h('div', { class: 'carte-nom' }, o.url), h('div', { class: 'carte-info' }, 'En attente du réseau…'))),
      liste.length === 0 && !enAttente.length
        ? h('div', { class: 'vide' },
          h('p', {}, donnees.articles.length ? 'Aucun article dans ce filtre.' : 'Aucun article pour l\'instant.'),
          donnees.articles.length ? null : h('p', { class: 'petit' }, 'Astuce : dans Amazon ou Chrome, touche « Partager » puis « Prix » pour ajouter un article directement.'))
        : liste.map(carte),
      h('p', { class: 'pied' }, donnees.heure ? 'Mis à jour ' + heure(donnees.heure) : '')));
}

function variation(a) {
  const p = nb(a.prix), avant = nb(a.prixPrecedent);
  if (p === null || avant === null || avant === p) return null;
  const diff = p - avant, pct = Math.round(diff / avant * 100);
  return h('span', { class: 'variation ' + (diff < 0 ? 'baisse' : 'hausse') },
    (diff < 0 ? '↓ ' : '↑ ') + argent(Math.abs(diff)) + (pct ? ' (' + (pct > 0 ? '+' : '') + pct + ' %)' : ''));
}

function etiquettes(a) {
  return [
    a.statut === 'a-verifier' ? h('span', { class: 'etiquette orange' }, 'À vérifier') : null,
    a.statut === 'nouveau' ? h('span', { class: 'etiquette gris' }, 'En attente') : null,
    a.dispo === 'rupture' ? h('span', { class: 'etiquette rouge' }, 'Rupture') : null
  ];
}

function carte(a) {
  return h('button', { class: 'carte', onclick: () => { detailId = a.id; afficher(); } },
    h('div', { class: 'carte-haut' },
      h('div', { class: 'carte-nom' }, a.nom || a.magasin || a.url),
      h('div', { class: 'carte-prix' }, argent(a.prix))),
    h('div', { class: 'carte-bas' },
      h('span', { class: 'carte-info' }, [a.magasin, a.ajoutePar ? 'ajouté par ' + a.ajoutePar : '', jour(a.ajouteLe)].filter(Boolean).join(' · ')),
      h('span', { class: 'carte-droite' }, etiquettes(a), variation(a))));
}

function ecranDetail() {
  const a = donnees.articles.find(x => x.id === detailId);
  if (!a) { detailId = null; return h('span'); }
  const fermer = () => { detailId = null; afficher(); };
  const hist = (donnees.historique[a.id] || []).slice().sort((x, y) => String(x.date).localeCompare(String(y.date)));
  const svg = graphique(hist, nb(a.prix));
  const lien = lienSur(a.url);

  return h('div', { class: 'fond', onclick: e => { if (e.target === e.currentTarget) fermer(); } },
    h('section', { class: 'feuille' },
      h('div', { class: 'feuille-entete' },
        h('h2', {}, a.nom || a.magasin),
        h('button', { class: 'icone', 'aria-label': 'Fermer', onclick: fermer }, '✕')),
      h('div', { class: 'grand-prix' }, argent(a.prix), ' ', variation(a)),
      h('div', { class: 'etiquettes' }, etiquettes(a)),
      a.statut === 'a-verifier' ? h('p', { class: 'alerte douce' },
        (a.raison || 'Prix introuvable') + '. Ouvre l\'article puis touche « J\'ai vu le prix » pour l\'entrer toi-même.') : null,
      h('div', { class: 'minmax' },
        h('div', {}, h('span', {}, 'Plus bas'), h('strong', {}, argent(a.prixMin))),
        h('div', {}, h('span', {}, 'Plus haut'), h('strong', {}, argent(a.prixMax))),
        h('div', {}, h('span', {}, 'Changements'), h('strong', {}, String(hist.length)))),
      svg,
      hist.length ? h('ol', { class: 'historique' },
        hist.slice().reverse().map(p => h('li', {},
          h('span', {}, jour(p.date)),
          h('strong', {}, argent(p.prix)),
          h('span', { class: 'petit' }, [p.dispo === 'rupture' ? 'rupture' : '', p.source === 'claude' ? 'lu par Claude' : '',
            p.source === 'manuel' ? 'entré par ' + (p.par || '?') : ''].filter(Boolean).join(' · '))))) : null,
      h('p', { class: 'petit' },
        (a.ajoutePar ? 'Ajouté par ' + a.ajoutePar + ' le ' : 'Ajouté le ') + jour(a.ajouteLe),
        a.derniereVerif ? ' · vérifié ' + heure(a.derniereVerif) : ''),
      a.note ? h('p', { class: 'petit' }, 'Note : ' + a.note) : null,
      h('div', { class: 'actions' },
        lien ? h('a', { class: 'bouton principal', href: lien, target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir l\'article ↗') : null,
        h('button', { class: 'secondaire', onclick: async () => {
          const texte = prompt('Prix vu sur le site (ex. 49,99)', nb(a.prix) ? String(nb(a.prix)).replace('.', ',') : '');
          if (texte === null) return;
          const prix = lirePrix(texte);
          if (!prix) { toast('Prix non compris. Écris par exemple 49,99'); return; }
          const rep = await action('enregistrerPrix', { id: a.id, prix, source: 'manuel', par: config.moi });
          if (rep) { toast('Prix enregistré : ' + argent(prix)); charger(); }
        } }, '✏️ J\'ai vu le prix'),
        h('button', { class: 'secondaire', onclick: async e => {
          e.currentTarget.disabled = true; e.currentTarget.textContent = 'Lecture…';
          const rep = await action('verifier', { id: a.id, par: config.moi });
          if (rep) { toast(nb(rep.article.prix) && rep.article.statut === 'ok' ? 'Prix : ' + argent(rep.article.prix) : 'Prix toujours à vérifier'); charger(); }
        } }, 'Vérifier maintenant'),
        h('button', { class: 'secondaire', onclick: () => {
          const nom = prompt('Nom de l\'article', a.nom || '');
          if (nom !== null && nom.trim()) action('modifier', { id: a.id, nom: nom.trim() }, 'Renommé ✓');
        } }, 'Renommer'),
        h('button', { class: 'danger', onclick: async () => {
          if (!confirm('Supprimer « ' + (a.nom || a.magasin) + ' » de la liste ?')) return;
          const rep = await action('supprimer', { id: a.id, par: config.moi }, 'Supprimé');
          if (rep) { donnees.articles = donnees.articles.filter(x => x.id !== a.id); cache.set(donnees); detailId = null; afficher(); }
        } }, 'Supprimer'))));
}

function ecranReglages() {
  const fermer = () => { fenetre = null; afficher(); };
  const inviter = async () => {
    const lien = lienInvitation();
    try {
      if (navigator.share) { await navigator.share({ title: 'Suivi de prix', text: 'Installe l\'app Suivi de prix avec ce lien :', url: lien }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(lien); toast('Lien d\'invitation copié ✓'); }
    catch { prompt('Copie ce lien d\'invitation :', lien); }
  };
  return h('div', { class: 'fond', onclick: e => { if (e.target === e.currentTarget) fermer(); } },
    h('section', { class: 'feuille' },
      h('div', { class: 'feuille-entete' },
        h('h2', {}, 'Réglages'),
        h('button', { class: 'icone', 'aria-label': 'Fermer', onclick: fermer }, '✕')),
      h('div', { class: 'ligne-reglage' },
        h('div', {}, h('strong', {}, 'Je suis'), h('div', { class: 'petit' }, config.moi)),
        h('button', { class: 'secondaire', onclick: () => { config.moi = null; fenetre = null; afficher(); } }, 'Changer')),
      h('div', { class: 'ligne-reglage' },
        h('div', {}, h('strong', {}, 'Inviter quelqu\'un'), h('div', { class: 'petit' }, 'Envoie le lien par texto : la personne ouvre le lien dans Chrome, puis « Ajouter à l\'écran d\'accueil ».')),
        h('button', { class: 'principal', onclick: inviter }, 'Partager')),
      h('div', { class: 'ligne-reglage' },
        h('div', {}, h('strong', {}, 'Vérification automatique'), h('div', { class: 'petit' }, 'Chaque jour vers 5 h et 13 h. Les articles « À vérifier » (souvent Amazon) : demande à Claude « vérifie les prix ».'))),
      h('div', { class: 'ligne-reglage' },
        h('div', {}, h('strong', {}, 'Déconnecter ce téléphone'), h('div', { class: 'petit' }, 'Il faudra rouvrir le lien d\'invitation.')),
        h('button', { class: 'danger', onclick: () => { if (confirm('Déconnecter ce téléphone ?')) { config.oublier(); donnees = { articles: [], historique: {}, utilisateurs: [], heure: null }; fenetre = null; afficher(); } } }, 'Déconnecter')),
      h('p', { class: 'pied' }, VERSION_APP)));
}

// ------------------------------------------------------------------ démarrage

function lireDemarrage() {
  const inv = lireInvitation(location.hash);
  const params = new URLSearchParams(location.search);
  const lien = extraireLien(params.get('lien'), params.get('texte'), params.get('titre'));
  if (lien) {
    const titre = (params.get('titre') || '').trim();
    partage = { url: lien, nom: titre && !/^https?:/i.test(titre) ? titre.slice(0, 150) : '' };
  }
  if (inv || lien || location.hash) history.replaceState(null, '', location.pathname);
  return inv;
}

async function demarrer() {
  const inv = lireDemarrage();
  afficher();
  if (inv) await connecter(inv);
  if (config.configure) await charger();
  if (partage && config.configure && config.moi) { const p = partage; partage = null; ajouter(p.url, p.nom); }
  else if (partage && !config.configure) toast('Ouvre d\'abord le lien d\'invitation, puis partage l\'article de nouveau.', 6000);

  window.addEventListener('online', charger);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') charger(); });
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && (detailId || fenetre)) { detailId = null; fenetre = null; afficher(); } });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  }
}

demarrer();
