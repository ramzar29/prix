// Suivi de prix — interface.
import { config, cache, attente, appeler, lienInvitation, lienPartageApp, lienItem, lireInvitation, lireCreation, lireItem, extraireLien } from './api.js';
import qrcode from './qrcode.js';
import { graphique, couleurMagasin } from './graphique.js';
import { regrouper, groupeDe, nomMagasin, semblables, dejaSuivi } from './articles.js';
import { FREQUENCES, JOURS, nomFrequence, rappelsPossibles, rappelsActifs, enregistrerRappels, activerRappels, desactiverRappels, testerRappels } from './rappels.js';

const VERSION_APP = 'Prix · v24';
const racine = document.getElementById('app');

let donnees = { articles: [], historique: {}, utilisateurs: [], heure: null, ...(cache.get() || {}) };
let chargement = false;
let erreur = null;
let detailId = null;      // article ouvert (id du groupe de magasins)
let magasinOuvert = null; // magasin déplié dans l'article ouvert
let menuOuvert = false;   // menu ⋮ de l'article ouvert
let fenetre = null;       // 'reglages' | 'aide' | 'installer' | 'qr' (inviter dans ma liste) | 'qr-app' (partager l'app) | null
let retourAide = null;    // fenêtre où revient « Comment ça marche » : 'reglages', ou null (ouverte au lancement)
let aideEnAttente = false; // montrer l'aide quand la fenêtre d'installation se ferme
let partage = null;       // lien reçu par « Partager »
let creation = null;      // lien « Partager l'app » ouvert : { u, c } -> écran « Crée ta liste »
let ajoutEnCours = false;
let rappelsOccupes = false; // activation ou essai des notifications en cours
let saisie = '';          // texte de la case « lien » (gardé entre deux affichages)
let recherche = '';       // texte de la case « chercher un article »
let rechercheEnCours = false;
let resultats = null;     // résultats de la dernière recherche : [{ url, titre, magasin, prix, devise, bloque }]
let coches = new Set();   // url des résultats cochés
let ajoutRecherche = false; // ajout des résultats cochés en cours
let proches = [];         // articles de la liste qui ressemblent à la recherche
let cible = '';           // article à compléter (id du groupe), '' = créer un nouvel article
let jetonPlus = '';       // fiche produit Google : « Trouver plus de magasins »
let plusEtat = '';        // '' | 'en-cours' | 'fait'
let visibles = 5;         // nombre de résultats montrés (bouton « Montrer 5 autres »)
let nomArticle = '';      // nom du nouvel article créé par la recherche (pré-rempli avec la recherche)
let progression = null;   // barre d'ajout : { fait, total, magasin, erreur, fini }
let itemLien = null;      // lien d'un item commun ouvert : { u, c }
let apercu = null;        // ce que montre ce lien sur l'écran « Crée ta liste » : { nom, magasins, dePar } ou { erreur }
const invitationsVues = new Set(); // invitations dont la fenêtre a été fermée (« Plus tard ») : bandeau seulement
let fenetrePartageOuverte = false;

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
const autreDevise = d => /^[A-Z]{3}$/.test(d || '') && d !== 'CAD' ? ' ' + d : ''; // « $ » seul = dollar canadien
const prixMagasin = a => argent(a.prix) + (nb(a.prix) !== null ? autreDevise(a.devise) : '');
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
  if (m === 'code-partage-invalide') return 'Ce lien de partage n\'est plus valide : demande un nouveau lien.';
  if (m === 'trop-de-listes') return 'Le nombre maximum de listes est atteint : demande à la personne qui t\'a partagé l\'app.';
  if (m === 'reserve-principale') return 'Seule la liste principale peut faire ça.';
  if (m === 'nom-manquant') return 'Écris le nom de la liste et ton prénom.';
  if (m === 'liste-introuvable') return 'Cette liste n\'existe plus.';
  if (m === 'recherche-non-configuree') return 'La recherche n\'est pas encore activée : Réglages › Recherche d\'articles (liste principale).';
  if (m === 'recherche-epuisee') return 'Limite de recherches du mois atteinte. Elle revient au début du mois prochain.';
  if (m === 'cle-recherche-invalide') return 'Clé de recherche refusée par SerpApi : vérifie-la et colle-la de nouveau.';
  if (m === 'recherche-indisponible') return 'Le service de recherche ne répond pas. Réessaie plus tard.';
  if (m === 'recherche-trop-courte') return 'Écris au moins 3 lettres (ex. : vivoactive 6).';
  if (m === 'pas-proprietaire') return 'Seule la personne qui a créé cet item peut faire ça. Tu peux t\'en retirer : menu ⋮ › « Me retirer de cet item ».';
  if (m === 'proprietaire') return 'Tu as créé cet item : supprime-le plutôt (menu ⋮).';
  if (m === 'lien-item-invalide') return 'Ce lien d\'item n\'est plus valide : demande un nouveau lien.';
  if (m === 'invitation-introuvable') return 'Cette invitation n\'existe plus.';
  if (m === 'ville-introuvable') return 'Ville introuvable : essaie un autre nom (ex. Lavaltrie, Joliette, Repentigny).';
  if (m === 'serveur-occupe') return 'Le serveur est occupé : réessaie dans une minute.';
  if (m === 'delai-depasse') return 'Le site ne répond pas. Réessaie plus tard, ou entre le prix avec « ✏️ J\'ai vu le prix ».';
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

// ------------------------------------------------------------------ installation sur le bureau

// Chrome (Android) donne cet événement quand l'app peut être installée : on le garde pour le bouton.
let invitationInstaller = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); invitationInstaller = e; });
window.addEventListener('appinstalled', () => {
  invitationInstaller = null;
  toast('App installée sur le bureau ✓');
  if (fenetre === 'installer') fenetre = fenetreApres('installer');
  afficher();
});

const appInstallee = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches ||
  navigator.standalone === true;

/** Bouton « Installer l'app sur le bureau » (rien si l'app est déjà ouverte en mode installé). */
function boutonInstaller(classe = 'secondaire') {
  if (appInstallee()) return null;
  return h('button', { class: classe + ' installer', onclick: async () => {
    if (invitationInstaller) {
      const e = invitationInstaller;
      invitationInstaller = null;
      try { await e.prompt(); await e.userChoice; } catch { /* fenêtre refusée par Chrome */ }
      return;
    }
    const iphone = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    alert(iphone
      ? 'Pour installer l\'app sur le bureau :\n1. Ouvre ce lien dans Safari.\n2. Touche le bouton Partager (carré avec une flèche).\n3. Choisis « Sur l\'écran d\'accueil ».'
      : 'Pour installer l\'app sur le bureau :\n1. Dans Chrome, touche le menu ⋮ (en haut à droite).\n2. Choisis « Ajouter à l\'écran d\'accueil » (ou « Installer l\'application »).\n3. Confirme avec « Installer ».');
  } }, '📲 Installer l\'app sur le bureau');
}

// ------------------------------------------------------------------ données

async function charger() {
  if (!config.configure || chargement) return;
  chargement = true; afficher();
  try {
    await envoyerEnAttente();
    const rep = await appeler('liste');
    donnees = { articles: rep.articles, historique: rep.historique, utilisateurs: rep.utilisateurs, heure: rep.heure,
      heures: rep.heures || donnees.heures, principale: rep.principale !== false, nomListe: rep.nomListe || '',
      codePartage: rep.codePartage || '', listes: rep.listes || [], recherche: rep.recherche || null,
      invitations: rep.invitations || [] };
    cache.set(donnees);
    erreur = null;
  } catch (e) {
    erreur = messageErreur(e);
  } finally {
    chargement = false; afficher();
  }
  montrerPartages();
}

