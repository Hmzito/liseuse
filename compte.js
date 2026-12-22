// compte.js : la connexion Google, la synchro (Firestore) et l'accès à Google Drive.
// Le reste du site n'utilise que les fonctions exportées ici.

// Le contenu de config.js. S'il redevient vide (en mettant le site à jour, le modèle du zip a
// remplacé le tien), cet appareil garde le dernier qui était rempli, et la page te prévient.
const remplie = c => !!(c?.firebase?.apiKey && c.firebase.projectId);
let C = window.LISEUSE_CONFIG || {};
let perdue = false;
try {
  if (remplie(C)) localStorage.setItem('liseuse:config', JSON.stringify(C));
  else { const g = JSON.parse(localStorage.getItem('liseuse:config') || 'null'); if (remplie(g)) { C = g; perdue = true; } }
} catch { /* rien */ }
export const configPerdue = perdue;
export const texteConfig = () => `// Configuration de ta liseuse.\nwindow.LISEUSE_CONFIG = ${JSON.stringify(C, null, 2)};\n`;
export const configure = remplie(C);
export const driveConfigure = configure && !!C.googleClientId;
const SCOPE_DRIVE = 'https://www.googleapis.com/auth/drive.readonly';
const attendre = ms => new Promise(r => setTimeout(r, ms));

// ---------- Compte (Firebase Auth) ----------
let fb = null; // { auth, db, a : module auth, f : module firestore }
const ecouteurs = new Set();
export const etat = { utilisateur: null, uid: null, email: '', nom: '', pret: false };

export async function demarrer() {
  if (!configure || fb) return !!fb;
  const [app, a, f] = await Promise.all([
    import('./firebase/firebase-app.js'),
    import('./firebase/firebase-auth.js'),
    import('./firebase/firebase-firestore.js')
  ]);
  const appli = app.initializeApp(C.firebase);
  const auth = a.getAuth(appli);
  try { await a.setPersistence(auth, a.browserLocalPersistence); } catch { /* garde la persistance par défaut */ }
  let db;
  try {
    db = f.initializeFirestore(appli, {
      localCache: f.persistentLocalCache({ tabManager: f.persistentMultipleTabManager() }),
      ignoreUndefinedProperties: true
    });
  } catch { db = f.getFirestore(appli); }
  fb = { auth, db, a, f };
  a.onAuthStateChanged(auth, u => {
    etat.utilisateur = u || null;
    etat.uid = u?.uid || null;
    etat.email = u?.email || '';
    etat.nom = u?.displayName || '';
    etat.pret = true;
    for (const e of ecouteurs) { try { e(u); } catch (err) { console.warn(err); } }
  });
  return true;
}
export const surChangement = fn => { ecouteurs.add(fn); };
export const connecte = () => !!(fb && etat.uid);

export async function connecter() {
  if (!fb) await demarrer();
  const { GoogleAuthProvider, signInWithPopup } = fb.a;
  const p = new GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(fb.auth, p);
}
export async function deconnecter() {
  oublierDrive(false); // l'accord donné à Google reste valable pour tes autres appareils
  await fb.a.signOut(fb.auth);
}

