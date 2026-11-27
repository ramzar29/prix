// Service worker : garde l'app disponible hors ligne et reçoit ce qu'on partage depuis d'autres apps.
// Change VERSION à chaque mise à jour publiée pour que les téléphones prennent la nouvelle version.
const VERSION = 'prix-v6';
const PARTAGE = 'prix-partage'; // captures reçues par « Partager », lues ensuite par app.js
const FICHIERS = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/app.js', 'js/api.js', 'js/graphique.js', 'js/epicerie.js', 'js/lecture.js', 'js/qrcode.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FICHIERS.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(cles => Promise.all(cles.filter(k => k.startsWith('prix-') && k !== VERSION && k !== PARTAGE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/** « Partager » vers l'app (manifest : share_target en POST). Images -> gardées ; lien -> ./?lien=… comme avant. */
async function recevoirPartage(requete) {
  const accueil = new URL('./', self.registration.scope);
  try {
    const form = await requete.formData();
    const images = form.getAll('images').filter(f => f && typeof f !== 'string' && f.size);
    if (images.length) {
      const c = await caches.open(PARTAGE);
      for (const k of await c.keys()) await c.delete(k);
      for (let i = 0; i < images.length; i++) {
        await c.put(new URL('partage/' + Date.now() + '-' + i, self.registration.scope).href,
          new Response(images[i], { headers: { 'Content-Type': images[i].type || 'image/png' } }));
      }
      accueil.searchParams.set('images', String(images.length));
    } else {
      ['lien', 'texte', 'titre'].forEach(champ => {
        const v = form.get(champ);
        if (typeof v === 'string' && v) accueil.searchParams.set(champ, v);
      });
    }
  } catch { /* partage illisible : on ouvre simplement l'app */ }
  return Response.redirect(accueil.href, 303);
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.origin === location.origin && url.searchParams.has('partage')) {
    e.respondWith(recevoirPartage(e.request));
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // serveur Google : direct
  // Ouverture par « Partager » (./?lien=…) : servir la page principale.
  const req = (url.pathname.endsWith('/') && url.search) ? new Request('./') : e.request;
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(rep => {
    if (rep.ok) { const copie = rep.clone(); caches.open(VERSION).then(c => c.put(req, copie)); }
    return rep;
  }).catch(() => caches.match(req).then(r => r || caches.match('./'))));
});
