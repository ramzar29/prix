// Service worker : garde l'app disponible hors ligne.
// Change VERSION à chaque mise à jour publiée pour que les téléphones prennent la nouvelle version.
const VERSION = 'prix-v1';
const FICHIERS = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/app.js', 'js/api.js', 'js/graphique.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FICHIERS.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(cles => Promise.all(cles.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // serveur Google : direct
  // Ouverture par « Partager » (./?lien=…) : servir la page principale.
  const req = (url.pathname.endsWith('/') && url.search) ? new Request('./') : e.request;
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(rep => {
    if (rep.ok) { const copie = rep.clone(); caches.open(VERSION).then(c => c.put(req, copie)); }
    return rep;
  }).catch(() => caches.match(req).then(r => r || caches.match('./'))));
});