// ---------- Synchro (Firestore) : tout est rangé sous users/<ton id>/ ----------
// Rappel : Firestore refuse un tableau placé directement dans un tableau.
const ref = segments => fb.f.doc(fb.db, 'users', etat.uid, ...segments);
export async function lire(...segments) {
  const d = await fb.f.getDoc(ref(segments));
  return d.exists() ? d.data() : null;
}
// Fusionne les champs dans le document (le crée s'il n'existe pas). Sans réseau, l'envoi
// est gardé sur l'appareil et part tout seul au retour du réseau.
export async function fusionner(champs, ...segments) { return fb.f.setDoc(ref(segments), champs, { merge: true }); }
// Remplace tout le document.
export async function remplacer(donnees, ...segments) { return fb.f.setDoc(ref(segments), donnees); }
export async function effacer(...segments) { return fb.f.deleteDoc(ref(segments)); }
// Une « écoute » : prévient à chaque changement, d'où qu'il vienne. Rend la fonction qui l'arrête.
// infos.cache : le serveur n'a pas encore confirmé ; infos.attente : un envoi d'ici est en route.
const infos = s => ({ cache: s.metadata.fromCache, attente: s.metadata.hasPendingWrites });
export function ecouter(segments, recu, erreur) {
  return fb.f.onSnapshot(ref(segments), { includeMetadataChanges: true }, s => recu(s.exists() ? s.data() : null, infos(s)), erreur);
}
export function ecouterDocs(recu, erreur) {
  const { collection, query, orderBy, limit, onSnapshot } = fb.f;
  const q = query(collection(fb.db, 'users', etat.uid, 'docs'), orderBy('maj', 'desc'), limit(400));
  return onSnapshot(q, { includeMetadataChanges: true }, s => recu(s.docs.map(d => ({ cle: d.id, ...d.data() })), infos(s)), erreur);
}

// ---------- Google Drive : l'autorisation (jeton d'une heure) ----------
const jeton = { valeur: null, expire: 0, client: null, attente: null, script: null };
try {
  const j = JSON.parse(localStorage.getItem('liseuse:jeton') || 'null');
  if (j && j.exp > Date.now() + 60000) { jeton.valeur = j.t; jeton.expire = j.exp; }
} catch { /* rien */ }
export const driveAutorise = () => !!jeton.valeur && Date.now() < jeton.expire - 60000;

function chargerGIS() {
  return jeton.script ??= new Promise((ok, ko) => {
    if (window.google?.accounts?.oauth2) { ok(); return; }
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => ok();
    s.onerror = () => { jeton.script = null; ko(new Error('gis')); };
    document.head.append(s);
  });
}
// À appeler tôt : la fenêtre d'autorisation doit s'ouvrir directement depuis un clic.
export function prechargerDrive() { if (driveConfigure) chargerGIS().catch(() => {}); }

function memoriser(t, secondes) {
  jeton.valeur = t;
  jeton.expire = Date.now() + secondes * 1000;
  try { localStorage.setItem('liseuse:jeton', JSON.stringify({ t, exp: jeton.expire })); } catch { /* rien */ }
}
function oublierJeton() {
  jeton.valeur = null; jeton.expire = 0;
  try { localStorage.removeItem('liseuse:jeton'); } catch { /* rien */ }
}
// À appeler depuis un clic ou un toucher. La première fois, Google demande ton accord.
export function autoriserDrive() {
  return new Promise((ok, ko) => {
    const o = window.google?.accounts?.oauth2;
    if (!o) { chargerGIS().catch(() => {}); ko({ type: 'pas_pret' }); return; }
    if (!jeton.client) {
      jeton.client = o.initTokenClient({
        client_id: C.googleClientId,
        scope: SCOPE_DRIVE,
        login_hint: etat.email || undefined,
        callback: r => {
          const a = jeton.attente; jeton.attente = null;
          if (r && r.access_token && o.hasGrantedAllScopes(r, SCOPE_DRIVE)) { memoriser(r.access_token, +r.expires_in || 3600); a?.ok(); }
          else a?.ko({ type: 'refus', detail: r?.error || '' });
        },
        error_callback: e => { const a = jeton.attente; jeton.attente = null; a?.ko({ type: e?.type || 'erreur' }); }
      });
    }
    jeton.attente?.ko({ type: 'remplace' });
    jeton.attente = { ok, ko };
    jeton.client.requestAccessToken({ prompt: '' });
  });
}
// revoquer = true : Google oublie l'accord, sur tous tes appareils ; sinon, seulement ici.
export function oublierDrive(revoquer = true) {
  const t = jeton.valeur;
  oublierJeton();
  jeton.client = null;
  if (revoquer && t && window.google?.accounts?.oauth2) { try { window.google.accounts.oauth2.revoke(t, () => {}); } catch { /* rien */ } }
}

