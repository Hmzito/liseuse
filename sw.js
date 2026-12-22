// sw.js : garde tout le site sur l'appareil. La liseuse démarre donc tout de suite, même sans
// réseau ou avec un réseau qui capte mal. Une nouvelle version se télécharge en arrière-plan,
// en entier, puis la page propose de la prendre. (Les PDF sont gardés à part, par la page.)
const VERSION = '22.12.2026 (b0cfb4)'; // écrit à la fabrication : c'est ce qui signale une nouvelle version
const CACHE = 'liseuse-' + VERSION;
const COQUILLE = [
  './', './app.js', './compte.js', './apercus.js', './config.js', './manifest.webmanifest',
  './icones/icone-192.png', './icones/icone-512.png',
  './polices/atkinson-hyperlegible-latin-400-normal.woff2', './polices/atkinson-hyperlegible-latin-700-normal.woff2',
  './pdfjs/pdf.min.js', './pdfjs/pdf.worker.min.js',
  './pdfjs/wasm/openjpeg.wasm', './pdfjs/wasm/jbig2.wasm', './pdfjs/wasm/qcms_bg.wasm',
  './firebase/firebase-app.js', './firebase/firebase-auth.js', './firebase/firebase-firestore.js'
];
const RACINE = new URL('./', self.location).pathname;

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(COQUILLE.map(u => new Request(u, { cache: 'reload' })));
    if (!self.registration.active) await self.skipWaiting(); // première installation : tout de suite
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('liseuse-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('message', e => { if (e.data === 'activer') self.skipWaiting(); });

const garde = (req, o) => caches.open(CACHE).then(c => c.match(req, o));
async function chercherEtGarder(req) {
  const rep = await fetch(req);
  if (rep.ok) { const copie = rep.clone(); caches.open(CACHE).then(c => c.put(req, copie)).catch(() => {}); }
  return rep;
}
// config.js : le seul fichier que tu modifies toi-même. Déjà rempli ici ? On le prend tout de
// suite et on vérifie en arrière-plan s'il a changé. Encore vide ? On demande d'abord au site.
async function configuration(req) {
  const ici = await garde(req, { ignoreSearch: true });
  const texte = ici ? await ici.clone().text() : '';
  const frais = fetch(new Request(req.url, { cache: 'no-cache' })).then(async rep => {
    if (!rep.ok) throw new Error('config ' + rep.status);
    const nouveau = await rep.clone().text();
    if (nouveau !== texte) await (await caches.open(CACHE)).put(req.url, rep.clone());
    return { rep, change: nouveau !== texte };
  });
  if (/apiKey:\s*["'][^"']+["']/.test(texte)) {
    frais.then(async f => { if (f.change) for (const c of await self.clients.matchAll()) c.postMessage('config'); }).catch(() => {});
    return ici;
  }
  if (!ici) return (await frais).rep;
  const attente = new Promise(ok => setTimeout(() => ok(null), 4000));
  return (await Promise.race([frais.catch(() => null), attente]))?.rep || ici;
}
self.addEventListener('fetch', e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith(RACINE)) return; // Google, Firebase, Drive : jamais touchés
  const chemin = u.pathname.slice(RACINE.length);
  if (chemin === 'config.js') e.respondWith(configuration(req));
  else if (req.mode === 'navigate' && (chemin === '' || chemin === 'index.html')) e.respondWith(garde(RACINE).then(r => r || fetch(req)));
  else if (/^(app|compte|apercus)\.js$|^(manifest|icones|polices|pdfjs|firebase)/.test(chemin)) e.respondWith(garde(req, { ignoreSearch: true }).then(r => r || chercherEtGarder(req)));
});
