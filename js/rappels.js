// Rappels : abonnement de ce téléphone aux notifications (envoyées par le script Google, reçues par sw.js).
import { config, appeler } from './api.js';

export const FREQUENCES = [
  ['jamais', 'Jamais'], ['1', 'Chaque jour'], ['2', 'Aux 2 jours'], ['3', 'Aux 3 jours'],
  ['7', 'Chaque semaine'], ['14', 'Aux 2 semaines'], ['30', 'Chaque mois']
];
export const JOURS = [
  ['j1', 'Chaque lundi'], ['j2', 'Chaque mardi'], ['j3', 'Chaque mercredi'], ['j4', 'Chaque jeudi'],
  ['j5', 'Chaque vendredi'], ['j6', 'Chaque samedi'], ['j7', 'Chaque dimanche']
];
export const nomFrequence = f => ([...FREQUENCES, ...JOURS].find(x => x[0] === f) || ['', 'Chaque semaine'])[1];

export const rappelsPossibles = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const rappelsActifs = () => !!config.rappels.endpoint && rappelsPossibles() && Notification.permission === 'granted';

const enOctets = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const enBase64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Service worker de l'app (avec limite de temps : « ready » n'arrive jamais s'il n'est pas installé). */
function serviceWorker() {
  return Promise.race([navigator.serviceWorker.ready,
    new Promise((_, non) => setTimeout(() => non(new Error('app-pas-prete')), 10000))]);
}

/** Abonne ce téléphone (ou met à jour ses réglages) et l'enregistre au serveur. */
export async function enregistrerRappels(changements = {}) {
  const r = { ...config.rappels, ...changements };
  const [sw, { cle }] = await Promise.all([serviceWorker(), appeler('clePush')]);
  let abo = await sw.pushManager.getSubscription();
  if (abo && abo.options.applicationServerKey && enBase64(abo.options.applicationServerKey) !== cle) {
    await abo.unsubscribe();
    abo = null;
  }
  if (!abo) abo = await sw.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: enOctets(cle) });
  await appeler('abonner', { abonnement: abo.toJSON(), nom: config.moi || '', frequence: r.frequence, heure: r.heure,
    ancien: r.endpoint && r.endpoint !== abo.endpoint ? r.endpoint : '' });
  config.rappels = { ...r, endpoint: abo.endpoint };
}

export async function activerRappels() {
  if (await Notification.requestPermission() !== 'granted') throw new Error('permission-refusee');
  await enregistrerRappels();
}

export async function desactiverRappels() {
  const { endpoint } = config.rappels;
  if (endpoint) await appeler('desabonner', { endpoint });
  config.rappels = { ...config.rappels, endpoint: '' };
  try { const abo = await (await serviceWorker()).pushManager.getSubscription(); if (abo) await abo.unsubscribe(); } catch { /* déjà fait */ }
}

/** keepalive : la demande continue même si on ferme l'app pendant le délai. */
export const testerRappels = delai => appeler('essaiNotification', { endpoint: config.rappels.endpoint, delai }, undefined, undefined, { keepalive: true });