// ---------- Google Drive : lister et télécharger ----------
const API = 'https://www.googleapis.com/drive/v3';
const DOSSIER = 'application/vnd.google-apps.folder';
const RACCOURCI = 'application/vnd.google-apps.shortcut';
const PDF = 'application/pdf';
// Une requête à Drive : jamais plus de « delai » sans réponse. « cles » : les clés de certains
// vieux partages par lien, { id: clé }.
async function appel(url, { signal, delai = 20000, entetes = {}, cles } = {}) {
  if (!driveAutorise()) throw { type: 'jeton' };
  const essayer = async avecCles => {
    const arret = new AbortController(), minuteur = setTimeout(() => arret.abort(), delai);
    signal?.addEventListener('abort', () => arret.abort(), { once: true });
    if (signal?.aborted) arret.abort();
    const h = { Authorization: 'Bearer ' + jeton.valeur, ...entetes };
    if (avecCles) h['X-Goog-Drive-Resource-Keys'] = Object.entries(cles).map(([id, c]) => `${id}/${c}`).join(',');
    try { return { r: await fetch(url, { headers: h, signal: arret.signal }), arret }; }
    finally { clearTimeout(minuteur); }
  };
  let x;
  const utiles = cles && Object.values(cles).some(Boolean);
  try { x = await essayer(utiles); }
  catch {
    if (signal?.aborted) throw { type: 'annule' };
    if (!utiles) throw { type: 'reseau' };
    try { x = await essayer(false); } catch { throw { type: signal?.aborted ? 'annule' : 'reseau' }; }
  }
  const { r } = x;
  if (r.status === 401) { oublierJeton(); throw { type: 'jeton' }; }
  if (r.status === 403 || r.status === 404) {
    let raison = '';
    try { raison = (await r.clone().json())?.error?.errors?.[0]?.reason || ''; } catch { /* rien */ }
    throw { type: 'acces', status: r.status, raison };
  }
  if (!r.ok) throw { type: 'http', status: r.status };
  return x;
}
const json = async (url, o) => (await appel(url, o)).r.json();
const CHAMPS_FICHIER = 'id,name,mimeType,size,modifiedTime,sharedWithMeTime,driveId,resourceKey,shortcutDetails(targetId,targetMimeType,targetResourceKey),owners(displayName)';
const coll = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });
const parNom = (a, b) => (b.dossier - a.dossier) || coll.compare(a.nom, b.nom);
const parPartage = (a, b) => (b.dossier - a.dossier) || (b.partage || '').localeCompare(a.partage || '') || coll.compare(a.nom, b.nom);
function normaliser(f) {
  let type = f.mimeType, id = f.id, cleRessource = f.resourceKey || '';
  if (type === RACCOURCI) { type = f.shortcutDetails?.targetMimeType; id = f.shortcutDetails?.targetId; cleRessource = f.shortcutDetails?.targetResourceKey || ''; }
  if (!id || (type !== DOSSIER && type !== PDF)) return null;
  return {
    id, nom: f.name || 'Sans nom', dossier: type === DOSSIER, taille: +f.size || 0, modifie: f.modifiedTime || '',
    partage: f.sharedWithMeTime || '', drive: f.driveId || '', cleRessource, proprio: f.owners?.[0]?.displayName || ''
  };
}
const echapper = t => t.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
// { parent } : un dossier ; { partages: true } : « Partagés avec moi » ; { drive } : la racine
// d'un Drive partagé ; { recherche } : les PDF et dossiers dont le nom contient ces mots.
export async function lister({ parent, partages, drive, recherche, cleRessource } = {}) {
  const types = `(mimeType = '${DOSSIER}' or mimeType = '${PDF}' or mimeType = '${RACCOURCI}')`;
  let q;
  if (recherche) q = `name contains '${echapper(recherche)}' and trashed = false and (mimeType = '${DOSSIER}' or mimeType = '${PDF}')`;
  else if (partages) q = `sharedWithMe = true and trashed = false and ${types}`;
  else q = `'${echapper(parent || drive || 'root')}' in parents and trashed = false and ${types}`;
  const tout = async dansCeDrive => {
    const p = new URLSearchParams({ q, fields: `nextPageToken,files(${CHAMPS_FICHIER})`, pageSize: '1000', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' });
    if (dansCeDrive) { p.set('corpora', 'drive'); p.set('driveId', drive); }
    else if (recherche) p.set('corpora', 'allDrives');
    const l = [];
    let suite = null;
    do {
      if (suite) p.set('pageToken', suite);
      const j = await json(`${API}/files?${p}`, { cles: parent && cleRessource ? { [parent]: cleRessource } : null });
      l.push(...(j.files || []));
      suite = j.nextPageToken;
    } while (suite && l.length < 5000);
    return l;
  };
  let l;
  try { l = await tout(!!drive); }
  catch (e) {
    // un dossier partagé depuis le Drive d'un groupe dont tu n'es pas membre : on le demande autrement
    if (!(drive && parent && e?.type === 'acces')) throw e;
    l = await tout(false);
  }
  return l.map(normaliser).filter(Boolean).sort(partages ? parPartage : parNom);
}
export async function drivesPartages() {
  const j = await json(`${API}/drives?pageSize=100&fields=drives(id,name)`);
  return (j.drives || []).map(d => ({ id: d.id, nom: d.name || 'Drive partagé', dossier: true, drive: d.id, racineDrive: true })).sort(parNom);
}
// Un seul fichier ou dossier, à partir de son identifiant (lien collé). null : ni PDF ni dossier.
export async function infosFichier(id, cleRessource = '') {
  const f = await json(`${API}/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=${CHAMPS_FICHIER}`, { cles: cleRessource ? { [id]: cleRessource } : null });
  const n = normaliser(f);
  if (n && cleRessource && !n.cleRessource) n.cleRessource = cleRessource;
  return n;
}
// Télécharge un PDF. Si le réseau coupe en route, reprend là où ça s'était arrêté.
export async function telecharger(id, { progression, signal, cleRessource } = {}) {
  const url = `${API}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`;
  const cles = cleRessource ? { [id]: cleRessource } : null;
  let parts = [], tampon = [], poidsTampon = 0, recu = 0, total = 0, essais = 0, commence = false;
  for (;;) {
    try {
      const { r, arret } = await appel(url, { signal, cles, delai: 30000, entetes: recu ? { Range: `bytes=${recu}-` } : {} });
      if (recu && r.status !== 206) { parts = []; tampon = []; poidsTampon = recu = 0; } // Drive renvoie tout depuis le début
      if (!recu) total = +r.headers.get('content-length') || 0;
      if (!r.body) return new Blob([await r.arrayBuffer()], { type: PDF });
      const lecteur = r.body.getReader();
      for (;;) {
        const muet = setTimeout(() => arret.abort(), 25000); // plus rien n'arrive : on coupe et on reprend
        let m;
        try { m = await lecteur.read(); } finally { clearTimeout(muet); }
        if (m.done) return new Blob([...parts, ...tampon], { type: PDF });
        tampon.push(m.value); poidsTampon += m.value.length; recu += m.value.length;
        if (poidsTampon > 3e7) { parts.push(new Blob(tampon)); tampon = []; poidsTampon = 0; } // libère la mémoire au fur et à mesure
        progression?.(recu, total);
        essais = 0; commence = true;
      }
    } catch (e) {
      if (signal?.aborted) throw { type: 'annule' };
      if (e?.type && e.type !== 'reseau') throw e;
      if (!commence || ++essais > 6) throw { type: 'reseau' };
      if (essais === 4) { parts = []; tampon = []; poidsTampon = recu = 0; } // la reprise ne passe pas : on repart du début
      await attendre(800 * essais);
    }
  }
}