// ------------------------------------------------------------------ items communs

/** Partage un lien : menu du téléphone (texto, Messenger…), sinon copié. */
async function partagerLien(lien, texte) {
  try {
    if (navigator.share) { await navigator.share({ title: 'Suivi de prix', text: texte, url: lien }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(lien); toast('Lien copié ✓'); }
  catch { prompt('Copie ce lien :', lien); }
}

const texteMagasins = m => (m || []).length + ' magasin' + ((m || []).length > 1 ? 's' : '') + ' (' + (m || []).join(', ') + ')';

/** Après le chargement : lien d'item ouvert, puis invitation pas encore vue (une fenêtre à la fois). */
async function montrerPartages() {
  if (!config.configure || !config.moi || fenetre || detailId || fenetrePartageOuverte) return;
  if (itemLien) { await fenetreLienItem(); return; }
  const inv = (donnees.invitations || []).find(i => !invitationsVues.has(i.id));
  if (inv) await fenetreInvitation(inv);
}

/** Fenêtre « X veut partager un item » : Accepter, Refuser ou Plus tard (bandeau en haut de la liste). */
async function fenetreInvitation(inv) {
  fenetrePartageOuverte = true;
  const choix = await fenetreChoix(fermer => h('section', { class: 'feuille fenetre-prix', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Item partagé' },
    h('h2', {}, '🔗 ' + (inv.dePar || 'Quelqu\'un') + ' veut partager un item'),
    h('p', {}, h('strong', {}, '« ' + inv.nomItem + ' »'), h('br'), h('span', { class: 'petit' }, texteMagasins(inv.magasins))),
    h('p', { class: 'petit' }, 'Si tu acceptes, l\'item sera commun : mêmes prix et mêmes magasins pour vous deux. Tu pourras t\'en retirer quand tu veux.'),
    h('div', { class: 'deux-boutons' },
      h('button', { class: 'secondaire', onclick: () => fermer('non') }, 'Refuser'),
      h('button', { class: 'principal', onclick: () => fermer('oui') }, 'Accepter')),
    h('button', { class: 'lien-discret', onclick: () => fermer(null) }, 'Plus tard')));
  fenetrePartageOuverte = false;
  invitationsVues.add(inv.id);
  if (choix) await repondreInvitation(inv, choix === 'oui');
  else afficher();
  montrerPartages();
}

async function repondreInvitation(inv, accepter) {
  const rep = await action('repondre', { id: inv.id, accepter, par: config.moi }, accepter ? '« ' + inv.nomItem + ' » ajouté à ta liste ✓' : 'Invitation refusée');
  if (!rep) return;
  donnees.invitations = (donnees.invitations || []).filter(i => i.id !== inv.id);
  cache.set(donnees);
  afficher();
  if (accepter) charger();
}

/** Bandeau en haut de la liste : invitations pas encore acceptées ni refusées. */
function bandeauInvitations() {
  const liste = donnees.invitations || [];
  if (!liste.length) return null;
  return h('div', { class: 'bandeau-partage' }, liste.map(inv => h('div', { class: 'bandeau-ligne' },
    h('span', {}, '🔗 ', h('strong', {}, inv.dePar || 'Quelqu\'un'), ' partage « ' + inv.nomItem + ' » avec toi'),
    h('span', { class: 'bandeau-boutons' },
      h('button', { class: 'secondaire petit-bouton', onclick: () => repondreInvitation(inv, false) }, 'Refuser'),
      h('button', { class: 'principal petit-bouton', onclick: () => repondreInvitation(inv, true) }, 'Accepter')))));
}

/** Lien d'item ouvert dans une app déjà configurée : l'ajouter à ma liste ? */
async function fenetreLienItem() {
  const lien = itemLien;
  fenetrePartageOuverte = true;
  let info = null;
  try { info = await appeler('apercuItem', { code: lien.c }); }
  catch (e) { toast(messageErreur(e), 6000); }
  itemLien = null;
  if (!info) { fenetrePartageOuverte = false; return; }
  const choix = await fenetreChoix(fermer => h('section', { class: 'feuille fenetre-prix', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Item partagé' },
    h('h2', {}, '📦 Item partagé' + (info.dePar ? ' par ' + info.dePar : '')),
    h('p', {}, h('strong', {}, '« ' + info.nom + ' »'), h('br'), h('span', { class: 'petit' }, texteMagasins(info.magasins))),
    h('p', { class: 'petit' }, 'Il devient commun : mêmes prix et mêmes magasins pour vous deux. Tu pourras t\'en retirer quand tu veux.'),
    h('div', { class: 'deux-boutons' },
      h('button', { class: 'secondaire', onclick: () => fermer(false) }, 'Non merci'),
      h('button', { class: 'principal', onclick: () => fermer(true) }, 'Ajouter à ma liste'))));
  fenetrePartageOuverte = false;
  if (!choix) { montrerPartages(); return; }
  const rep = await action('rejoindreLien', { code: lien.c, par: config.moi }, null);
  if (!rep) return;
  toast(rep.deja ? 'Cet item est déjà dans ta liste.' : '« ' + info.nom + ' » ajouté à ta liste ✓');
  await charger();
  ouvrirArticle(rep.groupe);
}

/** Menu ⋮ › Partager cet item : avec une personne de l'app, ou par lien (texto…). */
async function partagerItem(art) {
  menuOuvert = false; afficher();
  const choix = await fenetreChoix(fermer => {
    const zone = h('div', { class: 'choix-personnes' }, h('p', { class: 'petit' }, 'Chargement des personnes…'));
    const coches = new Set();
    const bouton = h('button', { class: 'principal', disabled: true, onclick: () => fermer({ vers: [...coches] }) }, 'Partager');
    appeler('personnes').then(rep => {
      const dejaLa = new Set(art.communAvec);
      zone.replaceChildren(...(rep.personnes.length ? rep.personnes.map(p => {
        const deja = dejaLa.has(p.nom);
        return h('label', { class: 'choix-personne' + (deja ? ' gris' : '') },
          h('input', { type: 'checkbox', disabled: deja, onchange: e => {
            if (e.target.checked) coches.add(p.cle); else coches.delete(p.cle);
            bouton.disabled = !coches.size;
          } }),
          h('span', {}, h('strong', {}, p.prenoms.length ? p.prenoms.join(', ') : p.nom), h('br'),
            h('span', { class: 'petit' }, p.nom.replace(/ \(.*\)$/, '') + (deja ? ' · déjà commun ✓' : ''))));
      }) : [h('p', { class: 'petit' }, 'Personne d\'autre n\'utilise l\'app pour l\'instant : envoie plutôt le lien.')]));
    }).catch(e => zone.replaceChildren(h('p', { class: 'alerte' }, messageErreur(e))));
    return h('section', { class: 'feuille fenetre-prix', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Partager cet item' },
      h('h2', {}, '🔗 Partager « ' + art.nom + ' »'),
      h('p', { class: 'petit' }, 'L\'item devient commun : mêmes prix et mêmes magasins pour tous.'),
      h('strong', {}, 'Avec une personne de l\'app'),
      zone, bouton,
      h('strong', {}, 'Ou par lien (texto, Messenger, courriel)'),
      h('p', { class: 'petit' }, 'Marche aussi si la personne n\'a pas encore l\'app : elle crée sa liste et l\'item y est déjà.'),
      h('button', { class: 'secondaire', onclick: () => fermer({ lien: true }) }, '📤 Envoyer le lien'),
      h('button', { class: 'lien-discret', onclick: () => fermer(null) }, 'Annuler'));
  });
  if (!choix) return;
  if (choix.vers) {
    const rep = await action('partager', { groupe: art.id, vers: choix.vers, par: config.moi }, null);
    if (rep) toast(rep.envoyees ? 'Invitation envoyée ✓ La personne la verra en ouvrant l\'app.' : 'Déjà partagé (ou invitation déjà envoyée).', 5000);
    return;
  }
  const rep = await action('lienItem', { groupe: art.id }, null);
  if (!rep) return;
  donnees.articles.forEach(a => { if (groupeDe(a) === art.id) a.lienActif = true; });
  cache.set(donnees);
  await partagerLien(lienItem(rep.code), 'Regarde « ' + art.nom + ' » dans l\'app Suivi de prix :');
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

// ------------------------------------------------------------------ recherche d'un article sur internet

const texteCompteur = c => c && c.total ? c.utilise + ' / ' + c.total + ' recherches ce mois-ci' : '';

async function lancerRecherche() {
  if (rechercheEnCours) return;
  const q = recherche.trim();
  if (q.length < 3) { toast('Écris au moins 3 lettres (ex. : vivoactive 6).'); return; }
  if (!navigator.onLine) { toast('Pas de connexion au réseau.'); return; }
  rechercheEnCours = true; resultats = null; coches = new Set(); visibles = 5; progression = null; jetonPlus = ''; plusEtat = ''; afficher();
  nomArticle = q.charAt(0).toUpperCase() + q.slice(1);
  try {
    const rep = await appeler('chercher', { q });
    // D'abord les magasins avec un prix (du moins cher au plus cher), puis ceux à voir sur le site.
    resultats = (rep.resultats || []).slice().sort((a, b) => (nb(a.prix) ?? Infinity) - (nb(b.prix) ?? Infinity));
    jetonPlus = rep.jetonPlus || '';
    proches = semblables(q, resultats.map(r => r.titre), regrouper(donnees.articles)).slice(0, 4);
    cible = proches.length ? proches[0].id : ''; // par défaut : compléter l'article semblable
    donnees.recherche = { ...(donnees.recherche || {}), active: true, compteur: rep.compteur || null };
    cache.set(donnees);
    if (!resultats.length) toast('Aucun magasin trouvé. Essaie avec d\'autres mots.', 5000);
  } catch (e) {
    toast(messageErreur(e), 7000);
  } finally { rechercheEnCours = false; afficher(); }
}

/** « Trouver plus de magasins » : vendeurs de la fiche produit Google (1 recherche de plus), sans doublons. */
async function trouverPlus() {
  if (plusEtat || !jetonPlus || !resultats) return;
  if (!navigator.onLine) { toast('Pas de connexion au réseau.'); return; }
  plusEtat = 'en-cours'; afficher();
  try {
    const rep = await appeler('plusMagasins', { jeton: jetonPlus });
    const hote = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return u; } };
    const vus = new Set(resultats.map(r => hote(r.url)));
    const nouveaux = (rep.resultats || []).filter(r => !vus.has(hote(r.url)) && vus.add(hote(r.url)));
    resultats = resultats.concat(nouveaux).sort((a, b) => (nb(a.prix) ?? Infinity) - (nb(b.prix) ?? Infinity));
    if (nouveaux.length) visibles = Math.max(visibles, Math.min(resultats.length, visibles + 5));
    donnees.recherche = { ...(donnees.recherche || {}), compteur: rep.compteur || (donnees.recherche || {}).compteur };
    cache.set(donnees);
    plusEtat = 'fait';
    toast(nouveaux.length ? nouveaux.length + ' magasin' + (nouveaux.length > 1 ? 's' : '') + ' de plus trouvé' + (nouveaux.length > 1 ? 's' : '') : 'Pas d\'autres magasins trouvés.', 5000);
  } catch (e) {
    plusEtat = '';
    toast(messageErreur(e), 7000);
  } finally { afficher(); }
}

/** Nom de l'article : le titre de la page sans « | Best Buy Canada », « : Amazon.ca »… */
const nomPropre = t => String(t || '').split(/\s[|–—]\s|\s:\s/)[0].trim().slice(0, 150);

/** Ajoute les résultats cochés comme UN article avec plusieurs magasins. */
async function ajouterCoches() {
  if (ajoutRecherche || !resultats) return;
  const art = articleCible();
  const choisis = resultats.filter(r => coches.has(r.url) && !dejaSuivi(art, r.url));
  if (!choisis.length) { toast('Coche au moins un magasin.'); return; }
  const nom = (nomArticle.trim() || recherche.trim()).slice(0, 150);
  ajoutRecherche = true;
  let groupe = art ? art.id : '', faits = 0;
  progression = { fait: 0, total: choisis.length, magasin: choisis[0].magasin };
  afficher();
  try {
    for (const r of choisis) {
      progression = { fait: faits, total: choisis.length, magasin: r.magasin };
      afficher();
      // Le prix de la recherche est envoyé : le serveur ne relit pas la page (plus rapide, aucun site ne fait attendre).
      const rep = await appeler('ajouter', { url: r.url, nom: groupe ? '' : (nom || nomPropre(r.titre)),
        par: config.moi || '', ...(groupe ? { groupe } : {}),
        ...(nb(r.prix) !== null ? { prix: nb(r.prix), devise: r.devise || '' } : {}) });
      remplacerArticle(rep.article);
      if (!groupe) groupe = groupeDe(rep.article);
      // En cas d'arrêt, « Ajouter » reprend avec les magasins restants, dans le même article.
      coches.delete(r.url); cible = groupe;
      faits++;
    }
    progression = { fait: faits, total: choisis.length, fini: true,
      magasin: (faits > 1 ? faits + ' magasins ajoutés' : '1 magasin ajouté') + (art ? ' à « ' + art.nom.slice(0, 40) + ' »' : '') + ' ✓' };
    const fin = progression;
    setTimeout(() => { if (progression === fin) { progression = null; afficher(); } }, 6000);
    resultats = null; coches = new Set(); recherche = ''; proches = []; cible = ''; nomArticle = '';
  } catch (e) {
    progression = { ...progression, fait: faits, erreur: messageErreur(e) };
  } finally {
    ajoutRecherche = false;
    afficher();
    charger();
  }
}

/** L'article à compléter, s'il existe encore dans la liste. */
const articleCible = () => cible ? regrouper(donnees.articles).find(a => a.id === cible) || null : null;

/** « Déjà dans ta liste » : compléter un article semblable ou en créer un nouveau. */
function choixArticle() {
  if (!proches.length) return null;
  const choix = (valeur, texte, detail) => h('label', { class: 'choix' + (cible === valeur ? ' actif' : '') },
    h('input', { type: 'radio', name: 'cible', checked: cible === valeur, disabled: ajoutRecherche,
      onchange: () => { cible = valeur; coches = new Set([...coches].filter(u => !dejaSuivi(articleCible(), u))); afficher(); } }),
    h('div', {}, h('div', {}, texte), detail ? h('div', { class: 'petit' }, detail) : null));
  return h('div', { class: 'choix-article' },
    h('strong', {}, proches.length > 1 ? 'Articles semblables déjà dans ta liste :' : 'Déjà dans ta liste :'),
    ...proches.map(a => choix(a.id, 'Compléter « ' + a.nom.slice(0, 70) + (a.nom.length > 70 ? '…' : '') + ' »',
      a.magasins.map(nomMagasin).join(', '))),
    choix('', 'Créer un nouvel article', ''));
}

function blocRecherche() {
  const champ = h('input', { id: 'champ-recherche', type: 'text', placeholder: 'Ou cherche un article : vivoactive 6', autocomplete: 'off', enterkeyhint: 'search',
    oninput: e => { recherche = e.target.value; },
    onkeydown: e => { if (e.key === 'Enter') { recherche = champ.value; lancerRecherche(); } } });
  champ.value = recherche;
  const ville = nomVille(donnees.recherche && donnees.recherche.ville);
  const compteur = [ville ? 'Près de ' + ville : '', texteCompteur(donnees.recherche && donnees.recherche.compteur)].filter(Boolean).join(' · ');
  return h('div', { class: 'recherche' },
    h('div', { class: 'recherche-ligne' },
      champ,
      h('button', { class: 'secondaire', disabled: rechercheEnCours, onclick: () => { recherche = champ.value; lancerRecherche(); } },
        rechercheEnCours ? 'Recherche…' : '🔎 Chercher')),
    compteur ? h('div', { class: 'compteur' }, compteur) : null,
    rechercheEnCours ? h('p', { class: 'petit' }, 'Recherche des magasins et de leurs prix… (10 à 30 secondes)') : null,
    resultats && resultats.length ? h('div', { class: 'resultats' },
      choixArticle(),
      h('div', { class: 'petit' }, articleCible() ? 'Coche les magasins à ajouter à cet article.' : 'Coche les magasins à suivre : ils seront ajoutés comme un seul article.'),
      resultats.slice(0, visibles).map(r => dejaSuivi(articleCible(), r.url)
        ? h('div', { class: 'resultat suivi' },
          h('input', { type: 'checkbox', checked: true, disabled: true, 'aria-label': 'Déjà suivi' }),
          h('div', { class: 'resultat-texte' },
            h('div', { class: 'resultat-haut' }, h('strong', {}, r.magasin), h('span', { class: 'petit' }, 'déjà suivi ✓')),
            h('div', { class: 'petit resultat-titre' }, r.titre)))
        : h('label', { class: 'resultat' },
        h('input', { type: 'checkbox', checked: coches.has(r.url), disabled: ajoutRecherche,
          onchange: e => { if (e.target.checked) coches.add(r.url); else coches.delete(r.url); afficher(); } }),
        h('div', { class: 'resultat-texte' },
          h('div', { class: 'resultat-haut' },
            h('strong', {}, r.magasin),
            h('span', { class: 'carte-prix' }, nb(r.prix) !== null ? argent(nb(r.prix)) + autreDevise(r.devise) : '—')),
          h('div', { class: 'petit resultat-titre' }, r.titre),
          r.bloque ? h('div', { class: 'petit orange' }, nb(r.prix) !== null ? 'Prix trouvé par Google' : 'Prix à voir sur le site') : null,
          /^https:\/\//.test(r.url) ? h('a', { href: r.url, target: '_blank', rel: 'noopener', class: 'petit', onclick: e => e.stopPropagation() }, 'Voir le site ↗') : null))),
      resultats.length > visibles ? h('button', { class: 'secondaire', onclick: () => { visibles += 5; afficher(); } },
        'Montrer ' + Math.min(5, resultats.length - visibles) + ' autre' + (resultats.length - visibles > 1 ? 's' : '') +
        ' (' + (resultats.length - visibles) + ' de plus)') : null,
      jetonPlus && plusEtat !== 'fait' ? h('button', { class: 'secondaire', disabled: plusEtat === 'en-cours' || ajoutRecherche, onclick: trouverPlus },
        plusEtat === 'en-cours' ? 'Recherche d\'autres magasins…' : '🔎 Trouver plus de magasins (1 recherche)')
        : h('p', { class: 'petit' }, plusEtat === 'fait' ? 'Tous les magasins trouvés sont affichés.' : 'Pas d\'autres magasins trouvés.'),
      articleCible() ? null : h('label', { class: 'nom-article' },
        h('span', { class: 'petit' }, 'Nom de l\'article'),
        champNom()),
      progression && !progression.fini ? barreProgression() : null,
      h('div', { class: 'deux-boutons' },
        h('button', { class: 'principal', disabled: ajoutRecherche || !coches.size, onclick: ajouterCoches },
          ajoutRecherche ? 'Ajout…' : coches.size ? 'Ajouter (' + coches.size + ')' : 'Ajouter'),
        h('button', { class: 'secondaire', disabled: ajoutRecherche, onclick: () => { resultats = null; coches = new Set(); proches = []; cible = ''; progression = null; afficher(); } }, 'Fermer'))) : null,
    progression && progression.fini ? barreProgression() : null);
}

function champNom() {
  const c = h('input', { id: 'champ-nom-article', type: 'text', maxlength: '150', autocomplete: 'off', disabled: ajoutRecherche,
    oninput: e => { nomArticle = e.target.value; } });
  c.value = nomArticle;
  return c;
}

/** Barre d'ajout des magasins : reste affichée pendant tout l'ajout. */
function barreProgression() {
  const p = progression;
  const pct = Math.round(100 * (p.fini ? p.total : p.fait) / Math.max(1, p.total));
  const texte = p.fini ? p.magasin
    : p.erreur ? 'Arrêté à ' + p.magasin + ' (' + p.fait + ' / ' + p.total + ' ajoutés) : ' + p.erreur
      : 'Ajout de ' + p.total + (p.total > 1 ? ' magasins' : ' magasin') + '… ' + (p.fait + 1) + ' / ' + p.total + ' · ' + p.magasin;
  return h('div', { class: 'progression' + (p.erreur ? ' erreur' : p.fini ? ' fini' : ''), role: 'status' },
    h('div', { class: 'progression-piste' }, h('div', { class: 'progression-barre', style: 'width:' + pct + '%' })),
    h('div', { class: 'petit' }, texte));
}

let cleOccupee = false; // enregistrement de la clé de recherche en cours

/** Réglage (liste principale) : clé SerpApi gardée sur le serveur, jamais réaffichée. */
const nomVille = v => String(v || '').split(',')[0];
let villeOccupee = false;

/** Ville de la recherche (une par liste) : les magasins proposés sont autour d'elle. */
function reglageVille() {
  const r = donnees.recherche || {};
  if (!r.active) return null;
  const champ = h('input', { type: 'text', placeholder: 'Ta ville (ex. Lavaltrie)', autocomplete: 'address-level2', maxlength: 60, 'aria-label': 'Ma ville' });
  champ.value = nomVille(r.ville);
  const enregistrer = async () => {
    const v = champ.value.trim();
    if (!v) { toast('Écris ta ville.'); return; }
    if (villeOccupee) return;
    villeOccupee = true; afficher();
    try {
      const rep = await appeler('ville', { ville: v });
      donnees.recherche = { ...r, ville: rep.ville }; cache.set(donnees);
      toast('Recherche autour de ' + rep.ville.replace(/,/g, ', ') + ' ✓');
    } catch (e) { toast(messageErreur(e), 6000); }
    villeOccupee = false; afficher();
  };
  return h('div', { class: 'ligne-reglage empile' },
    h('div', {}, h('strong', {}, '📍 Ma ville'),
      h('div', { class: 'petit' }, 'La recherche propose les magasins autour de cette ville' + (r.ville ? ' (en ce moment : ' + r.ville.replace(/,/g, ', ') + ')' : '') + '. Propre à ta liste.')),
    h('div', { class: 'recherche-ligne' }, champ,
      h('button', { class: 'principal', disabled: villeOccupee, onclick: enregistrer }, villeOccupee ? '…' : 'Enregistrer')));
}

function reglageRecherche() {
  const r = donnees.recherche || {};
  const champ = h('input', { type: 'password', placeholder: 'Colle ici ta clé SerpApi', autocomplete: 'off' });
  const enregistrer = async cle => {
    if (cleOccupee) return;
    cleOccupee = true; afficher();
    try {
      const rep = await appeler('cleRecherche', { cle });
      donnees.recherche = { active: !!cle, compteur: rep.compteur || null }; cache.set(donnees);
      toast(cle ? 'Recherche activée ✓' : 'Clé retirée');
    } catch (e) { toast(messageErreur(e), 7000); }
    cleOccupee = false; afficher();
  };
  return h('div', { class: 'ligne-reglage empile' },
    h('div', {}, h('strong', {}, 'Recherche d\'articles'),
      h('div', { class: 'petit' }, r.active
        ? 'Activée ✓' + (texteCompteur(r.compteur) ? ' · ' + texteCompteur(r.compteur) : '') + '. Commune à toute la famille.'
        : 'Crée un compte gratuit sur serpapi.com (250 recherches par mois), copie « Your Private API Key », puis colle-la ici.')),
    h('div', { class: 'recherche-ligne' }, champ,
      h('button', { class: 'principal', disabled: cleOccupee, onclick: () => { const v = champ.value.trim(); if (!v) { toast('Colle d\'abord la clé.'); return; } enregistrer(v); } },
        cleOccupee ? '…' : 'Enregistrer')),
    r.active ? h('button', { class: 'danger', disabled: cleOccupee, onclick: () => { if (confirm('Retirer la clé ? La recherche ne marchera plus.')) enregistrer(''); } }, 'Retirer la clé') : null);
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
  const idFocus = actif && (actif.id === 'champ-lien' || actif.id === 'champ-recherche' || actif.id === 'champ-nom-article') ? actif.id : null;
  racine.replaceChildren();
  if ((creation || itemLien) && !config.configure) racine.append(ecranCreation());
  else if (!config.configure) racine.append(ecranConfiguration());
  else if (!config.moi) racine.append(ecranPrenom());
  else {
    racine.append(ecranPrincipal());
    if (detailId) racine.append(ecranDetail());
    if (fenetre === 'reglages') racine.append(ecranReglages());
    if (fenetre === 'aide') racine.append(ecranAide());
    if (fenetre === 'installer') racine.append(ecranInstaller());
    if (fenetre === 'qr') racine.append(ecranQR(lienInvitation(), 'Inviter dans ma liste'));
    if (fenetre === 'qr-app') racine.append(ecranQR(lienPartageApp(donnees.codePartage), 'Partager l\'app'));
  }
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
  if (fenetre) fenetre = fenetreApres(fenetre);
  else { detailId = null; magasinOuvert = null; menuOuvert = false; }
  afficher();
});

function entete(titre) {
  return h('header', { class: 'entete' },
    h('h1', {}, titre),
    h('button', { class: 'icone' + (chargement ? ' tourne' : ''), 'aria-label': 'Actualiser', onclick: charger }, '↻'),
    h('button', { class: 'icone', 'aria-label': 'Réglages', onclick: () => { fenetre = 'reglages'; afficher(); } }, '⚙'));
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

/** Lien « Partager l'app » : la personne crée sa propre liste (vide). */
function ecranCreation() {
  const nom = h('input', { type: 'text', placeholder: 'Nom de la liste (ex. Liste de Julie)', maxlength: 40, autocomplete: 'off', 'aria-label': 'Nom de la liste' });
  const prenom = h('input', { type: 'text', placeholder: 'Ton prénom', maxlength: 40, autocomplete: 'given-name', 'aria-label': 'Ton prénom' });
  let occupe = false;
  const bouton = h('button', { class: 'principal', onclick: async () => {
    const n = nom.value.trim(), p = prenom.value.trim();
    if (!n || !p) { toast('Écris le nom de la liste et ton prénom.'); return; }
    if (occupe) return;
    occupe = true; bouton.disabled = true; bouton.textContent = 'Création…';
    try {
      const lien = creation || itemLien;
      const rep = await appeler('creerListe', itemLien ? { codeItem: itemLien.c, nom: n, par: p } : { code: creation.c, nom: n, par: p }, lien.u, 'creation');
      config.enregistrer(lien.u, rep.jeton);
      config.moi = p;
      creation = null; itemLien = null; apercu = null;
      if (rep.groupe) detailId = rep.groupe;
      donnees = { articles: [], historique: {}, utilisateurs: [p], heure: null, principale: false, nomListe: rep.nom };
      cache.set(donnees);
      toast('Ta liste « ' + rep.nom + ' » est prête ✓', 5000);
      if (!rep.groupe) fenetresOuverture();
      else if (!appInstallee()) { config.installProposee = true; fenetre = 'installer'; }
      afficher();
      charger();
    } catch (e) {
      toast(messageErreur(e), 7000);
      occupe = false; bouton.disabled = false; bouton.textContent = 'Créer ma liste';
    }
  } }, 'Créer ma liste');
  if (itemLien && !apercu) {
    apercu = { attente: true };
    appeler('apercuItem', { code: itemLien.c }, itemLien.u, 'apercu')
      .then(rep => { apercu = rep; }).catch(e => { apercu = { erreur: messageErreur(e) }; }).finally(afficher);
  }
  if (itemLien) bouton.textContent = 'Créer ma liste et ajouter l\'item';
  const carteItem = !itemLien ? null : apercu && apercu.nom
    ? h('div', { class: 'carte item-partage' }, h('div', { class: 'carte-nom' }, '📦 ' + apercu.nom),
      h('div', { class: 'carte-info' }, (apercu.dePar ? 'Partagé par ' + apercu.dePar + ' · ' : '') + texteMagasins(apercu.magasins)))
    : apercu && apercu.erreur ? h('p', { class: 'alerte' }, apercu.erreur) : h('p', { class: 'petit' }, 'Chargement de l\'item…');
  return h('main', { class: 'accueil' },
    h('div', { class: 'logo' }, '$↓'),
    h('h1', {}, itemLien ? 'Un item partagé avec toi' : 'Crée ta liste'),
    carteItem,
    h('p', {}, itemLien ? 'Crée ta liste pour suivre son prix. L\'item sera commun : mêmes prix pour vous deux. Le reste de ta liste est à toi.'
      : 'Suis le prix des articles qui t\'intéressent. Ta liste est à toi : les autres ne la voient pas.'),
    nom, prenom, bouton);
}

function ecranPrenom() {
  const champ = h('input', { type: 'text', placeholder: 'Ton prénom', maxlength: 40, autocomplete: 'given-name' });
  const choisir = async nom => {
    nom = String(nom || '').trim();
    if (!nom) { toast('Écris ton prénom.'); return; }
    config.moi = nom;
    if (!partage && !itemLien) fenetresOuverture();
    afficher();
    await action('ajouterUtilisateur', { nom });
    if (rappelsActifs()) enregistrerRappels().catch(() => {});
    if (partage) { const p = partage; partage = null; ajouter(p.url, p.nom); }
    montrerPartages();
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
    entete(donnees.principale === false && donnees.nomListe ? donnees.nomListe : 'Suivi de prix'),
    h('main', { class: 'principal-contenu' },
      h('div', { class: 'ajout' },
        champ,
        h('div', { class: 'ajout-boutons' },
          navigator.clipboard && navigator.clipboard.readText ? h('button', { class: 'principal', onclick: coller }, '📋 Coller')
            : h('button', { class: 'principal', onclick: valider }, 'Ajouter'))),
      bandeauInvitations(),
      blocRecherche(),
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
        art.commun || !art.proprietaire ? h('span', { class: 'etiquette bleu' }, '🔗 commun') : null,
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
    } }, '🧩 Joindre à un autre article') : null,
    h('button', { class: 'ligne-menu', onclick: () => partagerItem(art) }, '🔗 Partager cet item'),
    art.proprietaire && art.lienActif ? h('button', { class: 'ligne-menu', onclick: async () => {
      if (!confirm('Arrêter le partage par lien ? Le lien envoyé ne marchera plus. Ceux qui ont déjà l\'item le gardent.')) return;
      const rep = await action('arreterLien', { groupe: art.id }, 'Lien désactivé ✓');
      if (rep) { donnees.articles.forEach(a => { if (groupeDe(a) === art.id) a.lienActif = false; }); cache.set(donnees); afficher(); }
    } }, '⛔ Arrêter le partage par lien') : null,
    !art.proprietaire ? h('button', { class: 'ligne-menu rouge', onclick: async () => {
      if (!confirm('Te retirer de « ' + art.nom + ' » ? Il disparaît de ta liste seulement : les autres le gardent.')) return;
      const rep = await action('quitter', { groupe: art.id }, 'Retiré de ta liste');
      if (rep) { donnees.articles = donnees.articles.filter(x => groupeDe(x) !== art.id); cache.set(donnees); ouvrirArticle(null); }
    } }, '🚪 Me retirer de cet item') : h('button', { class: 'ligne-menu rouge', onclick: async () => {
      const n = art.magasins.length;
      if (!confirm((art.commun ? 'Cet item est commun avec ' + art.communAvec.length + ' liste' + (art.communAvec.length > 1 ? 's' : '') + ' : il sera supprimé pour tout le monde.\n\n' : '')
        + 'Supprimer « ' + art.nom + ' » de la liste' + (n > 1 ? ', avec ses ' + n + ' magasins' : '') + ' ?')) return;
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
      art.commun || !art.proprietaire ? h('p', { class: 'commun-avec' }, '🔗 Item commun avec : ' + (art.communAvec.join(' · ') || '—')) : null,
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
          h('span', { class: 'petit' }, [p.dispo === 'rupture' ? 'rupture' : '', p.source === 'claude' ? 'lu par Claude' : '', p.source === 'recherche' ? 'prix de la recherche' : '',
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
        h('span', { class: 'petit' + (a.statut === 'a-verifier' ? ' orange' : '') }, etat),
        a.promo && !ouvert ? h('span', { class: 'petit promo-court' }, '🏷️ ' + a.promo.split(' · ')[0]) : null),
      a.dispo === 'rupture' ? h('span', { class: 'etiquette rouge' }, 'Rupture') : null,
      h('strong', {}, prixMagasin(a)),
      seul ? null : h('span', { class: 'fleche', 'aria-hidden': 'true' }, ouvert ? '▴' : '▾')),
    !ouvert ? null : h('div', {},
      a.statut === 'a-verifier' ? h('p', { class: 'alerte douce' },
        (a.raison || 'Prix introuvable') + '. Ouvre la page puis touche « J\'ai vu le prix » pour l\'entrer toi-même.') : null,
      a.promo ? h('p', { class: 'promo' }, '🏷️ ' + a.promo) : null,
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
          if (rep) {
            const r = rep.article;
            toast(nb(r.prix) && r.statut === 'ok' ? 'Prix : ' + prixMagasin(r)
              : (r.raison === 'Le site bloque la lecture automatique' ? nomMagasin(r) + ' bloque la lecture automatique'
                : 'Prix introuvable') + ' : regarde le prix sur le site, puis touche « ✏️ J\'ai vu le prix ».', 7000);
            charger();
          }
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

let listesOccupees = false; // retrait d'une liste / nouveau lien de partage en cours

/** Liste principale seulement : les listes créées avec « Partager l'app ». */
function reglageListes() {
  const listes = donnees.listes || [];
  const faire = async (nom, donneesAction, succes) => {
    if (listesOccupees) return;
    listesOccupees = true; afficher();
    try {
      const rep = await appeler(nom, donneesAction);
      if (rep.listes) donnees.listes = rep.listes;
      if (rep.codePartage) donnees.codePartage = rep.codePartage;
      cache.set(donnees);
      toast(succes);
    } catch (e) { toast(messageErreur(e), 7000); }
    listesOccupees = false; afficher();
  };
  return h('div', { class: 'ligne-reglage empile' },
    h('div', {}, h('strong', {}, 'Listes créées'),
      h('div', { class: 'petit' }, listes.length ? 'Visible par toi seulement. Retirer une liste coupe son accès (ses données restent dans la feuille Google).'
        : 'Aucune pour l\'instant. Elles apparaîtront ici quand quelqu\'un créera sa liste avec « Partager l\'app ».')),
    listes.map(l => h('div', { class: 'ligne-liste' },
      h('div', {}, h('div', {}, l.nom), h('div', { class: 'petit' }, l.articles + ' article' + (l.articles > 1 ? 's' : '') + ' · par ' + l.creePar + ' · ' + jour(l.creeLe))),
      h('button', { class: 'danger', disabled: listesOccupees, onclick: () => {
        if (confirm('Retirer la liste « ' + l.nom + ' » ? Ses liens ne marcheront plus.')) faire('retirerListe', { id: l.id }, 'Liste retirée');
      } }, 'Retirer'))),
    h('button', { class: 'secondaire', disabled: listesOccupees, onclick: () => {
      if (confirm('Créer un nouveau lien « Partager l\'app » ? L\'ancien lien ne permettra plus de créer de liste (les listes déjà créées continuent de marcher).'))
        faire('nouveauCodePartage', {}, 'Nouveau lien de partage prêt ✓');
    } }, listesOccupees ? 'Un instant…' : 'Nouveau lien de partage'));
}

let heuresOccupees = false; // enregistrement des heures de vérification en cours

/** Heures de la vérification automatique (communes à tous : enregistrées sur le serveur). */
function reglageVerification() {
  const heures = Array.isArray(donnees.heures) && donnees.heures.length ? donnees.heures : [5, 13];
  if (donnees.principale === false) {
    return h('div', { class: 'ligne-reglage' },
      h('div', {}, h('strong', {}, 'Vérification automatique'),
        h('div', { class: 'petit' }, 'Chaque jour vers ' + heures.map(x => x + ' h').join(', ').replace(/, ([^,]*)$/, ' et $1') + '. Les articles « À vérifier » (souvent Amazon) : touche « J\'ai vu le prix » dans l\'article.')));
  }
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
  const partager = partagerLien;
  const inviter = () => partager(lienInvitation(), 'Rejoins ma liste dans l\'app Suivi de prix avec ce lien :');
  const partagerApp = () => {
    if (!donnees.codePartage) { toast('Actualise d\'abord la liste (↻), puis réessaie.'); return; }
    partager(lienPartageApp(donnees.codePartage), 'Installe l\'app Suivi de prix et crée ta propre liste avec ce lien :');
  };
  return h('div', { class: 'fond', onclick: e => { if (e.target === e.currentTarget) fermer(); } },
    h('section', { class: 'feuille' },
      h('div', { class: 'feuille-entete' },
        h('h2', {}, 'Réglages'),
        h('button', { class: 'icone', 'aria-label': 'Fermer', onclick: fermer }, '✕')),
      h('div', { class: 'ligne-reglage' },
        h('div', {}, h('strong', {}, 'Je suis'), h('div', { class: 'petit' }, config.moi)),
        h('button', { class: 'secondaire', onclick: () => { config.moi = null; fenetre = null; afficher(); } }, 'Changer')),
      appInstallee() ? null : h('div', { class: 'ligne-reglage empile' },
        h('div', {}, h('strong', {}, 'Installer l\'app'), h('div', { class: 'petit' }, 'Ajoute l\'icône Prix sur le bureau du téléphone : l\'app s\'ouvre alors comme une vraie app.')),
        boutonInstaller('principal')),
      h('button', { class: 'ligne-reglage ligne-aide', onclick: () => { retourAide = 'reglages'; fenetre = 'aide'; afficher(); } },
        h('strong', {}, '❓ Comment ça marche'), h('span', { 'aria-hidden': 'true' }, '›')),
      donnees.principale === false && donnees.nomListe ? h('div', { class: 'ligne-reglage' },
        h('div', {}, h('strong', {}, 'Ma liste'), h('div', { class: 'petit' }, donnees.nomListe))) : null,
      h('div', { class: 'ligne-reglage empile' },
        h('div', {}, h('strong', {}, 'Inviter dans ma liste'), h('div', { class: 'petit' }, 'Pour ta famille : la personne voit et modifie TA liste. Envoie le lien par texto, ou fais scanner le code QR. Elle l\'ouvre dans Chrome, puis « Ajouter à l\'écran d\'accueil ».')),
        h('div', { class: 'deux-boutons' },
          h('button', { class: 'principal', onclick: inviter }, 'Partager le lien'),
          h('button', { class: 'secondaire', onclick: () => { fenetre = 'qr'; afficher(); } }, 'Code QR'))),
      h('div', { class: 'ligne-reglage empile' },
        h('div', {}, h('strong', {}, 'Partager l\'app'), h('div', { class: 'petit' }, 'La personne crée SA propre liste, vide. Elle ne voit pas la tienne, et tu ne vois pas la sienne.')),
        h('div', { class: 'deux-boutons' },
          h('button', { class: 'principal', onclick: partagerApp }, 'Partager le lien'),
          h('button', { class: 'secondaire', onclick: () => { if (!donnees.codePartage) { toast('Actualise d\'abord la liste (↻), puis réessaie.'); return; } fenetre = 'qr-app'; afficher(); } }, 'Code QR'))),
      donnees.principale === false ? null : reglageListes(),
      donnees.principale === false ? null : reglageRecherche(),
      reglageVille(),
      reglageRappels(),
      reglageVerification(),
      h('div', { class: 'ligne-reglage' },
        h('div', {}, h('strong', {}, 'Déconnecter ce téléphone'), h('div', { class: 'petit' }, 'Il faudra rouvrir le lien d\'invitation.')),
        h('button', { class: 'danger', onclick: async () => { if (confirm('Déconnecter ce téléphone ?')) { if (config.rappels.endpoint) await desactiverRappels().catch(() => {}); config.oublier(); donnees = { articles: [], historique: {}, utilisateurs: [], heure: null }; fenetre = null; afficher(); } } }, 'Déconnecter')),
      h('p', { class: 'pied' }, VERSION_APP)));
}

/** « Comment ça marche » : résumé des fonctions, une section dépliée à la fois. */
function ecranAide() {
  const fermer = () => { fenetre = fenetreApres('aide'); afficher(); };
  const principale = donnees.principale !== false;
  const heures = (Array.isArray(donnees.heures) && donnees.heures.length ? donnees.heures : [5, 13])
    .map(x => x + ' h').join(', ').replace(/, ([^,]*)$/, ' et $1');
  const section = (titre, ...lignes) => h('details', { class: 'aide', name: 'aide' },
    h('summary', {}, titre), ...lignes.filter(Boolean).map(l => h('p', {}, l)));
  return h('div', { class: 'fond', onclick: e => { if (e.target === e.currentTarget) fermer(); } },
    h('section', { class: 'feuille' },
      h('div', { class: 'feuille-entete' },
        h('h2', {}, 'Comment ça marche'),
        h('button', { class: 'icone', 'aria-label': 'Fermer', onclick: fermer }, '✕')),
      section('🏷️ Ajouter un article',
        'Colle le lien d\'un article dans la case en haut (ou touche « 📋 Coller »).',
        'Plus rapide : dans Amazon ou Chrome, touche « Partager » puis « Prix ».',
        'Le prix est lu tout de suite, si le site le permet.'),
      section('🏬 Plusieurs magasins pour un article',
        'Ouvre l\'article puis touche « ＋ Ajouter un magasin » et colle le lien de l\'autre magasin.',
        'Le grand prix en haut est le meilleur : en stock et en dollars canadiens d\'abord. Chaque magasin a sa couleur dans le graphique.',
        'Article ajouté deux fois ? Menu ⋮ › « 🔗 Joindre à un autre article » : l\'historique est gardé.'),
      section('📉 Historique et graphique',
        'Une ligne est notée seulement quand le prix ou la disponibilité change.',
        'Dans la liste : ↓ en vert = baisse, ↑ en rouge = hausse, par rapport au prix précédent.',
        'Dans l\'article : plus bas et plus haut prix vus, graphique par magasin, et « Historique complet » en bas.'),
      section('⚠️ Articles « À vérifier »',
        'Certains sites (Amazon, Canadian Tire…) bloquent la lecture automatique : l\'article passe « À vérifier ».',
        'Ouvre l\'article, touche le magasin, puis « Ouvrir chez … ↗ » pour voir le prix et « ✏️ J\'ai vu le prix » pour l\'entrer.',
        '« Relire le prix » relance la lecture automatique tout de suite.'),
      section('⏰ Vérification automatique',
        'Chaque jour vers ' + heures + ', le serveur relit le prix de tous les articles (Google la lance dans l\'heure qui suit).',
        principale ? 'Tu peux changer ces heures dans Réglages › Vérification automatique.' : 'Les heures sont choisies par la personne qui t\'a partagé l\'app.'),
      section('🔔 Rappels',
        'Active-les dans Réglages : une notification te rappelle d\'aller voir les prix « À vérifier ».',
        'Choisis la fréquence (chaque jour, chaque semaine, un jour précis…) et l\'heure pour ce téléphone.',
        'Dans un article, menu ⋮ › « 🔔 Me rappeler de vérifier » change la fréquence pour cet article seulement.',
        'Le rappel d\'un article va à la personne qui l\'a ajouté.'),
      section('🔎 Filtres',
        'Sous la case du lien : « Tous », un bouton par prénom (articles ajoutés par cette personne) et « À vérifier ».'),
      section('✏️ Renommer, supprimer',
        'Touche le nom de l\'article (✎) pour le renommer, ou menu ⋮ › « ✏️ Renommer ».',
        'Menu ⋮ › « 🗑️ Supprimer l\'article ». Pour un seul magasin : touche-le puis « Retirer ce magasin ».'),
      section('👨‍👩‍👧 Inviter ou partager',
        '« Inviter dans ma liste » : pour ta famille, la personne voit et modifie TA liste.',
        '« Partager l\'app » : la personne crée SA propre liste, vide. Vous ne voyez pas la liste l\'un de l\'autre.',
        'Un seul item : dans sa fiche, menu ⋮ › « 🔗 Partager cet item ». Il devient commun (mêmes prix pour tous) ; l\'autre peut s\'en retirer.',
        principale ? 'Réglages › Listes créées : vois les listes des autres, retire-en une, ou crée un nouveau lien de partage.' : null,
        'Un lien peut aussi être montré en code QR à scanner avec l\'appareil photo.'),
      section('📱 Installer l\'app',
        'Réglages › Installer l\'app › « 📲 Installer l\'app sur le bureau » (quand l\'app est ouverte dans Chrome) : l\'icône Prix apparaît sur le bureau.',
        'Sinon, dans Chrome : menu ⋮ › « Ajouter à l\'écran d\'accueil ».',
        'Après une mise à jour : ferme complètement l\'app puis rouvre-la. La version est écrite en bas des Réglages.'),
      h('label', { class: 'case-aide' },
        h('input', { type: 'checkbox', checked: config.aideOuverture, onchange: e => {
          config.aideOuverture = e.target.checked;
          toast(e.target.checked ? 'S\'affichera à l\'ouverture de l\'app' : 'Ne s\'affichera plus à l\'ouverture (toujours dans Réglages)');
        } }),
        'Afficher à l\'ouverture'),
      h('button', { class: 'secondaire large', onclick: fermer }, retourAide === 'reglages' ? 'Retour' : 'Fermer')));
}

/** Fenêtre montrée une seule fois : installer l'app sur le bureau (toujours offert dans Réglages). */
function ecranInstaller() {
  const fermer = () => { fenetre = fenetreApres('installer'); afficher(); };
  return h('div', { class: 'fond', onclick: e => { if (e.target === e.currentTarget) fermer(); } },
    h('section', { class: 'feuille' },
      h('div', { class: 'feuille-entete' },
        h('h2', {}, 'Installer l\'app'),
        h('button', { class: 'icone', 'aria-label': 'Fermer', onclick: fermer }, '✕')),
      h('p', { class: 'grande-icone', 'aria-hidden': 'true' }, '📲'),
      h('p', {}, 'Ajoute l\'icône Prix sur le bureau du téléphone : l\'app s\'ouvrira comme une vraie app.'),
      h('div', { class: 'boutons-colonne' },
        boutonInstaller('principal'),
        h('button', { class: 'secondaire', onclick: fermer }, 'Plus tard')),
      h('p', { class: 'petit' }, 'Tu pourras le faire plus tard dans Réglages › Installer l\'app.')));
}

/** Ce qui s'affiche quand on ferme une fenêtre (✕, Retour du téléphone, Échap). */
function fenetreApres(f) {
  if (f === 'qr' || f === 'qr-app') return 'reglages';
  if (f === 'aide') { const r = retourAide; retourAide = null; return r; }
  if (f === 'installer' && aideEnAttente) { aideEnAttente = false; retourAide = null; return 'aide'; }
  return null;
}

/** À l'ouverture de l'app (ou à l'arrivée dans sa liste) : installation (une seule fois), puis « Comment ça marche ». */
function fenetresOuverture() {
  if (!config.configure || !config.moi || fenetre || detailId) return;
  const aide = config.aideOuverture;
  if (!appInstallee() && !config.installProposee) {
    config.installProposee = true; // montrée une seule fois, même si on la ferme sans installer
    fenetre = 'installer';
    aideEnAttente = aide;
  } else if (aide) {
    retourAide = null;
    fenetre = 'aide';
  }
}

/** Code QR du lien d'invitation, fabriqué sur le téléphone (le lien contient le code d'accès : aucun site externe). */
function ecranQR(lien, titre) {
  const fermer = () => { fenetre = 'reglages'; afficher(); };
  const qr = qrcode(0, 'M');
  qr.addData(lien, 'Byte');
  qr.make();
  const n = qr.getModuleCount(), marge = 4, taille = 8;
  const toile = document.createElement('canvas');
  toile.width = toile.height = (n + marge * 2) * taille;
  toile.className = 'code-qr';
  toile.setAttribute('role', 'img');
  toile.setAttribute('aria-label', 'Code QR : ' + titre);
  const c = toile.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, toile.width, toile.height);
  c.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++)
    if (qr.isDark(r, k)) c.fillRect((k + marge) * taille, (r + marge) * taille, taille, taille);
  return h('div', { class: 'fond', onclick: e => { if (e.target === e.currentTarget) fermer(); } },
    h('section', { class: 'feuille' },
      h('div', { class: 'feuille-entete' },
        h('h2', {}, 'Code QR · ' + titre),
        h('button', { class: 'icone', 'aria-label': 'Fermer', onclick: fermer }, '✕')),
      h('div', { class: 'zone-qr' }, toile),
      h('p', { class: 'petit' }, 'Avec l\'appareil photo de l\'autre téléphone, vise ce code puis touche le lien qui apparaît. Il s\'ouvre dans Chrome : faire ensuite « Ajouter à l\'écran d\'accueil ».'),
      h('p', { class: 'petit' }, '🔒 Ce code donne accès à l\'app : ne le montre qu\'aux personnes de confiance.'),
      h('button', { class: 'secondaire', onclick: fermer }, 'Retour')));
}

// ------------------------------------------------------------------ démarrage

let rappelOuvert = '';     // notification touchée : id de l'article, ou 'tous'

/** Notification touchée : ouvre l'article, ou la liste « À vérifier » s'il y en a plusieurs. */
function ouvrirRappel(article) {
  if (!config.configure || !config.moi) return;
  fenetre = null; detailId = null; magasinOuvert = null; menuOuvert = false;
  const trouve = donnees.articles.find(a => a.id === article || groupeDe(a) === article);
  if (trouve) detailId = groupeDe(trouve);
  else config.filtre = donnees.articles.some(a => a.statut === 'a-verifier') ? 'a-verifier' : 'tous';
  afficher();
}

function lireDemarrage() {
  const inv = lireInvitation(location.hash);
  const cree = lireCreation(location.hash);
  const item = lireItem(location.hash);
  if (item) itemLien = item;
  if (cree && !config.configure) creation = cree;
  else if (cree) setTimeout(() => toast('Ce téléphone a déjà une liste. Pour en créer une autre : Réglages › Déconnecter, puis rouvre le lien.', 8000), 300);
  const params = new URLSearchParams(location.search);
  rappelOuvert = params.get('rappel') || '';
  const lien = extraireLien(params.get('lien'), params.get('texte'), params.get('titre'));
  if (lien) {
    const titre = (params.get('titre') || '').trim();
    partage = { url: lien, nom: titre && !/^https?:/i.test(titre) ? titre.slice(0, 150) : '' };
  }
  if (inv || cree || item || lien || location.search || location.hash) history.replaceState(null, '', location.pathname);
  return inv;
}

async function demarrer() {
  const inv = lireDemarrage();
  if (!rappelOuvert && !partage && !itemLien) fenetresOuverture();
  afficher();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', e => {
      if (e.data && e.data.rappel) ouvrirRappel(e.data.article);
      if (e.data && e.data.partage) charger();
    });
  }
  if (inv) await connecter(inv);
  if (rappelOuvert) ouvrirRappel(rappelOuvert);
  if (config.configure) await charger();
  if (partage && config.configure && config.moi) { const p = partage; partage = null; ajouter(p.url, p.nom); }
  else if (partage && !config.configure) toast('Ouvre d\'abord le lien d\'invitation, puis partage l\'article de nouveau.', 6000);

  window.addEventListener('online', charger);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') charger(); });
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (fenetre) { fenetre = fenetreApres(fenetre); afficher(); }
    else if (detailId) { detailId = null; afficher(); }
  });

  // Chrome change parfois l'adresse du téléphone : on la renvoie au serveur à chaque ouverture.
  if (config.configure && config.moi && rappelsActifs()) enregistrerRappels().catch(() => {});
}

demarrer();
