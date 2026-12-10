// Suivi de prix — interface.
import { config, cache, attente, appeler, lienInvitation, lireInvitation, extraireLien } from './api.js';
import qrcode from './qrcode.js';
import { graphique, couleurMagasin } from './graphique.js';
import { regrouper, groupeDe, nomMagasin } from './articles.js';
import { lireImage } from './lecture.js';
import { FREQUENCES, JOURS, nomFrequence, rappelsPossibles, rappelsActifs, enregistrerRappels, activerRappels, desactiverRappels, testerRappels } from './rappels.js';
import { analyserCapture, fusionner, comparer, rechercher, groupes, semaineDe, nettoyerNom, cle } from './epicerie.js';

const VERSION_APP = 'Prix · v10';
const racine = document.getElementById('app');

let donnees = { articles: [], historique: {}, utilisateurs: [], heure: null, epicerie: [], exclusions: [], ...(cache.get() || {}) };
let lecture = null;       // { numero, total, progres } pendant la lecture d'une capture
let vueEpicerie = 'liste'; // 'liste' | 'verif'
let recherche = '';       // texte de la case de l'onglet Recherche
let chargement = false;
let erreur = null;
let detailId = null;      // article ouvert (id du groupe de magasins)
let magasinOuvert = null; // magasin déplié dans l'article ouvert
let menuOuvert = false;   // menu ⋮ de l'article ouvert
let fenetre = null;       // 'reglages' | 'qr' | null
let partage = null;       // lien reçu par « Partager »
let ajoutEnCours = false;
let rappelsOccupes = false; // activation ou essai des notifications en cours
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
/** Prix d'un magasin ; la devise est écrite si ce n'est pas le dollar canadien. */
const prixMagasin = a => argent(a.prix) + (nb(a.prix) !== null && a.devise && a.devise !== 'CAD' ? ' ' + a.devise : '');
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
  if (m === 'permission-refusee') return 'Notifications refusées. Dans Android : Paramètres › Applications › Prix › Notifications, puis réessaie.';
  if (m === 'rappels-inactifs') return 'Ce téléphone n\'est plus inscrit : désactive les rappels, puis réactive-les.';
  if (m === 'app-pas-prete') return 'L\'app n\'est pas prête : ferme-la complètement, rouvre-la, puis réessaie.';
  if (/push service|Registration failed/i.test(m)) return 'Le service de notifications de Chrome ne répond pas. Réessaie plus tard.';
  if (/^envoi-refuse/.test(m)) return 'L\'envoi a échoué : ' + m.replace('envoi-refuse ', '');
  if (/Failed to fetch|NetworkError|HTTP/.test(m)) return 'Pas de connexion au serveur.';
  return 'Erreur : ' + m;
}

/** Petite fenêtre pour entrer un prix avec le clavier de chiffres (prompt() ne permet pas de choisir le clavier). */
function demanderPrix(titre, valeur, exemple) {
  return new Promise(fini => {
    const fermer = v => { fond.remove(); fini(v); };
    const champ = h('input', { type: 'text', inputmode: 'decimal', enterkeyhint: 'done', autocomplete: 'off', class: 'champ-prix',
      placeholder: exemple, 'aria-label': titre });
    champ.value = valeur > 0 ? Number(valeur).toFixed(2).replace('.', ',') : '';
    const probleme = h('p', { class: 'alerte', role: 'alert', hidden: true }, 'Prix non compris. Écris par exemple ' + exemple);
    const fond = h('div', { class: 'fond haut', onclick: e => { if (e.target === fond) fermer(null); },
      onkeydown: e => { if (e.key === 'Escape') { e.stopPropagation(); fermer(null); } } },
      h('form', { class: 'feuille fenetre-prix', role: 'dialog', 'aria-modal': 'true', novalidate: true, onsubmit: e => {
        e.preventDefault();
        const prix = lirePrix(champ.value);
        if (prix) fermer(prix); else { probleme.hidden = false; champ.focus(); }
      } },
        h('h2', {}, titre),
        h('div', { class: 'ligne-prix' }, champ, h('span', { 'aria-hidden': 'true' }, '$')),
        probleme,
        h('div', { class: 'deux-boutons' },
          h('button', { type: 'button', class: 'secondaire', onclick: () => fermer(null) }, 'Annuler'),
          h('button', { type: 'submit', class: 'principal' }, 'Enregistrer'))));
    document.body.append(fond);
    champ.focus();
    champ.select();
  });
}

/** Liste déroulante des fréquences de rappel. defaut : texte du choix « comme dans Réglages » (facultatif). */
function choixFrequence(valeur, defaut, onchange) {
  const options = liste => liste.map(([v, t]) => h('option', { value: v }, t));
  const s = h('select', { 'aria-label': 'Fréquence des rappels', onchange: () => onchange(s.value) },
    defaut ? h('option', { value: '' }, defaut) : null, options(FREQUENCES),
    h('optgroup', { label: 'Un jour précis' }, options(JOURS)));
  s.value = valeur;
  return s;
}

// ------------------------------------------------------------------ données

async function charger() {
  if (!config.configure || chargement) return;
  chargement = true; afficher();
  try {
    await envoyerEnAttente();
    const rep = await appeler('liste');
    donnees = { articles: rep.articles, historique: rep.historique, utilisateurs: rep.utilisateurs, heure: rep.heure,
      epicerie: rep.epicerie || [], exclusions: rep.exclusions || [], heures: rep.heures || donnees.heures };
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

/** groupe : ajoute le lien comme autre magasin de cet article. */
async function ajouter(url, nom = '', groupe = '') {
  const lien = extraireLien(url);
  if (!lien) { toast('Colle d\'abord un lien d\'article (https://…).'); return false; }
  const demande = { url: lien, nom, par: config.moi || '', ...(groupe ? { groupe } : {}) };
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
    if (rep.doublon) {
      const autre = regrouper(donnees.articles).find(x => x.id === groupeDe(a));
      toast('Déjà dans la liste : ' + autre.nom);
      if (groupe && autre.id !== groupe && confirm('Ce lien est déjà dans « ' + autre.nom + ' ». Réunir les deux articles ?')) await joindre(autre.id, groupe);
    } else if (nb(a.prix)) toast('Ajouté : ' + prixMagasin(a) + ' chez ' + nomMagasin(a));
    else toast('Ajouté. Prix à vérifier : ' + nomMagasin(a) + ' ne se laisse pas lire automatiquement.', 5000);
    charger();
    return true;
  } catch (e) {
    toast(messageErreur(e), 5000);
    return false;
  } finally { afficher(); }
}

/** Met les magasins de l'article « groupe » dans l'article « vers ». */
async function joindre(groupe, vers) {
  const rep = await action('joindre', { groupe, vers }, 'Articles réunis ✓');
  if (!rep) return;
  donnees.articles.forEach(a => { if (groupeDe(a) === groupe) a.groupe = vers; });
  cache.set(donnees);
  ouvrirArticle(vers);
  charger();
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

const ouvrirArticle = id => { detailId = id; magasinOuvert = null; menuOuvert = false; afficher(); };
const cleFeuille = () => (fenetre || '') + '|' + (detailId || '');

function afficher() {
  const y = window.scrollY;
  // Fenêtre ouverte (article, réglages) : on garde aussi sa position et l'historique déplié.
  const avant = racine.querySelector('.feuille');
  const garder = avant && avant.dataset.cle === cleFeuille() ? { y: avant.scrollTop, hist: !!avant.querySelector('details[open]') } : null;
  const actif = document.activeElement;
  const idFocus = actif && ['champ-lien', 'champ-recherche'].includes(actif.id) ? actif.id : null;
  racine.replaceChildren();
  const pret = config.configure && config.moi;
  if (!config.configure) racine.append(ecranConfiguration());
  else if (!config.moi) racine.append(ecranPrenom());
  else {
    const onglet = config.onglet;
    racine.append(onglet === 'epicerie' ? ecranEpicerie() : onglet === 'recherche' ? ecranRecherche() : ecranPrincipal());
    racine.append(barreOnglets(onglet));
    if (detailId) racine.append(ecranDetail());
    if (fenetre === 'reglages') racine.append(ecranReglages());
    if (fenetre === 'qr') racine.append(ecranQR());
  }
  document.body.classList.toggle('avec-onglets', !!pret);
  document.body.classList.toggle('bloque', !!(detailId || fenetre));
  window.scrollTo(0, y);
  const apres = racine.querySelector('.feuille');
  if (apres) {
    apres.dataset.cle = cleFeuille();
    if (garder) {
      const details = apres.querySelector('details');
      if (details && garder.hist) details.open = true;
      apres.scrollTop = garder.y;
    }
  }
  if (idFocus && !detailId && !fenetre) document.getElementById(idFocus)?.focus();
  synchroniserRetour();
}

// Bouton Retour du téléphone : une fiche ouverte (article, réglages, QR) laisse une étape dans
// l'historique ; Retour la retire et ferme la fiche, comme le ✕. Fermée autrement, on retire l'étape.
let etapeRetour = false;   // notre étape est dans l'historique
let ignorerRetour = false; // le prochain popstate vient de notre history.back()
function synchroniserRetour() {
  const ouverte = !!(detailId || fenetre);
  if (ouverte && !etapeRetour) { history.pushState({ feuille: true }, ''); etapeRetour = true; }
  else if (!ouverte && etapeRetour) { etapeRetour = false; ignorerRetour = true; history.back(); }
}
window.addEventListener('popstate', () => {
  if (ignorerRetour) { ignorerRetour = false; return; }
  if (!etapeRetour) return;
  etapeRetour = false;
  if (fenetre === 'qr') fenetre = 'reglages';
  else if (fenetre) fenetre = null;
  else { detailId = null; magasinOuvert = null; menuOuvert = false; }
  afficher();
});

function entete(titre) {
  return h('header', { class: 'entete' },
    h('h1', {}, titre),
    h('button', { class: 'icone' + (chargement ? ' tourne' : ''), 'aria-label': 'Actualiser', onclick: charger }, '↻'),
    h('button', { class: 'icone', 'aria-label': 'Réglages', onclick: () => { fenetre = 'reglages'; afficher(); } }, '⚙'));
}

function barreOnglets(actif) {
  const onglet = (valeur, icone, texte) => h('button', {
    class: actif === valeur ? 'actif' : null, 'aria-current': actif === valeur ? 'page' : null,
    onclick: () => { if (config.onglet !== valeur) { config.onglet = valeur; window.scrollTo(0, 0); afficher(); } }
  }, h('span', { class: 'ico', 'aria-hidden': 'true' }, icone), texte);
  return h('nav', { class: 'onglets' },
    onglet('articles', '🏷️', 'Articles'),
    onglet('epicerie', '🛒', 'Épicerie'),
    onglet('recherche', '🔍', 'Recherche'));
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
    if (rappelsActifs()) enregistrerRappels().catch(() => {});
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
  const champ = h('input', { id: 'champ-lien', type: 'url', inputmode: 'url', placeholder: 'Colle le lien d\'un article', autocomplete: 'off', enterkeyhint: 'done',
    // Lien collé d'un coup (menu « Coller » ou presse-papiers du clavier) : ajouté tout de suite. Tapé à la main : Entrée.
    oninput: e => {
      const colle = e.target.value.length - saisie.length > 11 || e.inputType === 'insertFromPaste';
      saisie = e.target.value;
      if (colle && extraireLien(saisie)) valider();
    },
    onkeydown: e => { if (e.key === 'Enter') valider(); } });
  champ.value = saisie;
  const valider = async () => {
    if (ajoutEnCours) return;
    ajoutEnCours = true;
    saisie = champ.value;
    try {
      if (await ajouter(saisie)) { saisie = ''; const c = document.getElementById('champ-lien'); if (c) c.value = ''; }
    } finally { ajoutEnCours = false; }
  };
  const coller = async () => {
    try {
      const t = await navigator.clipboard.readText();
      const l = extraireLien(t);
      if (l) { champ.value = l; valider(); } else toast('Le presse-papiers ne contient pas de lien.');
    } catch { champ.focus(); toast('Appuie longuement dans la case puis « Coller ».'); }
  };

  const filtre = config.filtre;
  const articles = regrouper(donnees.articles);
  const personnes = [...new Set(articles.map(a => a.ajoutePar).filter(Boolean))].sort();
  const nbAVerifier = articles.filter(a => a.aVerifier.length).length;
  let liste = [...articles];
  if (filtre === 'a-verifier') liste = liste.filter(a => a.aVerifier.length);
  else if (filtre !== 'tous') liste = liste.filter(a => a.ajoutePar === filtre);
  liste.sort((a, b) => String(b.ajouteLe).localeCompare(String(a.ajouteLe)));
  const enAttente = attente.get();

  const puce = (valeur, texte) => h('button', { class: 'puce' + (filtre === valeur ? ' active' : ''),
    onclick: () => { config.filtre = valeur; afficher(); } }, texte);

  return h('div', {},
    entete('Suivi de prix'),
    h('main', { class: 'principal-contenu' },
      h('div', { class: 'ajout' },
        champ,
        h('div', { class: 'ajout-boutons' },
          navigator.clipboard && navigator.clipboard.readText ? h('button', { class: 'principal', onclick: coller }, '📋 Coller')
            : h('button', { class: 'principal', onclick: valider }, 'Ajouter'))),
      erreur ? h('p', { class: 'alerte' }, erreur) : null,
      h('div', { class: 'puces filtres' },
        puce('tous', 'Tous (' + articles.length + ')'),
        personnes.map(p => puce(p, p)),
        nbAVerifier ? puce('a-verifier', 'À vérifier (' + nbAVerifier + ')') : null),
      enAttente.map(o => h('div', { class: 'carte attente' }, h('div', { class: 'carte-nom' }, o.url), h('div', { class: 'carte-info' }, 'En attente du réseau…'))),
      liste.length === 0 && !enAttente.length
        ? h('div', { class: 'vide' },
          h('p', {}, articles.length ? 'Aucun article dans ce filtre.' : 'Aucun article pour l\'instant.'),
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

/** Carte de la page principale : meilleur prix, magasin, et magasins à vérifier à la main. */
function carte(art) {
  const m = art.meilleur, n = art.magasins.length;
  const ou = !m ? art.magasins.map(nomMagasin).join(', ')
    : n > 1 ? 'Meilleur prix chez ' + nomMagasin(m) + ' · ' + n + ' magasins' : nomMagasin(m);
  return h('button', { class: 'carte', onclick: () => ouvrirArticle(art.id) },
    h('div', { class: 'carte-haut' },
      h('div', { class: 'carte-nom' }, art.nom),
      h('div', { class: 'carte-prix' }, m ? prixMagasin(m) : '—')),
    h('div', { class: 'carte-bas' },
      h('span', { class: 'carte-info' }, ou, h('br'), [art.ajoutePar ? 'ajouté par ' + art.ajoutePar : '', jour(art.ajouteLe)].filter(Boolean).join(' · ')),
      h('span', { class: 'carte-droite' },
        art.magasins.every(a => a.dispo === 'rupture') ? h('span', { class: 'etiquette rouge' }, 'Rupture') : null,
        m ? variation(m) : null)),
    art.aVerifier.length ? h('div', { class: 'a-verifier' }, '🔔 À vérifier : ' + [...new Set(art.aVerifier.map(nomMagasin))].join(', ')) : null);
}

/** Petite fenêtre posée par-dessus l'app ; contenu(fermer) donne l'élément à afficher. Renvoie ce qui est passé à fermer(). */
function fenetreChoix(contenu) {
  return new Promise(fini => {
    const fermer = v => { fond.remove(); fini(v); };
    const fond = h('div', { class: 'fond haut', onclick: e => { if (e.target === fond) fermer(null); },
      onkeydown: e => { if (e.key === 'Escape') { e.stopPropagation(); fermer(null); } } }, contenu(fermer));
    document.body.append(fond);
    fond.querySelector('input, button').focus();
  });
}

/** Colle un lien : renvoie le lien (accepté dès qu'il est collé), ou null si annulé. */
const demanderLien = (titre, aide) => fenetreChoix(fermer => {
  const probleme = h('p', { class: 'alerte', role: 'alert', hidden: true });
  const refuser = texte => { probleme.textContent = texte; probleme.hidden = false; };
  const accepter = texte => { const l = extraireLien(texte); if (l) fermer(l); else refuser('Ce n\'est pas un lien (https://…).'); };
  let avant = '';
  const champ = h('input', { type: 'url', inputmode: 'url', enterkeyhint: 'done', autocomplete: 'off', placeholder: 'https://…', 'aria-label': titre,
    oninput: e => {
      const colle = champ.value.length - avant.length > 11 || e.inputType === 'insertFromPaste';
      avant = champ.value;
      probleme.hidden = true;
      if (colle && extraireLien(avant)) accepter(avant);
    } });
  const coller = async () => {
    try { accepter(await navigator.clipboard.readText()); } catch { champ.focus(); refuser('Appuie longuement dans la case puis « Coller ».'); }
  };
  return h('form', { class: 'feuille fenetre-prix', role: 'dialog', 'aria-modal': 'true', novalidate: true,
    onsubmit: e => { e.preventDefault(); accepter(champ.value); } },
    h('h2', {}, titre),
    h('p', { class: 'petit' }, aide),
    champ, probleme,
    h('div', { class: 'deux-boutons' },
      h('button', { type: 'button', class: 'secondaire', onclick: () => fermer(null) }, 'Annuler'),
      navigator.clipboard && navigator.clipboard.readText
        ? h('button', { type: 'button', class: 'principal', onclick: coller }, '📋 Coller')
        : h('button', { type: 'submit', class: 'principal' }, 'Ajouter')));
});

/** Choisir un autre article de la liste : renvoie l'article, ou null si annulé. */
const choisirArticle = (titre, choix) => fenetreChoix(fermer =>
  h('section', { class: 'feuille fenetre-prix', role: 'dialog', 'aria-modal': 'true', 'aria-label': titre },
    h('h2', {}, titre),
    h('div', { class: 'choix-articles' }, choix.map(a => h('button', { class: 'carte', onclick: () => fermer(a) },
      h('div', { class: 'carte-nom' }, a.nom), h('div', { class: 'carte-info' }, a.magasins.map(nomMagasin).join(', '))))),
    h('button', { class: 'secondaire', onclick: () => fermer(null) }, 'Annuler')));

/** Nom ou rappel : mêmes valeurs pour tous les magasins de l'article. */
async function modifierArticle(art, changement, succes) {
  const rep = await action('modifier', { id: art.magasins[0].id, ...changement }, succes);
  if (!rep) return;
  donnees.articles.forEach(a => { if (groupeDe(a) === art.id) Object.assign(a, changement); });
  cache.set(donnees);
  afficher();
}

function renommerArticle(art) {
  const nom = prompt('Nom de l\'article', art.nom);
  if (nom !== null && nom.trim()) modifierArticle(art, { nom: nom.trim().slice(0, 150) }, 'Renommé ✓');
}

/** Menu ⋮ de l'article : rappel, renommer, joindre, supprimer. */
function menuArticle(art, autres) {
  return h('div', { class: 'menu-article' },
    h('label', { class: 'rappel-article' },
      h('span', {}, '🔔 Me rappeler de vérifier'),
      choixFrequence(art.rappel, 'Comme dans Réglages (' + nomFrequence(config.rappels.frequence).toLowerCase() + ')',
        rappel => modifierArticle(art, { rappel }, 'Rappel modifié ✓'))),
    h('p', { class: 'petit' }, art.ajoutePar && art.ajoutePar !== config.moi ? 'Le rappel va à ' + art.ajoutePar + ', qui a ajouté cet article.'
      : rappelsActifs() ? 'Envoyé quand un des magasins n\'a pas pu être lu automatiquement.'
        : 'Les rappels ne sont pas activés sur ce téléphone : va dans Réglages ⚙.'),
    h('button', { class: 'ligne-menu', onclick: () => renommerArticle(art) }, '✏️ Renommer'),
    autres.length ? h('button', { class: 'ligne-menu', onclick: async () => {
      const autre = await choisirArticle('Joindre à quel article ?', autres);
      if (autre && confirm('Mettre les magasins de « ' + art.nom + ' » dans « ' + autre.nom + ' » ? L\'historique est gardé.')) joindre(art.id, autre.id);
    } }, '🔗 Joindre à un autre article') : null,
    h('button', { class: 'ligne-menu rouge', onclick: async () => {
      const n = art.magasins.length;
      if (!confirm('Supprimer « ' + art.nom + ' » de la liste' + (n > 1 ? ', avec ses ' + n + ' magasins' : '') + ' ?')) return;
      const rep = await action('supprimer', { groupe: art.id, par: config.moi }, 'Supprimé');
      if (rep) { donnees.articles = donnees.articles.filter(x => groupeDe(x) !== art.id); cache.set(donnees); ouvrirArticle(null); }
    } }, '🗑️ Supprimer l\'article'));
}

function ecranDetail() {
  const articles = regrouper(donnees.articles);
  const art = articles.find(x => x.id === detailId);
  if (!art) { detailId = null; return h('span'); }
  const fermer = () => ouvrirArticle(null);
  const { magasins, meilleur } = art;
  const couleur = a => couleurMagasin(magasins.indexOf(a));
  const histDe = a => donnees.historique[a.id] || [];
  const hist = magasins.flatMap(a => histDe(a).map(p => ({ ...p, a }))).sort((x, y) => String(y.date).localeCompare(String(x.date)));
  const bornes = magasins.flatMap(a => [nb(a.prixMin), nb(a.prixMax)]).filter(v => v !== null);

  return h('div', { class: 'fond', onclick: e => { if (e.target === e.currentTarget) fermer(); } },
    h('section', { class: 'feuille' },
      h('div', { class: 'feuille-entete' },
        h('h2', {}, h('button', { class: 'nom-editable', 'aria-label': 'Renommer ' + art.nom, onclick: () => renommerArticle(art) },
          art.nom, h('span', { 'aria-hidden': 'true' }, ' ✎'))),
        h('button', { class: 'icone', 'aria-label': 'Menu de l\'article', 'aria-expanded': String(menuOuvert),
          onclick: () => { menuOuvert = !menuOuvert; afficher(); } }, '⋮'),
        h('button', { class: 'icone', 'aria-label': 'Fermer', onclick: fermer }, '✕')),
      menuOuvert ? menuArticle(art, articles.filter(a => a.id !== art.id)) : null,
      h('div', { class: 'grand-prix' }, meilleur ? prixMagasin(meilleur) : '—', ' ', meilleur ? variation(meilleur) : null),
      meilleur ? h('p', { class: 'petit sous-prix' }, (magasins.length > 1 ? 'Meilleur prix, chez ' : 'Chez ') + nomMagasin(meilleur)) : null,
      h('div', { class: 'minmax' },
        h('div', {}, h('span', {}, 'Plus bas'), h('strong', {}, argent(bornes.length ? Math.min(...bornes) : null))),
        h('div', {}, h('span', {}, 'Plus haut'), h('strong', {}, argent(bornes.length ? Math.max(...bornes) : null))),
        h('div', {}, h('span', {}, 'Changements'), h('strong', {}, String(hist.length)))),
      graphique(magasins.map(a => ({ nom: nomMagasin(a), points: histDe(a), actuel: nb(a.prix),
        vuLe: a.statut === 'ok' ? null : a.prixVuLe || a.dernierChangement }))),
      h('div', { class: 'magasins' }, magasins.map(a => ligneMagasin(a, couleur(a), art))),
      h('button', { class: 'secondaire large', onclick: async () => {
        const lien = await demanderLien('Ajouter un magasin', 'Colle le lien de « ' + art.nom + ' » dans un autre magasin.');
        if (lien) ajouter(lien, '', art.id);
      } }, '＋ Ajouter un magasin'),
      hist.length ? h('details', { class: 'tout-historique' },
        h('summary', {}, 'Historique complet (' + hist.length + ')'),
        h('ol', { class: 'historique' }, hist.map(p => h('li', {},
          h('span', {}, h('span', { class: 'puce-magasin', style: 'background:' + couleur(p.a) }), jour(p.date) + ' · ' + nomMagasin(p.a)),
          h('strong', {}, argent(p.prix)),
          h('span', { class: 'petit' }, [p.dispo === 'rupture' ? 'rupture' : '', p.source === 'claude' ? 'lu par Claude' : '',
            p.source === 'manuel' ? 'entré par ' + (p.par || '?') : ''].filter(Boolean).join(' · ')))))) : null,
      h('p', { class: 'petit' }, (art.ajoutePar ? 'Ajouté par ' + art.ajoutePar + ' le ' : 'Ajouté le ') + jour(art.ajouteLe))));
}

/** Un magasin dans la fiche : sa couleur et son prix ; le toucher montre les boutons (toujours montrés s'il est seul). */
function ligneMagasin(a, couleur, art) {
  const seul = art.magasins.length === 1, ouvert = seul || magasinOuvert === a.id;
  const lien = lienSur(a.url);
  const vu = a.prixVuLe || a.dernierChangement;
  const etat = a.statut === 'a-verifier' ? 'À vérifier' + (vu && nb(a.prix) !== null ? ' · prix vu le ' + jour(vu) : '')
    : a.statut === 'nouveau' ? 'En attente' : 'Vu le ' + heure(a.derniereVerif);
  return h('div', { class: 'magasin' },
    h('button', { class: 'magasin-ligne', 'aria-expanded': String(ouvert),
      onclick: () => { magasinOuvert = magasinOuvert === a.id ? null : a.id; afficher(); } },
      h('span', { class: 'puce-magasin', style: 'background:' + couleur }),
      h('span', { class: 'magasin-nom' }, nomMagasin(a),
        h('span', { class: 'petit' + (a.statut === 'a-verifier' ? ' orange' : '') }, etat)),
      a.dispo === 'rupture' ? h('span', { class: 'etiquette rouge' }, 'Rupture') : null,
      h('strong', {}, prixMagasin(a)),
      seul ? null : h('span', { class: 'fleche', 'aria-hidden': 'true' }, ouvert ? '▴' : '▾')),
    !ouvert ? null : h('div', {},
      a.statut === 'a-verifier' ? h('p', { class: 'alerte douce' },
        (a.raison || 'Prix introuvable') + '. Ouvre la page puis touche « J\'ai vu le prix » pour l\'entrer toi-même.') : null,
      a.note ? h('p', { class: 'petit' }, 'Note : ' + a.note) : null,
      h('div', { class: 'actions' },
        lien ? h('a', { class: 'bouton principal', href: lien, target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir chez ' + nomMagasin(a) + ' ↗') : null,
        h('button', { class: 'secondaire', onclick: async () => {
          const prix = await demanderPrix('Prix vu chez ' + nomMagasin(a), nb(a.prix), '49,99');
          if (!prix) return;
          const rep = await action('enregistrerPrix', { id: a.id, prix, source: 'manuel', par: config.moi });
          if (rep) { toast('Prix enregistré : ' + argent(prix)); charger(); }
        } }, '✏️ J\'ai vu le prix'),
        h('button', { class: 'secondaire', onclick: async e => {
          e.currentTarget.disabled = true; e.currentTarget.textContent = 'Lecture…';
          const rep = await action('verifier', { id: a.id, par: config.moi });
          if (rep) { toast(nb(rep.article.prix) && rep.article.statut === 'ok' ? 'Prix : ' + prixMagasin(rep.article) : 'Prix toujours à vérifier'); charger(); }
        } }, 'Relire le prix'),
        seul ? null : h('button', { class: 'danger large', onclick: async () => {
          if (!confirm('Retirer ' + nomMagasin(a) + ' de « ' + art.nom + ' » ?')) return;
          const rep = await action('supprimer', { id: a.id, par: config.moi }, 'Magasin retiré');
          if (rep) { donnees.articles = donnees.articles.filter(x => x.id !== a.id); magasinOuvert = null; cache.set(donnees); afficher(); }
        } }, 'Retirer ce magasin'))));
}

function reglageRappels() {
  const titre = texte => h('div', {}, h('strong', {}, '🔔 Rappels'), h('div', { class: 'petit' }, texte));
  if (!rappelsPossibles()) return h('div', { class: 'ligne-reglage' }, titre('Ce navigateur ne permet pas les notifications. Installe l\'app depuis Chrome.'));
  const faire = async (travail, succes) => {
    if (rappelsOccupes) return;
    rappelsOccupes = true; afficher();
    try { await travail(); if (succes) toast(succes); } catch (e) { toast(messageErreur(e), 7000); }
    rappelsOccupes = false; afficher();
  };
  const r = config.rappels;
  if (!rappelsActifs()) {
    return h('div', { class: 'ligne-reglage empile' },
      titre('Reçois une notification quand un prix n\'a pas pu être lu automatiquement et qu\'il faut aller le voir.'),
      h('button', { class: 'principal', disabled: rappelsOccupes, onclick: () => faire(activerRappels, 'Rappels activés ✓') },
        rappelsOccupes ? 'Activation…' : 'Activer les rappels'));
  }
  const heures = h('select', { disabled: rappelsOccupes, onchange: () => faire(() => enregistrerRappels({ heure: Number(heures.value) }), 'Heure enregistrée ✓') },
    Array.from({ length: 17 }, (_, i) => h('option', { value: i + 6 }, (i + 6) + ' h')));
  heures.value = r.heure;
  const frequence = choixFrequence(r.frequence, null, f => faire(() => enregistrerRappels({ frequence: f }), 'Fréquence enregistrée ✓'));
  frequence.disabled = rappelsOccupes;
  return h('div', { class: 'ligne-reglage empile' },
    titre('Activés sur ce téléphone, pour les articles ajoutés par ' + config.moi + '. Au plus une notification par jour.'),
    h('label', { class: 'rappel-article' }, h('span', {}, 'Fréquence'), frequence),
    h('label', { class: 'rappel-article' }, h('span', {}, 'Heure'), heures),
    h('div', { class: 'petit' }, 'Chaque article peut avoir sa propre fréquence : ouvre l\'article pour la changer.'),
    h('div', { class: 'boutons-colonne' },
      h('button', { class: 'principal', disabled: rappelsOccupes, onclick: () => {
        toast('Ferme l\'app maintenant : la notification arrive dans environ 10 secondes.', 10000);
        faire(() => testerRappels(10), 'Notification envoyée ✓');
      } }, rappelsOccupes ? 'Un instant…' : '🔔 Tester les notifications'),
      h('button', { class: 'secondaire', disabled: rappelsOccupes, onclick: () => faire(desactiverRappels, 'Rappels désactivés') }, 'Désactiver les rappels')));
}

let heuresOccupees = false; // enregistrement des heures de vérification en cours

/** Heures de la vérification automatique (communes à tous : enregistrées sur le serveur). */
function reglageVerification() {
  const heures = Array.isArray(donnees.heures) && donnees.heures.length ? donnees.heures : [5, 13];
  const MAX = 4;
  const enregistrer = async liste => {
    if (heuresOccupees) return;
    if (!liste.length) { toast('Garde au moins une heure.'); return; }
    heuresOccupees = true; afficher();
    try {
      const rep = await appeler('heures', { heures: liste });
      donnees.heures = rep.heures; cache.set(donnees);
      toast('Heures enregistrées ✓');
    } catch (e) { toast(messageErreur(e), 7000); }
    heuresOccupees = false; afficher();
  };
  const ajout = h('select', { class: 'puce', 'aria-label': 'Ajouter une heure', disabled: heuresOccupees,
    onchange: () => { const v = Number(ajout.value); if (ajout.value !== '') enregistrer([...heures, v].sort((a, b) => a - b)); } },
    h('option', { value: '' }, '+ Ajouter'),
    ...Array.from({ length: 24 }, (_, i) => i).filter(i => !heures.includes(i)).map(i => h('option', { value: i }, i + ' h')));
  return h('div', { class: 'ligne-reglage empile' },
    h('div', {}, h('strong', {}, 'Vérification automatique'),
      h('div', { class: 'petit' }, 'Chaque jour vers ces heures (Google la lance dans l\'heure qui suit : 5 h → entre 5 h et 6 h). Réglage commun à toute la famille. Les articles « À vérifier » (souvent Amazon) : demande à Claude « vérifie les prix ».')),
    h('div', { class: 'puces' },
      ...heures.map(hr => h('button', { class: 'puce active', disabled: heuresOccupees, 'aria-label': 'Retirer ' + hr + ' h',
        onclick: () => enregistrer(heures.filter(x => x !== hr)) }, hr + ' h ✕')),
      heures.length < MAX ? ajout : null,
      heuresOccupees ? h('span', { class: 'petit' }, 'Enregistrement…') : null));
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
      h('div', { class: 'ligne-reglage empile' },
        h('div', {}, h('strong', {}, 'Inviter quelqu\'un'), h('div', { class: 'petit' }, 'Envoie le lien par texto, ou fais scanner le code QR avec l\'appareil photo. La personne ouvre le lien dans Chrome, puis « Ajouter à l\'écran d\'accueil ».')),
        h('div', { class: 'deux-boutons' },
          h('button', { class: 'principal', onclick: inviter }, 'Partager le lien'),
          h('button', { class: 'secondaire', onclick: () => { fenetre = 'qr'; afficher(); } }, 'Code QR'))),
      reglageRappels(),
      reglageVerification(),
      h('div', { class: 'ligne-reglage' },
        h('div', {}, h('strong', {}, 'Déconnecter ce téléphone'), h('div', { class: 'petit' }, 'Il faudra rouvrir le lien d\'invitation.')),
        h('button', { class: 'danger', onclick: async () => { if (confirm('Déconnecter ce téléphone ?')) { if (config.rappels.endpoint) await desactiverRappels().catch(() => {}); config.oublier(); donnees = { articles: [], historique: {}, utilisateurs: [], heure: null, epicerie: [], exclusions: [] }; fenetre = null; afficher(); } } }, 'Déconnecter')),
      h('p', { class: 'pied' }, VERSION_APP)));
}

/** Code QR du lien d'invitation, fabriqué sur le téléphone (le lien contient le code d'accès : aucun site externe). */
function ecranQR() {
  const fermer = () => { fenetre = 'reglages'; afficher(); };
  const qr = qrcode(0, 'M');
  qr.addData(lienInvitation(), 'Byte');
  qr.make();
  const n = qr.getModuleCount(), marge = 4, taille = 8;
  const toile = document.createElement('canvas');
  toile.width = toile.height = (n + marge * 2) * taille;
  toile.className = 'code-qr';
  toile.setAttribute('role', 'img');
  toile.setAttribute('aria-label', 'Code QR du lien d\'invitation');
  const c = toile.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, toile.width, toile.height);
  c.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++)
    if (qr.isDark(r, k)) c.fillRect((k + marge) * taille, (r + marge) * taille, taille, taille);
  return h('div', { class: 'fond', onclick: e => { if (e.target === e.currentTarget) fermer(); } },
    h('section', { class: 'feuille' },
      h('div', { class: 'feuille-entete' },
        h('h2', {}, 'Code QR d\'invitation'),
        h('button', { class: 'icone', 'aria-label': 'Fermer', onclick: fermer }, '✕')),
      h('div', { class: 'zone-qr' }, toile),
      h('p', { class: 'petit' }, 'Avec l\'appareil photo de l\'autre téléphone, vise ce code puis touche le lien qui apparaît. Il s\'ouvre dans Chrome : faire ensuite « Ajouter à l\'écran d\'accueil ».'),
      h('p', { class: 'petit' }, '🔒 Ce code donne accès à l\'app : ne le montre qu\'aux personnes de confiance.'),
      h('button', { class: 'secondaire', onclick: fermer }, 'Retour')));
}
// ------------------------------------------------------------------ épicerie (captures Flipp)

function brouillon() {
  return config.brouillon || { semaine: semaineDe(), enregistree: false, lignes: [] };
}
function garderBrouillon(b) { config.brouillon = b; }

/** Lit une ou plusieurs captures et ajoute les articles trouvés à la liste de la semaine. */
async function lireCaptures(fichiers) {
  fichiers = [...fichiers].filter(f => f && f.size);
  if (!fichiers.length || lecture) return;
  let b = brouillon();
  // Nouvelle semaine, ou liste déjà enregistrée : on repart d'une liste vide.
  if (b.enregistree || b.semaine !== semaineDe()) b = { semaine: semaineDe(), enregistree: false, lignes: [] };
  config.onglet = 'epicerie';
  vueEpicerie = 'liste';
  let trouves = 0;
  try {
    for (let i = 0; i < fichiers.length; i++) {
      lecture = { numero: i + 1, total: fichiers.length, progres: 0 };
      afficher();
      const res = await lireImage(fichiers[i], p => {
        lecture.progres = p;
        const el = document.getElementById('progres-lecture');
        if (el) el.textContent = texteLecture();
      });
      const dernierMagasin = b.lignes.length ? b.lignes[b.lignes.length - 1].magasin : '';
      const nouveaux = analyserCapture(res, dernierMagasin);
      trouves += nouveaux.length;
      b = { ...b, lignes: fusionner(b.lignes, nouveaux) };
      garderBrouillon(b);
    }
    if (!trouves) toast('Aucun article trouvé. Est-ce bien une capture de ta liste Flipp ?', 5000);
    else toast(trouves + ' article' + (trouves > 1 ? 's' : '') + ' lu' + (trouves > 1 ? 's' : '') + '. Vérifie les prix puis touche « Vérifier ».');
  } catch (e) {
    toast('Lecture impossible : il faut une connexion Internet la première fois.', 6000);
  } finally {
    lecture = null;
    afficher();
  }
}

const texteLecture = () => lecture ? 'Lecture de la capture' + (lecture.total > 1 ? ' ' + lecture.numero + '/' + lecture.total : '') +
  '… ' + Math.round(lecture.progres * 100) + ' %' : '';

function choisirCaptures() {
  const champ = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true,
    onchange: e => { lireCaptures(e.target.files); champ.remove(); } });
  document.body.append(champ);
  champ.click();
}

async function modifierLigne(index, champ) {
  const b = brouillon();
  const l = b.lignes[index];
  if (!l) return;
  if (champ === 'prix') {
    const prix = await demanderPrix('Prix pour 1 unité', l.prix, '2,88');
    if (!prix) return;
    l.prix = prix;
  } else {
    const nom = prompt('Nom de l\'article', l.article);
    if (nom === null || !nom.trim()) return;
    l.article = nom.trim().slice(0, 150);
  }
  b.enregistree = false;
  garderBrouillon(b);
  afficher();
}

function renommerMagasin(ancien) {
  const nom = prompt('Nom du magasin', ancien);
  if (nom === null) return;
  const b = brouillon();
  b.lignes.forEach(l => { if (l.magasin === ancien) l.magasin = nom.trim().slice(0, 40); });
  b.enregistree = false;
  garderBrouillon(b);
  afficher();
}

async function enregistrerListe() {
  const b = brouillon();
  const lignes = b.lignes.filter(l => l.prix > 0);
  if (!lignes.length) { toast('Aucun article avec un prix à enregistrer.'); return; }
  const sansPrix = b.lignes.length - lignes.length;
  if (sansPrix && !confirm(sansPrix + ' article' + (sansPrix > 1 ? 's' : '') + ' sans prix ne ' + (sansPrix > 1 ? 'seront' : 'sera') +
    ' pas enregistré' + (sansPrix > 1 ? 's' : '') + '. Continuer ?')) return;
  const rep = await action('enregistrerListe', { semaine: b.semaine, lignes, par: config.moi });
  if (!rep) return;
  donnees.epicerie = rep.epicerie || donnees.epicerie;
  cache.set(donnees);
  garderBrouillon({ ...b, enregistree: true });
  toast('Liste enregistrée : ' + rep.nombre + ' article' + (rep.nombre > 1 ? 's' : '') + ' ✓');
  afficher();
}

function ecranEpicerie() {
  const b = brouillon();
  const contenu = [];
  if (lecture) {
    contenu.push(h('div', { class: 'carte lecture' },
      h('p', { id: 'progres-lecture' }, texteLecture()),
      h('p', { class: 'petit' }, 'La première fois, le lecteur se télécharge (quelques secondes).')));
  } else if (!b.lignes.length) {
    contenu.push(h('div', { class: 'vide' },
      h('p', {}, 'Fais une capture d\'écran de ta liste dans Flipp, puis touche « Partager » › « Prix ».'),
      h('p', { class: 'petit' }, 'L\'app lit les articles et les prix, puis te dit si tu as déjà payé moins cher.')),
      h('div', { class: 'boutons-colonne' },
        h('button', { class: 'principal', onclick: choisirCaptures }, '🖼️ Choisir une capture')));
  } else if (vueEpicerie === 'verif') {
    contenu.push(ecranVerification(b));
  } else {
    contenu.push(listeEpicerie(b));
  }
  return h('div', {}, entete(vueEpicerie === 'verif' && !lecture && b.lignes.length ? 'Vérification' : 'Épicerie'),
    h('main', { class: 'principal-contenu' }, erreur ? h('p', { class: 'alerte' }, erreur) : null, contenu));
}

function listeEpicerie(b) {
  const magasins = [...new Set(b.lignes.map(l => l.magasin))];
  const manquants = b.lignes.filter(l => !(l.prix > 0)).length;
  return h('div', {},
    h('p', { class: 'petit' }, b.lignes.length + ' article' + (b.lignes.length > 1 ? 's' : '') + ' · touche un nom ou un prix pour le corriger',
      b.enregistree ? ' · liste enregistrée ✓' : ''),
    manquants ? h('p', { class: 'alerte douce' }, manquants === 1 ? 'Un prix est coupé par Flipp : entre-le à la main.'
      : manquants + ' prix sont coupés par Flipp : entre-les à la main.') : null,
    magasins.map(m => h('div', { class: 'carte' },
      h('button', { class: 'magasin-titre', onclick: () => renommerMagasin(m) }, m || 'Magasin ?'),
      b.lignes.map((l, i) => l.magasin !== m ? null : h('div', { class: 'ligne-epicerie' },
        h('button', { class: 'nom', onclick: () => modifierLigne(i, 'nom') },
          l.article,
          l.texte && /\/|revient|pour\s+\d/i.test(l.texte) ? h('span', { class: 'petit' }, l.texte) : null),
        h('button', { class: 'prix-bouton' + (l.prix > 0 ? '' : ' manquant'), onclick: () => modifierLigne(i, 'prix') },
          l.prix > 0 ? argent(l.prix) : 'Prix ?'),
        h('button', { class: 'retirer', 'aria-label': 'Retirer ' + l.article, onclick: () => {
          const nb2 = brouillon(); nb2.lignes.splice(i, 1); nb2.enregistree = false; garderBrouillon(nb2); afficher();
        } }, '✕'))))),
    h('div', { class: 'boutons-colonne' },
      h('button', { class: 'principal', onclick: () => { vueEpicerie = 'verif'; window.scrollTo(0, 0); afficher(); } }, 'Vérifier'),
      b.enregistree ? null : h('button', { class: 'secondaire', onclick: enregistrerListe }, 'Enregistrer cette liste'),
      h('button', { class: 'secondaire', onclick: choisirCaptures }, '🖼️ Ajouter une capture'),
      h('button', { class: 'danger', onclick: () => {
        if (!confirm('Vider la liste à l\'écran ? (Les listes déjà enregistrées sont gardées.)')) return;
        config.brouillon = null; vueEpicerie = 'liste'; afficher();
      } }, 'Vider la liste')));
}

function ecranVerification(b) {
  const { trouves, sansHistorique } = comparer(b.lignes, donnees.epicerie || [], donnees.exclusions || [], b.semaine);
  const date = r => jour(r.date || r.semaine);
  const chez = r => argent(r.prix) + (r.magasin ? ' chez ' + r.magasin : '') + ' le ' + date(r);
  return h('div', {},
    h('p', { class: 'petit' }, trouves.length
      ? trouves.length + ' article' + (trouves.length > 1 ? 's' : '') + ' déjà acheté' + (trouves.length > 1 ? 's' : '')
      : 'Aucun de ces articles n\'a encore d\'historique. Enregistre la liste : la semaine prochaine, tu pourras comparer.'),
    trouves.map(({ ligne, derniere, meilleur, pct }) => {
      let classe, message;
      if (ligne.prix < meilleur.prix) { classe = 'baisse'; message = 'Meilleur prix noté. Avant : ' + chez(derniere) + '.'; }
      else if (pct > 0) { classe = 'hausse'; message = 'Tu l\'as eu à ' + chez(derniere) + '.'; }
      else if (pct < 0) { classe = 'baisse'; message = 'Moins cher que la dernière fois : ' + chez(derniere) + '.'; }
      else { classe = 'egal'; message = 'Même prix que la dernière fois (' + (derniere.magasin || '?') + ', ' + date(derniere) + ').'; }
      message = message.replace(/\.\.$/, '.'); // « 18 nov.. » -> « 18 nov. »
      const autreMeilleur = meilleur !== derniere && meilleur.prix < ligne.prix && meilleur.prix < derniere.prix;
      return h('div', { class: 'carte' },
        h('div', { class: 'carte-haut' },
          h('div', { class: 'carte-nom' }, ligne.article),
          h('div', { class: 'carte-prix' }, argent(ligne.prix))),
        h('div', { class: 'carte-bas' },
          h('span', { class: 'carte-info' }, (ligne.magasin || 'Magasin ?') + ', cette semaine'),
          pct ? h('span', { class: 'variation ' + (pct > 0 ? 'hausse' : 'baisse') }, (pct > 0 ? '+' : '−') + Math.abs(pct) + ' %') : null),
        h('div', { class: 'message ' + classe }, message),
        cle(derniere.article) !== cle(ligne.article) ? h('p', { class: 'petit' }, 'La dernière fois : ' + derniere.article) : null,
        autreMeilleur ? h('p', { class: 'petit' }, 'Meilleur prix : ' + chez(meilleur) + ' (' + meilleur.article + ')') : null,
        h('button', { class: 'lien', onclick: async () => {
          if (!confirm('Ne plus comparer « ' + ligne.article + ' » avec « ' + derniere.article + ' » ?')) return;
          const rep = await action('pasLeMeme', { a: ligne.article, b: derniere.article, par: config.moi });
          if (rep) { donnees.exclusions = rep.exclusions || []; cache.set(donnees); afficher(); }
        } }, 'Pas le même article'));
    }),
    sansHistorique.length ? h('div', { class: 'carte petit' }, 'Pas d\'historique : ' + sansHistorique.map(l => l.article).join(', ')) : null,
    b.lignes.some(l => !(l.prix > 0)) ? h('p', { class: 'petit' }, 'Les articles sans prix ne sont pas vérifiés.') : null,
    h('div', { class: 'boutons-colonne' },
      b.enregistree ? h('p', { class: 'petit' }, 'Liste enregistrée ✓') : h('button', { class: 'principal', onclick: enregistrerListe }, 'Enregistrer cette liste'),
      h('button', { class: 'secondaire', onclick: () => { vueEpicerie = 'liste'; afficher(); } }, '← Modifier la liste')));
}

// ------------------------------------------------------------------ recherche

function ecranRecherche() {
  const resultats = h('div', { id: 'resultats-recherche' }, contenuRecherche());
  const champ = h('input', { id: 'champ-recherche', type: 'search', placeholder: 'Chercher un article (ex. beurre)', autocomplete: 'off',
    enterkeyhint: 'search',
    oninput: e => { recherche = e.target.value; resultats.replaceChildren(...contenuRecherche()); } });
  champ.value = recherche;
  return h('div', {}, entete('Recherche'),
    h('main', { class: 'principal-contenu' }, champ, resultats));
}

function contenuRecherche() {
  const achats = donnees.epicerie || [];
  if (!achats.length) return [h('div', { class: 'vide' }, h('p', {}, 'Aucune liste enregistrée pour l\'instant.'),
    h('p', { class: 'petit' }, 'Enregistre ta liste dans l\'onglet Épicerie : l\'historique apparaîtra ici.'))];
  if (!recherche.trim()) {
    return [h('p', { class: 'petit' }, 'Tes articles :'), ...groupes(achats).map(g => {
      const mot = nettoyerNom(g.dernier.article).split(' ')[0];
      return h('button', { class: 'carte', onclick: () => { recherche = mot; afficher(); } },
        h('div', { class: 'carte-haut' }, h('div', { class: 'carte-nom' }, mot), h('div', { class: 'carte-prix' }, argent(g.dernier.prix))),
        h('div', { class: 'carte-info' }, g.nombre + ' achat' + (g.nombre > 1 ? 's' : '') + ' · dernier chez ' + (g.dernier.magasin || '?') +
          ' le ' + jour(g.dernier.date || g.dernier.semaine)));
    })];
  }
  const lignes = rechercher(achats, recherche);
  if (!lignes.length) return [h('p', { class: 'vide' }, 'Aucun achat trouvé pour « ' + recherche.trim() + ' ».')];
  const prix = lignes.map(r => r.prix);
  const min = Math.min(...prix), max = Math.max(...prix);
  const chrono = lignes.slice().reverse();
  const quand = r => r.date || r.semaine;
  return [h('div', { class: 'carte' },
    h('div', { class: 'carte-nom' }, nettoyerNom(recherche.trim())),
    h('p', { class: 'petit' }, lignes.length + ' achat' + (lignes.length > 1 ? 's' : '') +
      (lignes.length > 1 ? ' · du ' + jour(quand(chrono[0])) + ' au ' + jour(quand(lignes[0])) : '')),
    h('div', { class: 'minmax' },
      h('div', {}, h('span', {}, 'Meilleur'), h('strong', {}, argent(min))),
      h('div', {}, h('span', {}, 'Dernier'), h('strong', {}, argent(lignes[0].prix))),
      h('div', {}, h('span', {}, 'Pire'), h('strong', {}, argent(max)))),
    lignes.length > 1 ? graphique([{ nom: 'Prix payé', points: chrono.map(r => ({ date: quand(r), prix: r.prix })), actuel: null }]) : null,
    h('ol', { class: 'historique' }, lignes.map(r => h('li', {},
      h('span', {}, jour(quand(r)) + ' · ' + (r.magasin || '?')),
      h('strong', { class: r.prix === min && min !== max ? 'meilleur' : null }, argent(r.prix)),
      h('span', { class: 'petit' }, r.article, r.par ? ' · ' + r.par : '', ' ',
        h('button', { class: 'lien', onclick: async () => {
          if (!confirm('Retirer cet achat de l\'historique ?\n' + r.article + ' · ' + argent(r.prix) + ' · ' + jour(quand(r)))) return;
          const rep = await action('supprimerAchat', { id: r.id, par: config.moi }, 'Achat retiré');
          if (rep) { donnees.epicerie = rep.epicerie || []; cache.set(donnees); afficher(); }
        } }, 'Retirer'))))))];
}

// ------------------------------------------------------------------ démarrage

let rappelOuvert = '';     // notification touchée : id de l'article, ou 'tous'

/** Notification touchée : ouvre l'article, ou la liste « À vérifier » s'il y en a plusieurs. */
function ouvrirRappel(article) {
  if (!config.configure || !config.moi) return;
  config.onglet = 'articles';
  fenetre = null; detailId = null; magasinOuvert = null; menuOuvert = false;
  const trouve = donnees.articles.find(a => a.id === article || groupeDe(a) === article);
  if (trouve) detailId = groupeDe(trouve);
  else config.filtre = donnees.articles.some(a => a.statut === 'a-verifier') ? 'a-verifier' : 'tous';
  afficher();
}

let imagesPartagees = 0;   // nombre de captures reçues par « Partager » (gardées par sw.js)

/** Récupère les captures déposées par le service worker (partage d'images depuis Flipp / Galerie). */
async function lireImagesPartagees() {
  try {
    const c = await caches.open('prix-partage');
    const cles = await c.keys();
    const fichiers = [];
    for (const req of cles) {
      const rep = await c.match(req);
      if (rep) fichiers.push(await rep.blob());
      await c.delete(req);
    }
    return fichiers;
  } catch { return []; }
}

function lireDemarrage() {
  const inv = lireInvitation(location.hash);
  const params = new URLSearchParams(location.search);
  imagesPartagees = Number(params.get('images')) || 0;
  rappelOuvert = params.get('rappel') || '';
  const lien = extraireLien(params.get('lien'), params.get('texte'), params.get('titre'));
  if (lien) {
    const titre = (params.get('titre') || '').trim();
    partage = { url: lien, nom: titre && !/^https?:/i.test(titre) ? titre.slice(0, 150) : '' };
  }
  if (imagesPartagees) config.onglet = 'epicerie';
  if (inv || lien || imagesPartagees || location.search || location.hash) history.replaceState(null, '', location.pathname);
  return inv;
}

async function demarrer() {
  const inv = lireDemarrage();
  afficher();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.rappel) ouvrirRappel(e.data.article); });
  }
  if (inv) await connecter(inv);
  if (rappelOuvert) ouvrirRappel(rappelOuvert);
  if (config.configure) await charger();
  if (partage && config.configure && config.moi) { const p = partage; partage = null; ajouter(p.url, p.nom); }
  else if (partage && !config.configure) toast('Ouvre d\'abord le lien d\'invitation, puis partage l\'article de nouveau.', 6000);
  if (imagesPartagees) {
    const images = await lireImagesPartagees();
    if (images.length && config.configure && config.moi) lireCaptures(images);
    else if (!images.length) toast('Capture non reçue : réessaie, ou utilise « Choisir une capture ».', 5000);
  }

  window.addEventListener('online', charger);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') charger(); });
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && (detailId || fenetre)) { detailId = null; fenetre = null; afficher(); } });

  // Chrome change parfois l'adresse du téléphone : on la renvoie au serveur à chaque ouverture.
  if (config.configure && config.moi && rappelsActifs()) enregistrerRappels().catch(() => {});
}

demarrer();
