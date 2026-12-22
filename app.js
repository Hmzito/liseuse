// app.js : la Liseuse. Bibliothèque, explorateur Drive, lecteur (↑ ↓ d'EDNi+, molettes,
// zoom), sélection du texte, recherche, surlignage, synchro entre appareils.
import * as compte from './compte.js?v=b0cfb4';
import { Apercus, oublierApercus } from './apercus.js?v=b0cfb4';

const VERSION = '22.12.2026 (b0cfb4)'; // écrit à la fabrication

// =====================================================================
//  Outils
// =====================================================================
const $ = s => document.querySelector(s);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const attendre = ms => new Promise(r => setTimeout(r, ms));
const local = {
  lire(k, d) { try { const v = localStorage.getItem('liseuse:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  ecrire(k, v) { try { localStorage.setItem('liseuse:' + k, JSON.stringify(v)); } catch { /* plein ou refusé */ } },
  oublier(k) { try { localStorage.removeItem('liseuse:' + k); } catch { /* rien */ } }
};
const fr = (x, d = 0) => x.toLocaleString('fr-FR', { maximumFractionDigits: d });
function ilYa(t) {
  if (!t) return '';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  const j = Math.round(s / 86400);
  if (j <= 1) return 'hier';
  if (j < 7) return `il y a ${j} jours`;
  return 'le ' + new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}
const poids = o => o >= 1048576 ? `${fr(o / 1048576, 1)} Mo` : `${Math.max(1, Math.round(o / 1024))} Ko`;
function el(tag, cls, texte) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (texte != null) e.textContent = texte;
  return e;
}
const ICONE_DOSSIER = '<svg class="ico" viewBox="0 0 24 24"><path d="M3 7.5V18a1.5 1.5 0 0 0 1.5 1.5h15A1.5 1.5 0 0 0 21 18V9.5A1.5 1.5 0 0 0 19.5 8H12l-2-2.5H4.5A1.5 1.5 0 0 0 3 7z"/></svg>';
const ICONE_PDF = '<svg class="ico" viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>';
const ICONE_X = '<svg class="ico" viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg>';

// ---------- L'appareil ----------
const UA = navigator.userAgent;
const TACTILE = navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
const APPAREIL = /Windows/.test(UA) ? 'ordinateur'
  : /Android/.test(UA) || (/Linux/.test(UA) && TACTILE) ? (Math.min(screen.width, screen.height) >= 600 ? 'tablette' : 'téléphone')
  : /iPad|Macintosh/.test(UA) && navigator.maxTouchPoints > 1 ? 'iPad'
  : /Mac/.test(UA) ? 'Mac' : /Linux|X11|CrOS/.test(UA) ? 'ordinateur' : 'appareil';
const SUR = { ordinateur: "sur l'ordinateur", tablette: 'sur la tablette', 'téléphone': 'sur le téléphone', iPad: "sur l'iPad", Mac: 'sur le Mac' };
const surAppareil = a => a === APPAREIL ? 'sur cet appareil' : (SUR[a] || 'sur un autre appareil');
const ANDROID = /Android/.test(UA) || (/Linux/.test(UA) && navigator.maxTouchPoints > 0); // « version pour ordinateur » : Chrome cache le mot Android
const SESSION = Math.random().toString(36).slice(2, 10); // cette ouverture de la liseuse, pour reconnaître ses propres envois

// ---------- Réglages ----------
const DEFAUTS = { vitesse: 1.5, doubleAppui: true, maj: 0 };
const nettoyerReglages = r => ({ vitesse: clamp(+r?.vitesse || DEFAUTS.vitesse, 0.25, 3), doubleAppui: r?.doubleAppui !== false, maj: +r?.maj || 0 });
let reglages = nettoyerReglages(local.lire('reglages', DEFAUTS));
const affichage = { zoom: 'largeur', facteur: 1, molettes: true, ...local.lire('affichage', {}) };
const memoriserAffichage = () => local.ecrire('affichage', affichage);

// ---------- Les éléments ----------
const corps = document.body;
const lecteur = $('#lecteur'), vue = $('#vue'), feuilles = $('#feuilles');
const tambour = $('#tambour'), rail = $('#rail'), poignee = $('#poignee');
const choix = $('#choix');

// ---------- Messages ----------
function toast(texte, { action, faire, duree = 5000 } = {}) {
  const t = el('div', 'toast');
  t.append(el('span', null, texte));
  if (action) {
    const b = el('button', null, action);
    b.onclick = () => { t.remove(); faire(); };
    t.append(b);
  }
  $('#toasts').append(t);
  setTimeout(() => t.remove(), duree);
}

// =====================================================================
//  Les écrans et le geste « retour »
// =====================================================================
// Chaque écran ou panneau ouvert ajoute une entrée à l'historique du navigateur. Le geste
// « retour » de la tablette (comme Alt + ← sur l'ordinateur) revient donc à l'écran d'avant,
// au lieu de quitter la liseuse.
const RACINE = { n: 0, vue: 'biblio', volet: '', panneau: '' };
let ecran = { ...RACINE };
const enRecul = [];
let minuteurRecul = 0;
history.scrollRestoration = 'manual';
function avancer(champs) {
  if (ecran.vue !== 'lecteur') remplacer({ y: $('#' + ecran.vue).scrollTop }); // pour retrouver la liste au même endroit
  ecran = { ...ecran, y: 0, ...champs, n: ecran.n + 1 };
  history.pushState(ecran, '');
}
function remplacer(champs) { ecran = { ...ecran, ...champs }; history.replaceState(ecran, ''); }
// Revient d'un écran (ou de plusieurs). La promesse est tenue quand l'écran voulu est affiché.
function reculer(pas = 1) {
  if (!ecran.n) { // rien avant : on revient au moins à la bibliothèque
    if (ecran.vue !== 'biblio' || ecran.panneau || ecran.volet) { history.replaceState(RACINE, ''); arriver(RACINE); }
    return Promise.resolve();
  }
  return new Promise(ok => {
    enRecul.push(ok);
    if (enRecul.length > 1) return; // un retour est déjà en route (double toucher)
    minuteurRecul = setTimeout(() => arriver({ ...RACINE }), 1500); // ne devrait jamais servir
    history.go(-pas);
  });
}
const rentrer = () => reculer(ecran.n); // tout droit à la bibliothèque
function arriver(etat) {
  clearTimeout(minuteurRecul);
  const avant = ecran;
  ecran = { ...RACINE, ...etat };
  appliquerEcran(avant);
  for (const ok of enRecul.splice(0)) ok();
}
addEventListener('popstate', e => arriver(e.state));
function appliquerEcran(avant) {
  // on ne rouvre jamais un panneau en reculant, on ferme ceux qui sont ouverts
  if (!$('#voile').hidden) cacherPanneau();
  if (ecran.panneau) remplacer({ panneau: '' });
  if (ecran.volet !== 'recherche') cacherRecherche();
  if (ecran.volet !== 'surl') $('#vSurl').hidden = true;
  if (ecran.volet && $(ecran.volet === 'surl' ? '#vSurl' : '#vRecherche').hidden) remplacer({ volet: '' });
  if (ecran.vue === 'lecteur') {
    if (doc?.pret && (!ecran.cle || doc.cle === ecran.cle)) {
      if (ouverture) { annulerOuverture(); $('#chargement').hidden = true; }
      if (avant.vue !== 'lecteur') montrerLecteur();
      vue.focus({ preventScroll: true });
    } else rouvrir(ecran.cle);
    return;
  }
  if (avant.vue === 'lecteur' || (doc && ecran.vue === 'biblio')) quitterLecteur(); // (ou resté ouvert derrière Drive)
  if (ecran.vue === 'drive') montrerDrive(); else montrerBiblio();
}

// ---------- PDF.js ----------
let lib = null;
const libPret = import('./pdfjs/pdf.min.js').then(m => {
  m.GlobalWorkerOptions.workerSrc = new URL('./pdfjs/pdf.worker.min.js', import.meta.url).href;
  lib = m;
  return m;
});
libPret.catch(() => toast("Le moteur PDF n'a pas pu se charger : recharge la page.", { duree: 15000 }));
const WASM = new URL('./pdfjs/wasm/', import.meta.url).href;
const POLICES_PDF = new URL('./pdfjs/standard_fonts/', import.meta.url).href;

// ---------- PDF gardés sur cet appareil (IndexedDB) ----------
const idb = (() => {
  let ouverture = null;
  const ouvrir = () => ouverture ??= new Promise((ok, ko) => {
    try {
      const r = indexedDB.open('liseuse', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('fichiers', { keyPath: 'cle' });
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ko(r.error);
    } catch (e) { ko(e); }
  });
  const tx = async (mode, fn) => {
    const base = await ouvrir();
    return new Promise((ok, ko) => {
      const t = base.transaction('fichiers', mode);
      const req = fn(t.objectStore('fichiers'));
      t.oncomplete = () => ok(req?.result);
      t.onerror = () => ko(t.error);
      t.onabort = () => ko(t.error);
    });
  };
  return {
    lire: cle => tx('readonly', s => s.get(cle)),
    ecrire: obj => tx('readwrite', s => s.put(obj)),
    suppr: cle => tx('readwrite', s => s.delete(cle)),
    cles: () => tx('readonly', s => s.getAllKeys()),
    tous: () => tx('readonly', s => s.getAll())
  };
})();
const MAX_FICHIERS = 30, MAX_OCTETS = 2e9;
function toucherIci(cle) { const v = local.lire('vus', {}); v[cle] = Date.now(); local.ecrire('vus', v); }
async function oublierIci(cle) {
  local.oublier('surl:' + cle);
  oublierApercus(cle);
  try { await idb.suppr(cle); } catch { /* rien */ }
}
// Garde les PDF lus récemment, enlève les plus anciens (« enlever » : au moins ce nombre)
async function faireDeLaPlace(enlever = 0) {
  const vus = local.lire('vus', {});
  const tous = (await idb.tous()).sort((a, b) => (vus[b.cle] || b.vu) - (vus[a.cle] || a.vu));
  let total = 0;
  for (const [k, f] of tous.entries()) {
    total += f.taille || 0;
    if (f.cle !== doc?.cle && (k >= MAX_FICHIERS || total > MAX_OCTETS || k >= tous.length - enlever)) { await idb.suppr(f.cle); oublierApercus(f.cle); delete vus[f.cle]; }
  }
  local.ecrire('vus', vus);
}
async function garderIci(cle, nom, blob, { driveId = '', modifie = '' } = {}) {
  toucherIci(cle);
  const fiche = { cle, nom, taille: blob.size, blob, vu: Date.now(), driveId, modifie };
  try { await idb.ecrire(fiche); }
  catch { // plus de place : on enlève les PDF les moins utilisés et on réessaie une fois
    try { await faireDeLaPlace(2); await idb.ecrire(fiche); } catch { return; /* le PDF reste lisible, il faudra juste le rouvrir */ }
  }
  try { await faireDeLaPlace(); } catch { /* rien */ }
  if (navigator.userAgentData) navigator.storage?.persist?.().catch(() => {}); // que Chrome n'efface pas les PDF gardés
}
// Le PDF de Drive déjà gardé sur cet appareil, s'il y en a un
async function copieDe(driveId) {
  if (!driveId) return null;
  try { return (await idb.tous()).filter(f => f.driveId === driveId).sort((a, b) => b.vu - a.vu)[0] || null; } catch { return null; }
}

// =====================================================================
//  Compte Google et synchro
// =====================================================================
// La liseuse « écoute » ton compte : dès que quelque chose change sur un autre appareil, elle
// le sait, et tout se remet à jour tout seul après une coupure de réseau.
const TEXTES_SYNC = {
  local: 'Synchro pas encore configurée : ta page est gardée sur cet appareil.',
  deconnecte: 'Connecte-toi avec Google pour retrouver ta page sur tous tes appareils.',
  attente: 'Connexion à ton compte…',
  ok: 'Synchronisé avec ton compte Google : ta page te suit sur tous tes appareils.',
  horsligne: 'Hors connexion : ta page est gardée ici et partira dès que le réseau revient.',
  refus: 'La synchro est refusée : vérifie les règles de Firestore (guide, étape 2).',
  erreur: 'Synchro injoignable pour le moment : ta page est gardée ici et partira plus tard.'
};
let etatSyncActuel = 'local', minuteurSync = 0;
function etatSync(e) {
  clearTimeout(minuteurSync); minuteurSync = 0;
  etatSyncActuel = e;
  $('#etatSync').textContent = TEXTES_SYNC[e];
  $('#etatSync2').textContent = TEXTES_SYNC[e];
  if (e === 'attente' && compte.connecte()) attendreReseau();
}
function attendreReseau() { minuteurSync ||= setTimeout(() => etatSync(navigator.onLine ? 'erreur' : 'horsligne'), 12000); }
// Ce que chaque écoute dit du réseau : le serveur a répondu, ou on attend encore
function etatReseau(infos) {
  if (!infos.cache) etatSync('ok');
  else if (!navigator.onLine) etatSync('horsligne');
  else attendreReseau();
}
function erreurSync(e) {
  const c = e?.code || '';
  if (c === 'permission-denied') etatSync('refus');
  else if (c === 'unavailable' || !navigator.onLine) etatSync('horsligne');
  else { console.warn('Synchro', e); etatSync('erreur'); }
}
function envoyer(champs, ...chemin) { if (compte.connecte()) compte.fusionner(champs, ...chemin).catch(erreurSync); }

async function seConnecter() {
  if (!compte.configure) { toast("La synchro n'est pas encore configurée : suis le guide pour remplir config.js."); return; }
  try {
    etatSync('attente');
    await compte.connecter();
  } catch (e) {
    const c = e?.code || '';
    etatSync(compte.connecte() ? 'ok' : 'deconnecte');
    if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return;
    if (c === 'auth/unauthorized-domain') toast("Ce site n'est pas encore autorisé dans Firebase : ajoute son adresse dans les domaines autorisés (guide, étape 2).", { duree: 15000 });
    else if (c === 'auth/network-request-failed' || !navigator.onLine) toast('Google ne répond pas : vérifie ta connexion, puis réessaie.');
    else if (c === 'auth/popup-blocked' || c === 'auth/operation-not-supported-in-this-environment' || c === 'auth/web-storage-unsupported') toast("La fenêtre de connexion n'a pas pu s'ouvrir. Ouvre la liseuse dans Chrome, pas dans l'appli installée, et connecte-toi une fois : l'appli sera connectée elle aussi.", { duree: 15000 });
    else toast(`Connexion impossible (${c || 'erreur inconnue'}).`, { duree: 9000 });
  }
}
async function seDeconnecter() {
  local.oublier('driveOk');
  try { await compte.deconnecter(); } catch { /* rien */ }
  fermerPanneau();
}
let souvenir = local.lire('compte', null); // le dernier compte connecté, affiché le temps que Google réponde
function majCompte() {
  const attente = compte.configure && !compte.etat.pret;
  const u = compte.etat.utilisateur ? { nom: compte.etat.nom, email: compte.etat.email } : attente ? souvenir : null;
  const b = $('#bCompte');
  b.hidden = !compte.configure || (attente && !u);
  b.replaceChildren();
  if (u) {
    const nom = (u.nom || u.email || '?').trim();
    b.append(el('span', 'rond', nom[0]?.toUpperCase() || '?'), el('span', 'mel', u.email));
    b.title = 'Compte : ' + u.email;
    b.onclick = () => ouvrirPanneau('pReglages');
  } else {
    b.textContent = 'Se connecter';
    b.title = '';
    b.onclick = seConnecter;
  }
  $('#bandeauConnexion').hidden = !compte.configure || !!u || attente;
  $('#bDrive').hidden = !compte.driveConfigure;
  $('#rCompteTxt').textContent = !compte.configure ? 'Synchro pas encore configurée (voir le guide)' : u ? u.email : 'Pas connecté';
  $('#rCompteBtn').hidden = !compte.configure || attente;
  $('#rCompteBtn').textContent = u ? 'Se déconnecter' : 'Se connecter';
  $('#ligneDrive').hidden = !compte.driveConfigure || !compte.connecte();
  $('#rDriveTxt').textContent = compte.driveAutorise() ? 'La liseuse peut lire ton Drive (sans rien modifier). Retirer l’accès vaut pour tous tes appareils.' : 'Google te demandera ton accord à la prochaine ouverture de Drive.';
  $('#rDriveBtn').textContent = 'Retirer l’accès';
  $('#rDriveBtn').hidden = !compte.driveAutorise();
  majAstuce();
}
$('#bConnexion').onclick = seConnecter;
$('#rCompteBtn').onclick = () => (compte.connecte() ? seDeconnecter() : seConnecter());
$('#rDriveBtn').onclick = () => { compte.oublierDrive(); local.oublier('driveOk'); majCompte(); toast('Accès à Drive retiré.'); };

// ---------- L'écoute de ton compte : liste des PDF, dossiers récents, réglages ----------
let distants = [];          // les PDF de ton compte
let arretDocs = null;       // arrête l'écoute de la liste
let arretsMeta = [];        // … des dossiers et des réglages
const dejaTente = new Map(); // clé -> date : un envoi refusé n'est pas renvoyé en boucle
function lancerEcoutes() {
  arretDocs?.();
  arretsMeta.forEach(f => f());
  arretsMeta = [
    compte.ecouter(['meta', 'dossiers'], recevoirDossiers, erreurSync),
    compte.ecouter(['meta', 'reglages'], recevoirReglages, erreurSync)
  ];
  arretDocs = compte.ecouterDocs((liste, infos) => {
    distants = liste;
    etatReseau(infos);
    if (!infos.cache && !infos.attente) rattraper();
    construireBiblio();
  }, e => { arretDocs = null; erreurSync(e); });
}
function arreterEcoutes() { arretDocs?.(); arretDocs = null; arretsMeta.forEach(f => f()); arretsMeta = []; distants = []; }
function champsDoc(l) {
  const c = { type: 'pdf', nom: l.nom, pages: l.pages, taille: l.taille || 0, page: l.page || 1, dans: l.dans || 0, maj: l.maj || Date.now(), appareil: l.appareil || APPAREIL, session: l.session || SESSION, retire: false };
  if (l.driveId) c.driveId = l.driveId;
  if (l.dossier) c.dossier = l.dossier;
  return c;
}
// Ce qui a été lu ici sans réseau part dans le compte ; ce qui a été retiré ailleurs l'est ici aussi.
function rattraper() {
  const locaux = local.lire('docs', {}), la = new Map(distants.map(r => [r.cle, r]));
  let change = false;
  for (const [cle, l] of Object.entries(locaux)) {
    if (doc?.cle === cle) continue; // le PDF ouvert a sa propre écoute
    const r = la.get(cle);
    if (r?.retire && (r.maj || 0) >= (l.maj || 0)) { delete locaux[cle]; change = true; oublierIci(cle); continue; }
    // lu ici ET ailleurs pendant la coupure : on ne tranche pas, la liseuse te proposera les deux à l'ouverture
    const conflit = r && !r.retire && r.session !== l.session && (r.maj || 0) > (l.vu || 0) && Math.abs(r.page - l.page) >= 2;
    if ((!r || (l.maj || 0) > (r.maj || 0)) && !conflit && dejaTente.get(cle) !== (l.maj || 0)) { dejaTente.set(cle, l.maj || 0); envoyer(champsDoc(l), 'docs', cle); }
    const s = lireSurl(cle);
    if (Object.keys(s.e).length) { envoyerSurl(cle, s, Object.keys(s.e)); s.e = {}; ecrireSurl(cle, s); }
  }
  if (change) local.ecrire('docs', locaux);
}

function surCompte(u) {
  souvenir = u ? { email: compte.etat.email, nom: compte.etat.nom } : null;
  if (u) local.ecrire('compte', souvenir); else local.oublier('compte');
  majCompte();
  arreterEcoutes();
  arreterEcouteDoc(doc);
  if (u) {
    etatSync(navigator.onLine ? 'attente' : 'horsligne');
    compte.prechargerDrive();
    lancerEcoutes();
    if (doc?.pret) ecouterDoc(doc);
  } else etatSync('deconnecte');
  construireBiblio();
  if (corps.dataset.vue === 'drive') afficherDrive();
}
async function demarrerCompte() {
  if (!compte.configure) { etatSync('local'); majCompte(); return; }
  if (etatSyncActuel === 'local') { etatSync('attente'); compte.surChangement(surCompte); }
  try { await compte.demarrer(); }
  catch (e) { console.warn(e); etatSync(navigator.onLine ? 'erreur' : 'horsligne'); }
}
addEventListener('offline', () => { if (compte.connecte()) etatSync('horsligne'); });
addEventListener('online', () => { if (!compte.etat.pret) demarrerCompte(); else relancerEcoutes(); });
// Une écoute refusée ou coupée par le serveur est relancée au réveil ou au retour du réseau
function relancerEcoutes() {
  if (!compte.connecte()) return;
  if (!arretDocs) lancerEcoutes();
  if (doc?.pret && !doc.arrets.length) ecouterDoc(doc);
}

// Réglages synchronisés : les plus récents gagnent
let reglagesEnvoyes = 0;
function envoyerReglages() { reglagesEnvoyes = reglages.maj; envoyer({ ...reglages }, 'meta', 'reglages'); }
function recevoirReglages(r, infos) {
  if ((r?.maj || 0) > reglages.maj) { reglages = nettoyerReglages(r); local.ecrire('reglages', reglages); majPanneauReglages(); }
  else if (!infos.cache && !infos.attente && reglages.maj > (r?.maj || 0) && reglagesEnvoyes !== reglages.maj) envoyerReglages();
}
function changerReglage(k, v) {
  reglages[k] = v;
  reglages.maj = Date.now();
  local.ecrire('reglages', reglages);
  clearTimeout(changerReglage.t);
  changerReglage.t = setTimeout(envoyerReglages, 700);
}

// =====================================================================
//  Bibliothèque
// =====================================================================
let entrees = [], signature = '';
function majAstuce() {
  const tablette = APPAREIL === 'tablette' || APPAREIL === 'téléphone';
  $('#astuce').textContent = compte.driveConfigure
    ? (tablette ? "« Ouvrir depuis Drive » montre ton Drive, les dossiers qu'on t'a partagés, et ouvre un lien Drive collé. « Ouvrir un fichier » prend un PDF rangé sur la tablette."
      : "« Ouvrir depuis Drive » montre ton Drive et les dossiers qu'on t'a partagés. Tu peux aussi glisser un PDF ici, ou coller un lien Drive (Ctrl + V).")
    : (tablette ? "Pour prendre un cours dans ton Drive : dans la fenêtre qui s'ouvre, ouvre le menu des emplacements et choisis « Drive »."
      : "Glisse un PDF ici, ou ouvre-le depuis ton ordinateur.");
}

// Réunit ce que dit ton compte et ce qui est gardé ici, puis affiche la liste si elle a changé
async function construireBiblio(force = false) {
  const locaux = local.lire('docs', {}), vus = local.lire('vus', {});
  let ici = [];
  try { ici = await idb.cles(); } catch { /* rien */ }
  const surPlace = new Set(ici), m = new Map();
  for (const r of distants) m.set(r.cle, { ...r });
  for (const [cle, l] of Object.entries(locaux)) {
    const e = m.get(cle);
    if (!e || (e.retire && (l.maj || 0) > (e.maj || 0))) m.set(cle, { cle, ...l });
    else {
      if ((l.maj || 0) > (e.maj || 0)) Object.assign(e, { page: l.page, dans: l.dans, maj: l.maj, appareil: l.appareil });
      if (!e.driveId && l.driveId) e.driveId = l.driveId;
      if (!e.dossier && l.dossier) e.dossier = l.dossier;
    }
  }
  for (const e of m.values()) { e.ici = surPlace.has(e.cle); e.rang = Math.max(e.maj || 0, locaux[e.cle] ? vus[e.cle] || 0 : 0); }
  entrees = [...m.values()].filter(e => e.nom && !e.retire).sort((a, b) => b.rang - a.rang);
  if (corps.dataset.vue !== 'biblio' || document.querySelector('.confirmer')) return; // rien à montrer, ou tu es en train de répondre
  const s = JSON.stringify(entrees.map(e => [e.cle, e.nom, e.page, e.pages, e.ici, e.appareil, e.driveId, e.dossier?.nom, ilYa(e.maj)]));
  if (force || s !== signature) { signature = s; rendreBiblio(); }
}
function dispoTexte(e) {
  if (e.ici) return 'Gardé sur cet appareil';
  if (e.driveId && compte.driveConfigure) return 'Dans ton Drive : un toucher pour l’ouvrir';
  return 'Pas encore sur cet appareil';
}
function carte(e, une) {
  const li = el('li', 'carte' + (une ? ' une' : ''));
  const go = el('button', 'go');
  if (une) go.append(el('span', 'etiquette', 'Reprendre'));
  const n = Math.max(1, +e.pages || 1), p = clamp(+e.page || 1, 1, n);
  const prog = el('span', 'prog');
  const i = el('i');
  i.style.width = (n > 1 ? ((p - 1 + (+e.dans || 0)) / (n - 1)) * 100 : 100).toFixed(1) + '%';
  prog.append(i);
  const infos = el('span', 'infos');
  infos.append(el('span', null, `p. ${p} / ${n}`));
  const quand = [ilYa(e.maj), e.appareil ? surAppareil(e.appareil) : ''].filter(Boolean).join(' ');
  if (quand) infos.append(el('span', null, quand));
  if (e.dossier?.nom) infos.append(el('span', null, 'dans ' + e.dossier.nom));
  infos.append(el('span', 'dispo', dispoTexte(e)));
  go.append(el('span', 'nom', e.nom), prog, infos);
  go.onclick = () => ouvrirEntree(e);
  const x = el('button', 'x');
  x.setAttribute('aria-label', `Retirer ${e.nom}`);
  x.title = 'Retirer de la liste';
  x.innerHTML = ICONE_X;
  x.onclick = () => confirmerRetrait(li, e);
  li.append(go, x);
  return li;
}
function rendreBiblio() {
  const une = $('#une'), liste = $('#liste');
  une.replaceChildren(); liste.replaceChildren();
  if (entrees[0]) une.append(carte(entrees[0], true));
  for (const e of entrees.slice(1)) liste.append(carte(e, false));
  $('#titreListe').hidden = entrees.length < 2;
  $('#vide').hidden = entrees.length > 0;
  rendrePuces();
}
function confirmerRetrait(li, e) {
  const box = el('div', 'confirmer');
  const q = el('span', null, `Retirer « ${e.nom} » de ta liste, sur tous tes appareils ? Ta page et tes surlignages pour ce PDF seront oubliés. Le fichier lui-même ne bouge pas.`);
  const d = el('div');
  const oui = el('button', 'bouton fort', 'Retirer');
  const non = el('button', 'bouton', 'Annuler');
  oui.onclick = () => retirer(e);
  non.onclick = () => rendreBiblio();
  d.append(oui, non);
  box.append(q, d);
  li.replaceChildren(box);
  non.focus();
}
async function retirer(e) {
  const locaux = local.lire('docs', {});
  delete locaux[e.cle];
  local.ecrire('docs', locaux);
  oublierIci(e.cle);
  if (compte.connecte()) {
    // on laisse une petite marque « retiré » : tes autres appareils l'enlèveront aussi
    compte.remplacer({ type: 'pdf', nom: e.nom, retire: true, maj: Date.now(), session: SESSION }, 'docs', e.cle).catch(erreurSync);
    compte.effacer('surlignages', e.cle).catch(erreurSync);
  }
  distants = distants.filter(x => x.cle !== e.cle);
  entrees = entrees.filter(x => x.cle !== e.cle);
  rendreBiblio();
}
function montrerBiblio() {
  $('#chargement').hidden = true;
  corps.dataset.vue = 'biblio';
  document.title = 'Liseuse';
  construireBiblio(true);
}

// ---------- Dossiers récents (Drive) ----------
let dossiers = local.lire('dossiers', []);
function rendrePuces() {
  const bloc = $('#blocDossiers'), puces = $('#puces');
  bloc.hidden = !compte.driveConfigure || !dossiers.length;
  puces.replaceChildren();
  for (const d of dossiers.slice(0, 12)) {
    const b = el('button', 'puce');
    b.innerHTML = ICONE_DOSSIER;
    b.append(el('span', null, d.nom));
    b.title = d.nom;
    b.onclick = () => ouvrirDrive({ onglet: 'recents', dossier: d });
    puces.append(b);
  }
}
function fusionnerDossiers(a, b, max = 16) {
  const m = new Map();
  for (const d of [...a, ...b]) { const x = m.get(d.id); if (!x || (d.maj || 0) > (x.maj || 0)) m.set(d.id, d); }
  return [...m.values()].sort((x, y) => (y.maj || 0) - (x.maj || 0)).slice(0, max);
}
// Dans le compte, chaque dossier a sa propre fiche ({ m: { id: … } }) : deux appareils peuvent en
// ajouter chacun de leur côté sans s'effacer. (« liste » : l'ancienne façon de les ranger.)
const envoyerDossiers = l => envoyer({ m: Object.fromEntries(l.map(d => [d.id, d])), maj: Date.now() }, 'meta', 'dossiers');
function recevoirDossiers(r, infos) {
  const la = fusionnerDossiers(r?.liste || [], Object.values(r?.m || {}).filter(d => d?.id && d.nom), 200);
  const avant = JSON.stringify(dossiers), connus = new Map(la.map(d => [d.id, d.maj || 0]));
  if (!infos.cache && !infos.attente) {
    const manquants = dossiers.filter(d => (d.maj || 0) > (connus.get(d.id) || 0) && dejaTente.get(d.id) !== d.maj);
    if (manquants.length) { for (const d of manquants) dejaTente.set(d.id, d.maj); envoyerDossiers(manquants); }
  }
  dossiers = fusionnerDossiers(dossiers, la);
  if (JSON.stringify(dossiers) === avant) return;
  local.ecrire('dossiers', dossiers);
  rendrePuces();
  if (corps.dataset.vue === 'drive' && ecran.drive?.onglet === 'recents' && !ecran.drive.pile.length && !ecran.drive.recherche) afficherDrive();
}
const fiche = d => ({ id: d.id, nom: d.nom, drive: d.drive || '', racineDrive: !!d.racineDrive, cleRessource: d.cleRessource || '' });
function noterDossier(d) {
  if (!d?.id) return;
  const f = { ...fiche(d), maj: Date.now() };
  dossiers = fusionnerDossiers([f], dossiers);
  local.ecrire('dossiers', dossiers);
  envoyerDossiers([f]);
}

// =====================================================================
//  Ouvrir un PDF (fichier, Drive, cet appareil)
// =====================================================================
// Une ouverture à la fois : « Annuler », ou le geste retour, l'arrête vraiment.
let ouverture = null; // { annulee, arret, tache }
function nouvelleOuverture() {
  annulerOuverture();
  return ouverture = { annulee: false, arret: new AbortController(), tache: null };
}
function annulerOuverture() {
  const o = ouverture;
  ouverture = null;
  if (!o) return;
  o.annulee = true;
  o.arret.abort();
  o.tache?.destroy().catch(() => {});
}
function entrerLecteur(pousse) {
  const champs = { vue: 'lecteur', cle: '', volet: '', panneau: '' };
  if (!$('#voile').hidden) { cacherPanneau(); remplacer(pousse ? champs : { panneau: '' }); } // un fichier déposé par-dessus un panneau prend sa place
  else if (pousse) avancer(champs);
  montrerLecteur();
}

$('#bChoisir').onclick = () => choix.click();
$('#bDrive').onclick = () => ouvrirDrive();
$('#bOuvrir').onclick = () => (compte.driveConfigure ? ouvrirDrive() : choix.click());
choix.onchange = () => { const f = choix.files?.[0]; choix.value = ''; if (f) ouvrirFichier(f); };
const estPdf = f => f && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name || ''));
// meta : { cache } déjà gardé ici ; { driveId, dossier, modifie } vient de Drive
async function ouvrirFichier(f, meta = {}, pousse = true) {
  if (!estPdf(f)) { toast("Ce fichier n'est pas un PDF."); return; }
  const o = nouvelleOuverture();
  entrerLecteur(pousse);
  chargement(f.name || 'PDF', 'Lecture du fichier…');
  await lireEtOuvrir(o, f, meta);
}
async function lireEtOuvrir(o, f, meta) {
  let octets;
  try { octets = await f.arrayBuffer(); }
  catch { if (!o.annulee) chargementErreur("Le fichier n'a pas pu être lu. Réessaie de le choisir."); return; }
  if (o.annulee) return;
  // copie stable : le fichier choisi peut disparaître. Un PDF venu de Drive ou déjà gardé l'est déjà.
  const blob = meta.cache ? null : meta.driveId ? f : new Blob([octets], { type: 'application/pdf' });
  await ouvrirOctets(o, new Uint8Array(octets), { ...meta, nom: f.name || 'Sans titre.pdf', taille: f.size, blob });
}
const enFichier = (g, nom) => new File([g.blob], nom || g.nom, { type: 'application/pdf' });
async function ouvrirEntree(e, pousse = true) {
  let g = null;
  try { g = await idb.lire(e.cle); } catch { /* pas gardé ici */ }
  if (g?.blob) { ouvrirFichier(enFichier(g, g.nom || e.nom), { cache: true, driveId: e.driveId || g.driveId || '', dossier: e.dossier || null, modifie: g.modifie || '' }, pousse); return true; }
  if (!pousse) return false;
  if (e.driveId && compte.driveConfigure && compte.connecte()) ouvrirDepuisDrive({ id: e.driveId, nom: e.nom, taille: e.taille || 0, dossier: e.dossier || null });
  else demanderFichier(e);
  return true;
}
// Retour (ou rechargement de la page) sur un PDF refermé entre-temps
async function rouvrir(cle) {
  const e = cle && (entrees.find(x => x.cle === cle) || { cle, ...(local.lire('docs', {})[cle] || {}) });
  if (e && await ouvrirEntree(e, false)) return;
  if (ecran.vue === 'lecteur') { remplacer({ vue: 'biblio', cle: '' }); montrerBiblio(); }
}
function erreurAutorisation(e) {
  const t = e?.type || '';
  if (t === 'popup_closed' || t === 'remplace') return;
  if (t === 'pas_pret') toast(navigator.onLine ? 'Google se prépare encore : réessaie dans une seconde.' : 'Pas de réseau : Drive est injoignable pour le moment.');
  else if (t === 'popup_failed_to_open') toast("La fenêtre de Google n'a pas pu s'ouvrir. Autorise les fenêtres pop-up pour ce site, ou ouvre la liseuse dans Chrome.", { duree: 12000 });
  else if (t === 'refus') toast('Sans ton accord, la liseuse ne peut pas lire ton Drive.');
  else toast("L'autorisation de Drive a échoué. Réessaie.");
}
function driveAccorde() { local.ecrire('driveOk', true); majCompte(); }
// À appeler depuis un clic : ouvre la fenêtre de Google si l'accès d'une heure a expiré
async function accesDrive() {
  if (compte.driveAutorise()) return true;
  try { await compte.autoriserDrive(); } catch (e) { erreurAutorisation(e); return false; }
  driveAccorde();
  return true;
}
async function ouvrirDepuisDrive(f) {
  // déjà gardé ici, et pas modifié dans Drive depuis : rien à retélécharger
  const g = await copieDe(f.id);
  if (g?.blob && (!f.modifie || !g.modifie || g.modifie === f.modifie)) {
    ouvrirFichier(enFichier(g, f.nom), { cache: true, driveId: f.id, dossier: f.dossier || null, modifie: g.modifie || '' });
    return;
  }
  if (!await accesDrive()) return;
  const o = nouvelleOuverture();
  entrerLecteur(true);
  telechargerEtOuvrir(o, f);
}
async function telechargerEtOuvrir(o, f) {
  chargement(f.nom, 'Téléchargement depuis Drive…');
  const barre = $('#chProg');
  barre.hidden = false;
  barre.firstElementChild.style.width = '0%';
  let blob;
  try {
    blob = await compte.telecharger(f.id, {
      signal: o.arret.signal, cleRessource: f.cleRessource,
      progression(recu, total) {
        if (o.annulee) return;
        const t = total || f.taille;
        if (t) { barre.firstElementChild.style.width = Math.min(100, recu / t * 100) + '%'; $('#chTexte').textContent = `Téléchargement depuis Drive… ${poids(recu)} sur ${poids(t)}`; }
        else $('#chTexte').textContent = `Téléchargement depuis Drive… ${poids(recu)}`;
      }
    });
  } catch (e) {
    if (o.annulee) return;
    if (e?.type === 'jeton') { chargementErreur("L'accès à Drive a expiré (il dure une heure)."); proposerReprise('Reconnecter Drive', async () => { if (await accesDrive()) telechargerEtOuvrir(nouvelleOuverture(), f); }); }
    else if (e?.raison === 'accessNotConfigured') chargementErreur(API_DRIVE_OFF);
    else if (e?.type === 'acces') chargementErreur(/cannotDownload/i.test(e.raison || '') ? "Le propriétaire de ce fichier a bloqué son téléchargement : la liseuse ne peut pas l'ouvrir. Demande-lui une copie, ou ouvre-le dans Drive." : "Ce fichier n'est plus accessible dans ton Drive (supprimé, ou partage retiré).");
    else { chargementErreur('Le téléchargement a échoué. Vérifie ta connexion.'); proposerReprise('Réessayer', () => telechargerEtOuvrir(nouvelleOuverture(), f)); }
    return;
  }
  if (o.annulee) return;
  barre.hidden = true;
  await lireEtOuvrir(o, new File([blob], f.nom, { type: 'application/pdf' }), { driveId: f.id, dossier: f.dossier || null, modifie: f.modifie || '' });
}
function demanderFichier(e) {
  const drive = compte.driveConfigure && compte.connecte();
  $('#txtFichier').textContent = `« ${e.nom} » n'est pas encore sur cet appareil. Ouvre-le ${drive ? 'depuis ton Drive ou ' : ''}depuis l'appareil : la lecture reprendra p. ${e.page || 1}.`;
  const b = $('#fichierDrive');
  b.hidden = !drive;
  b.onclick = async () => { await fermerPanneau(); ouvrirDrive({ recherche: e.nom.replace(/\.pdf$/i, '') }); };
  ouvrirPanneau('pFichier');
}
$('#fichierOk').onclick = async () => { await fermerPanneau(); choix.click(); };
$('#fichierNon').onclick = () => fermerPanneau();

// Glisser-déposer un PDF (ordinateur)
let profondeurDepot = 0;
addEventListener('dragenter', ev => { if ([...(ev.dataTransfer?.types || [])].includes('Files')) { profondeurDepot++; $('#depot').hidden = false; } });
addEventListener('dragleave', () => { if (--profondeurDepot <= 0) { profondeurDepot = 0; $('#depot').hidden = true; } });
addEventListener('dragover', ev => ev.preventDefault());
addEventListener('drop', ev => {
  ev.preventDefault(); profondeurDepot = 0; $('#depot').hidden = true;
  const f = [...(ev.dataTransfer?.files || [])].find(estPdf);
  if (f) ouvrirFichier(f); else if (ev.dataTransfer?.files?.length) toast("Ce fichier n'est pas un PDF.");
});
// Ouvrir un PDF depuis l'explorateur Windows, quand la liseuse est installée
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async p => {
    const h = p.files?.[0];
    if (!h) return;
    try { ouvrirFichier(await h.getFile()); } catch { /* rien */ }
  });
}

// ---------- Écran de chargement ----------
function chargement(nom, texte) {
  $('#chargement').hidden = false;
  $('#chNom').textContent = nom;
  $('#chTexte').textContent = texte;
  $('#chMdp').hidden = true; $('#chOk').hidden = true; $('#chProg').hidden = true;
  $('#chAnnuler').textContent = 'Annuler';
}
function chargementErreur(texte) {
  $('#chargement').hidden = false;
  $('#chTexte').textContent = texte;
  $('#chMdp').hidden = true; $('#chOk').hidden = true; $('#chProg').hidden = true;
  $('#chAnnuler').textContent = 'Retour';
}
function proposerReprise(texte, faire) { const b = $('#chOk'); b.textContent = texte; b.hidden = false; b.onclick = () => { b.hidden = true; faire(); }; }
$('#chAnnuler').onclick = () => reculer();

// =====================================================================
//  Explorateur Drive
// =====================================================================
// L'endroit affiché est dans l'écran en cours : ecran.drive = { onglet, pile, recherche, traces }.
// pile : les dossiers ouverts ; traces : à quelle étape de l'historique chaque niveau a été affiché.
// Le geste retour remonte donc de dossier en dossier.
const API_DRIVE_OFF = "L'API Google Drive n'est pas encore activée dans ton projet Google Cloud : voir le guide, étape 3.";
const NOMS_ONGLETS = { recents: 'Dossiers récents', mien: 'Mon Drive', partages: 'Partagés avec moi', drives: 'Drives partagés' };
const listes = new Map(); // endroit -> { items, t } : affiché tout de suite, puis rafraîchi
let genDrive = 0;
function ouvrirDrive({ onglet, dossier, recherche } = {}) {
  cacherLecteur();
  avancer({ vue: 'drive', cle: '', volet: '', panneau: '', drive: { onglet: onglet || (dossiers.length ? 'recents' : 'partages'), pile: dossier ? [fiche(dossier)] : [], recherche: recherche || '', traces: [] } });
  montrerDrive(true);
}
let yVoulu = null; // où était la liste avant d'entrer dans un dossier ou un cours
function montrerDrive(geste = false) {
  corps.dataset.vue = 'drive';
  yVoulu = ecran.y || 0;
  document.title = 'Drive · Liseuse';
  afficherDrive(false, geste);
}
// Change d'endroit : dans un dossier (on pourra en revenir), ou à la place de l'endroit actuel (onglets)
function allerDrive(champs, enPlace = false) {
  const drive = { ...ecran.drive, ...champs };
  if (enPlace) remplacer({ drive, y: 0 }); else avancer({ drive });
  yVoulu = null;
  afficherDrive(false, true);
  $('#drive').scrollTop = 0;
}
// Remonte à un dossier du chemin (k = nombre de dossiers gardés) : un vrai retour en arrière
// si on y est passé, pour que « retour » continue ensuite de remonter
function remonter(k) {
  const { pile, traces } = ecran.drive;
  if (k >= pile.length) return;
  if (traces[k] != null && traces[k] < ecran.n) reculer(ecran.n - traces[k]);
  else allerDrive({ pile: pile.slice(0, k), traces: traces.slice(0, k) }, true);
}
function ouvrirDossier(d) {
  const { pile, traces, recherche } = ecran.drive;
  if (recherche) allerDrive({ recherche: '', pile: [fiche(d)], traces: [] });
  else allerDrive({ pile: [...pile, fiche(d)], traces: [...pile.map((_, k) => traces[k] ?? null), ecran.n] });
}
function cleListe() {
  const { onglet, pile, recherche } = ecran.drive, top = pile.at(-1);
  return recherche ? 'q:' + recherche : top ? 'd:' + top.id : 'o:' + onglet;
}
function etatDrive(texte, bouton, faire) {
  const box = el('div', 'etatD');
  box.append(el('p', null, texte));
  if (bouton) { const b = el('button', 'bouton fort', bouton); b.onclick = faire; box.append(b); }
  $('#dEtat').replaceChildren(box);
  $('#dListe').replaceChildren();
}
function rendreChemin() {
  const { onglet, pile, recherche } = ecran.drive, c = $('#dChemin');
  c.replaceChildren();
  if (recherche) { c.append(el('span', null, `Résultats pour « ${recherche} »`)); return; }
  const racine = el('button', null, NOMS_ONGLETS[onglet]);
  racine.onclick = () => remonter(0);
  c.append(racine);
  pile.forEach((d, k) => {
    c.append(el('span', null, '›'));
    const b = el('button', null, d.nom);
    b.onclick = () => remonter(k + 1);
    c.append(b);
  });
}
// geste = appelé depuis un clic : on peut alors ouvrir la fenêtre de Google directement
async function afficherDrive(forcer = false, geste = false) {
  const { onglet, pile, recherche } = ecran.drive, top = pile.at(-1), gen = ++genDrive;
  for (const o of document.querySelectorAll('.onglet')) o.setAttribute('aria-selected', String(!recherche && o.dataset.onglet === onglet));
  if ($('#dQ') !== document.activeElement) $('#dQ').value = recherche; // ne touche pas à ce que tu es en train de taper
  $('#dTitre').textContent = recherche ? 'Recherche' : top ? top.nom : NOMS_ONGLETS[onglet];
  rendreChemin();
  $('#dEtat').replaceChildren();
  if (!compte.driveConfigure) { etatDrive("Drive n'est pas encore configuré pour ta liseuse : suis le guide pour remplir config.js."); return; }
  if (!compte.etat.pret) { etatDrive('Connexion à ton compte…'); return; }
  if (!compte.connecte()) { etatDrive('Connecte-toi avec ton compte Google pour voir ton Drive.', 'Se connecter avec Google', seConnecter); return; }
  if (onglet === 'recents' && !pile.length && !recherche) {
    if (!dossiers.length) { etatDrive('Les dossiers que tu ouvres apparaîtront ici, pour y revenir en un toucher.'); return; }
    rendreListeDrive(dossiers.map(d => ({ ...d, dossier: true })));
    return;
  }
  const cle = cleListe(), connue = listes.get(cle);
  if (!compte.driveAutorise()) {
    // Déjà accordé une fois sur cet appareil : l'accès (une heure) se renouvelle d'un clic.
    const deja = local.lire('driveOk', false);
    const carte = () => deja
      ? etatDrive("L'accès à Drive a expiré : il dure une heure. Un clic suffit pour le renouveler.", 'Reconnecter Drive', autoriser)
      : etatDrive("Pour afficher ton Drive, Google doit d'abord te demander ton accord. S'il affiche « Google n'a pas validé cette application », touche « Paramètres avancés », puis « Accéder à Liseuse » : c'est ta propre appli.", 'Autoriser Drive', autoriser);
    const autoriser = async () => {
      try { await compte.autoriserDrive(); driveAccorde(); if (corps.dataset.vue === 'drive') afficherDrive(); }
      catch (e) { erreurAutorisation(e); if (gen === genDrive) carte(); }
    };
    if (geste && deja) { $('#dListe').replaceChildren(el('li', 'chargeD', 'Connexion à Drive…')); autoriser(); }
    else carte();
    return;
  }
  if (connue) rendreListeDrive(connue.items);
  if (connue && !forcer && Date.now() - connue.t < 15000) return;
  if (!connue || forcer) $('#dListe').replaceChildren(el('li', 'chargeD', 'Chargement…'));
  try {
    let items;
    if (recherche) items = await compte.lister({ recherche });
    else if (top) items = await compte.lister(top.racineDrive ? { drive: top.id } : { parent: top.id, drive: top.drive || '', cleRessource: top.cleRessource || '' });
    else if (onglet === 'mien') items = await compte.lister({ parent: 'root' });
    else if (onglet === 'partages') items = await compte.lister({ partages: true });
    else items = await compte.drivesPartages();
    listes.set(cle, { items, t: Date.now() });
    if (gen !== genDrive || corps.dataset.vue !== 'drive') return;
    if (!connue || forcer || JSON.stringify(items) !== JSON.stringify(connue.items)) rendreListeDrive(items);
  } catch (e) {
    if (gen !== genDrive || corps.dataset.vue !== 'drive') return;
    if (e?.type === 'jeton') { majCompte(); afficherDrive(); }
    else if (e?.raison === 'accessNotConfigured') etatDrive(API_DRIVE_OFF);
    else if (e?.type === 'acces') { listes.delete(cle); etatDrive("Ce dossier n'est plus accessible (supprimé, ou partage retiré)."); }
    else if (connue) toast('Drive ne répond pas : la liste affichée date de tout à l’heure.');
    else etatDrive('Drive ne répond pas. Vérifie ta connexion.', 'Réessayer', () => afficherDrive(true, true));
  }
}
function rendreListeDrive(items) {
  const { onglet, pile, recherche } = ecran.drive, ul = $('#dListe');
  ul.replaceChildren();
  $('#dEtat').replaceChildren();
  if (!items.length) {
    ul.append(el('li', 'chargeD', recherche ? 'Aucun PDF ni dossier ne porte ce nom.' : onglet === 'drives' && !pile.length ? "Tu n'as accès à aucun Drive partagé." : 'Aucun PDF ni dossier ici.'));
    return;
  }
  const parDrive = new Map(entrees.filter(e => e.driveId).map(e => [e.driveId, e]));
  const parent = pile.at(-1) || null;
  for (const it of items) {
    const li = el('li');
    const b = el('button', 'ligneD');
    const pic = el('span', 'pic ' + (it.dossier ? 'dos' : 'pdf'));
    pic.innerHTML = it.dossier ? ICONE_DOSSIER : ICONE_PDF;
    const txt = el('span', 'txt');
    txt.append(el('span', 'n', it.nom));
    const meta = [];
    if (onglet === 'partages' && !parent && !recherche && it.proprio) meta.push('Partagé par ' + it.proprio + (it.partage ? ' ' + ilYa(Date.parse(it.partage)) : ''));
    if (!it.dossier) { if (it.taille) meta.push(poids(it.taille)); if (it.modifie) meta.push('modifié ' + ilYa(Date.parse(it.modifie))); }
    if (meta.length) txt.append(el('span', 'm', meta.join(' · ')));
    b.append(pic, txt);
    const lu = !it.dossier && parDrive.get(it.id);
    if (lu) b.append(el('span', 'ch', `p. ${lu.page || 1} / ${lu.pages || '?'}`));
    b.onclick = () => {
      if (it.dossier) { noterDossier(it); ouvrirDossier(it); }
      else ouvrirDepuisDrive({ ...it, dossier: parent && !recherche ? fiche(parent) : null });
    };
    li.append(b);
    ul.append(li);
  }
  if (yVoulu != null) { $('#drive').scrollTop = yVoulu; yVoulu = null; }
}
for (const o of document.querySelectorAll('.onglet')) o.onclick = () => allerDrive({ onglet: o.dataset.onglet, pile: [], recherche: '', traces: [] }, true);
$('#dRetour').onclick = () => reculer();
$('#dBiblio').onclick = () => rentrer();
$('#dActualiser').onclick = () => afficherDrive(true, true);
$('#dForm').onsubmit = ev => {
  ev.preventDefault();
  const q = $('#dQ').value.trim(), lien = lireLienDrive(q);
  $('#dQ').blur();
  if (lien) { ouvrirLien(lien); return; }
  if (!q) { if (ecran.drive.recherche) reculer(); }
  else if (q !== ecran.drive.recherche) allerDrive({ recherche: q }, !!ecran.drive.recherche);
};

// ---------- Un lien Drive collé ----------
// https://drive.google.com/drive/folders/…, /file/d/…/view, open?id=…
function lireLienDrive(t) {
  const m = String(t || '').match(/https?:\/\/(?:drive|docs)\.google\.com\/\S+/i);
  if (!m) return null;
  try {
    const u = new URL(m[0]);
    const id = u.pathname.match(/\/(?:folders|d)\/([\w-]{6,})/)?.[1] || u.searchParams.get('id');
    return id ? { id, cleRessource: u.searchParams.get('resourcekey') || '' } : null;
  } catch { return null; }
}
async function ouvrirLien(l) {
  if (!compte.driveConfigure) { toast("Drive n'est pas encore configuré : suis le guide pour remplir config.js."); return; }
  if (!compte.connecte()) { toast("Connecte-toi d'abord avec Google, puis recolle ton lien."); return; }
  if (!await accesDrive()) return;
  toast('Ouverture du lien…', { duree: 2500 });
  let f;
  try { f = await compte.infosFichier(l.id, l.cleRessource); }
  catch (e) {
    toast(e?.type === 'acces' ? "Ton compte Google n'a pas accès à ce lien. Demande l'accès à la personne, ou ouvre-le une fois dans Drive."
      : e?.type === 'jeton' ? "L'accès à Drive a expiré : recolle ton lien." : 'Drive ne répond pas. Vérifie ta connexion.', { duree: 9000 });
    return;
  }
  if (!f) { toast('Ce lien ne mène ni à un dossier, ni à un PDF.', { duree: 7000 }); return; }
  if (!f.dossier) { ouvrirDepuisDrive({ ...f, dossier: null }); return; }
  noterDossier(f);
  if (ecran.vue === 'drive') { $('#dQ').value = ''; allerDrive({ onglet: 'recents', recherche: '', pile: [fiche(f)], traces: [] }); }
  else ouvrirDrive({ onglet: 'recents', dossier: f });
}
// Coller n'importe où dans la bibliothèque ou l'explorateur (Ctrl + V), ou dans le champ
addEventListener('paste', ev => {
  if (corps.dataset.vue === 'lecteur' || !$('#voile').hidden) return;
  const lien = lireLienDrive(ev.clipboardData?.getData('text'));
  if (!lien) return;
  ev.preventDefault();
  $('#dQ').value = ''; $('#dQ').blur();
  ouvrirLien(lien);
});
$('#dColler').onclick = async () => {
  let t = '';
  try { t = await navigator.clipboard.readText(); } catch { /* refusé : on colle à la main */ }
  const lien = lireLienDrive(t);
  if (lien) ouvrirLien(lien);
  else { toast(t ? "Ce que tu as copié n'est pas un lien Drive." : 'Colle ton lien Drive dans le champ de recherche.'); $('#dQ').focus(); }
};

// =====================================================================
//  Le lecteur
// =====================================================================
const HAUT0 = 58, REF = 64, MARGE = 10;
const bord = () => (TACTILE || vue.clientWidth < 700 ? 8 : 18);
const ZMIN = 0.3, ZMAX = 5; // en fois la largeur de l'écran
const PIXELS_MAX = TACTILE ? 7.5e6 : 12e6;   // une page entière
const PIXELS_DETAIL = TACTILE ? 9e6 : 16e6;  // la partie visible, à la finesse de l'écran
const zoom = { mode: ['largeur', 'page', 'libre'].includes(affichage.zoom) ? affichage.zoom : 'largeur', facteur: clamp(+affichage.facteur || 1, ZMIN, ZMAX) };
let doc = null;
const fen = new Map(); // pages présentes : i -> { el, vig, canvas, echelle, dpr, qualite, detail, surl, rep, texte, liens }
let rendEnCours = null, fileRendu = [];
let sens = 1, dernierScroll = 0;
const finesse = () => window.devicePixelRatio || 1;
const pixel = x => Math.round(x * finesse()) / finesse(); // en points entiers de l'écran : un texte plus net

// Chaque page a sa propre échelle : en « Largeur », toutes les pages (portrait ou paysage)
// prennent la largeur de l'écran ; en zoom libre, ce même cadrage multiplié par le facteur.
function ech(i) {
  const d = doc;
  if (zoom.mode === 'page') return Math.min(d.dispoW / d.w[i], d.dispoH / d.h[i]);
  return d.dispoW / d.w[i] * (zoom.mode === 'libre' ? zoom.facteur : 1);
}
const hP = i => pixel(doc.h[i] * ech(i));
const wP = i => pixel(doc.w[i] * ech(i));
const facteurActuel = () => { const i = doc.pret ? pageCourante() : 0; return ech(i) * doc.w[i] / doc.dispoW; };
const gauche = i => pixel((doc.larg - wP(i)) / 2);
function pageA(y) {
  const h = doc.haut;
  let a = 0, b = doc.n - 1;
  while (a < b) { const m = (a + b + 1) >> 1; if (h[m] <= y) a = m; else b = m - 1; }
  return a;
}
function ancre() {
  const y = vue.scrollTop + REF, i = pageA(y);
  return { page: i, dans: clamp((y - doc.haut[i]) / hP(i), 0, 1) };
}
function allerAncre(a) {
  ignorerBarre();
  const p = clamp(a.page, 0, doc.n - 1);
  vue.scrollTop = doc.haut[p] + a.dans * hP(p) - REF;
}
const pageCourante = () => pageA(vue.scrollTop + Math.max(REF, vue.clientHeight * 0.33));

function mettreEnPage() {
  const d = doc;
  d.hVue = vue.clientHeight;
  d.dispoW = Math.max(120, vue.clientWidth - 2 * bord());
  d.dispoH = Math.max(120, d.hVue - HAUT0 - 2 * MARGE);
  let y = HAUT0, maxW = 0;
  for (let i = 0; i < d.n; i++) { d.haut[i] = y; y += hP(i) + MARGE; const w = wP(i); if (w > maxW) maxW = w; }
  const bas = Math.max(MARGE * 2, d.hVue - hP(d.n - 1) - HAUT0);
  d.larg = Math.max(vue.clientWidth, maxW + 2 * bord());
  d.total = Math.ceil(y + bas);
  feuilles.style.height = d.total + 'px';
  feuilles.style.width = Math.ceil(d.larg) + 'px';
  for (const [i, s] of fen) {
    placer(i, s.el);
    if (s.detail && s.detail.echelle !== ech(i)) oterDetail(s);
    if (s.texte && s.texte.echelle !== ech(i)) majTexte(i, s);
  }
}
function remettreEnPage(changer) {
  const a = ancre(), avant = vue.scrollTop;
  changer?.();
  mettreEnPage(); allerAncre(a);
  if (g) g.origine += vue.scrollTop - avant;
}
function placer(i, e) {
  e.style.top = doc.haut[i] + 'px';
  e.style.left = gauche(i) + 'px';
  e.style.width = wP(i) + 'px';
  e.style.height = hP(i) + 'px';
  e.style.setProperty('--scale-factor', ech(i));
}
function libererCanvas(c) { if (c) { c.width = 0; c.height = 0; c.remove(); } }
function oterDetail(s) { if (s.detail) { libererCanvas(s.detail.canvas); s.detail = null; } }
function liberer(i) {
  const s = fen.get(i);
  if (!s) return;
  if (rendEnCours?.i === i) rendEnCours.tache?.cancel();
  s.texte?.tl.cancel();
  oublierCouche(s);
  libererCanvas(s.canvas);
  libererCanvas(s.vig);
  oterDetail(s);
  s.el.remove();
  fen.delete(i);
  // rend la mémoire des images de la page (sinon elle grimpe sans fin dans un cours scanné)
  doc?.pdf.getPage(i + 1).then(p => { if (!fen.has(i)) p.cleanup(); }).catch(() => {});
}

function majVisibles() {
  if (!doc?.pret) return;
  const y0 = vue.scrollTop, a = pageA(y0), b = pageA(y0 + doc.hVue);
  doc.a = a; doc.b = b;
  const sel = getSelection(), tenue = sel && !sel.isCollapsed ? [sel.anchorNode, sel.focusNode] : null;
  for (const [i, s] of [...fen]) {
    if ((i < a - 3 || i > b + 3) && !tenue?.some(n => s.el.contains(n))) liberer(i);
    else if (s.detail && (i < a || i > b)) oterDetail(s); // plus à l'écran : rend sa mémoire
  }
  for (let i = Math.max(0, a - 2); i <= Math.min(doc.n - 1, b + 2); i++) if (!fen.has(i)) creerFeuille(i);
  planifierRendus();
}
function creerFeuille(i) {
  const e = el('div', 'feuille');
  e.dataset.n = i + 1;
  const surl = el('div', 'calque surl'), rep = el('div', 'calque rep');
  e.append(surl, rep);
  placer(i, e);
  // les pages restent dans l'ordre du document : une sélection passe bien de l'une à l'autre
  let suivante = null, k0 = Infinity;
  for (const [k, s] of fen) if (k > i && k < k0) { k0 = k; suivante = s.el; }
  feuilles.insertBefore(e, suivante);
  fen.set(i, { el: e, vig: null, canvas: null, echelle: 0, dpr: 0, qualite: '', detail: null, surl, rep, texte: null, liens: false });
  dessinerSurlignages(i);
  montrerApercu(i);
}
// L'aperçu, préparé d'avance, s'affiche tout de suite ; la page nette le remplace.
function montrerApercu(i) {
  const d = doc, s = fen.get(i);
  if (!d?.apercus?.a(i) || !s || s.canvas || s.vig) return;
  const img = d.apercus.decodee(i);
  if (!img) { d.apercus.decoder([i]).then(() => { if (doc === d && fen.get(i) === s && d.apercus.decodee(i)) montrerApercu(i); }); return; }
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d').drawImage(img, 0, 0);
  s.el.prepend(c);
  s.vig = c;
}

// ---------- Rendu : une page à la fois, la page visée d'abord ----------
// Pendant qu'une molette tourne, les aperçus suffisent ; dès qu'elle ralentit, un brouillon,
// puis la page nette.
function facteur(i, q) {
  const aire = wP(i) * hP(i);
  let f = finesse() * (q === 'brouillon' ? 0.5 : 1);
  if (aire * f * f > PIXELS_MAX) f = Math.sqrt(PIXELS_MAX / aire);
  return f;
}
const aJour = (s, i, q) => s.erreur === ech(i) || (s.canvas && s.echelle === ech(i) && s.dpr === finesse() && (s.qualite === 'net' || q === 'brouillon'));
function planifierRendus() {
  if (!doc?.pret) return;
  const { a, b } = doc, q = scrub.actif ? scrub.qualite : 'net';
  const voulu = [];
  if (q) {
    const centre = vue.scrollTop + doc.hVue / 2, vis = [];
    for (let i = a; i <= b; i++) vis.push(i);
    vis.sort((x, y) => Math.abs(doc.haut[x] + hP(x) / 2 - centre) - Math.abs(doc.haut[y] + hP(y) / 2 - centre));
    const voisins = scrub.actif ? [] : sens >= 0 ? [b + 1, b + 2, a - 1] : [a - 1, a - 2, b + 1];
    for (const i of [...vis, ...voisins]) if (i >= 0 && i < doc.n && fen.has(i) && !aJour(fen.get(i), i, q)) voulu.push({ i, q });
  }
  fileRendu = voulu;
  if (rendEnCours) {
    const utile = rendEnCours.q === 'detail' ? !voulu.length : voulu.slice(0, 3).some(v => v.i === rendEnCours.i && v.q === rendEnCours.q);
    if (!utile) rendEnCours.tache?.cancel();
  }
  pomper();
}
async function pomper() {
  if (rendEnCours || !doc?.pret) return;
  const v = fileRendu.shift() || detailVoulu();
  if (!v) return;
  const { i, q, zone } = v, d = doc, echelle = ech(i), D = finesse(), t0 = performance.now();
  const travail = rendEnCours = { i, q, tache: null, annule: false };
  try {
    const page = await d.pdf.getPage(i + 1);
    if (doc !== d || !fen.has(i) || travail.annule) return;
    const v1 = page.getViewport({ scale: 1 });
    if (Math.abs(v1.width - d.w[i]) > 0.5 || Math.abs(v1.height - d.h[i]) > 0.5) { corrigerTaille(i, v1.width, v1.height); return; }
    const c = document.createElement('canvas');
    let vp;
    if (zone) {
      c.width = Math.round((zone.x1 - zone.x0) * D); c.height = Math.round((zone.y1 - zone.y0) * D);
      vp = page.getViewport({ scale: echelle * D, offsetX: -zone.x0 * D, offsetY: -zone.y0 * D });
    } else {
      const f = facteur(i, q);
      c.width = Math.max(1, Math.round(wP(i) * f)); c.height = Math.max(1, Math.round(hP(i) * f));
      vp = page.getViewport({ scale: echelle * f });
    }
    travail.tache = page.render({ canvas: c, viewport: vp });
    await travail.tache.promise;
    const s = fen.get(i);
    if (doc !== d || !s || (zone && ech(i) !== echelle)) { libererCanvas(c); return; }
    if (zone) {
      oterDetail(s);
      c.style.cssText = `inset:auto;left:${zone.x0}px;top:${zone.y0}px;width:${zone.x1 - zone.x0}px;height:${zone.y1 - zone.y0}px`;
      s.el.insertBefore(c, s.surl);
      s.detail = { canvas: c, echelle, dpr: D, ...zone };
    } else {
      libererCanvas(s.canvas);
      s.el.insertBefore(c, s.detail?.canvas || s.surl);
      Object.assign(s, { canvas: c, echelle, dpr: D, qualite: q });
      libererCanvas(s.vig); s.vig = null;
      d.couts.push(performance.now() - t0);
      if (d.couts.length > 7) d.couts.shift();
    }
  } catch (e) {
    if (e?.name !== 'RenderingCancelledException') {
      console.warn('Rendu de la page', i + 1, e);
      const s = fen.get(i);
      if (s) { if (zone) s.erreurDetail = true; else s.erreur = echelle; }
    }
  } finally {
    if (rendEnCours === travail) rendEnCours = null;
    if (doc === d) { planifierRendus(); if (calme && !fileRendu.length) preparerCouches(); } else pomper();
  }
}
// Un brouillon se fait-il en un clin d'œil ? (cours en texte : oui ; gros scan : non)
const renduRapide = d => { const l = [...d.couts].sort((a, b) => a - b); return l.length > 1 && l[l.length >> 1] < 45; };
function corrigerTaille(i, w, h) {
  doc.w[i] = w; doc.h[i] = h;
  remettreEnPage();
}
// Zoom, ou grand écran très fin : dessiner la page entière à la finesse de l'écran serait trop
// lourd. Dès que tu t'arrêtes, on redessine donc seulement la partie que tu vois.
function detailVoulu() {
  if (!calme || scrub.actif || g || pince) return null;
  const D = finesse(), y0 = vue.scrollTop, x0 = vue.scrollLeft, H = doc.hVue, W = vue.clientWidth;
  for (let i = doc.a; i <= doc.b; i++) {
    const s = fen.get(i), e = ech(i), w = wP(i), h = hP(i);
    if (!s?.canvas || s.qualite !== 'net' || s.echelle !== e || s.erreurDetail || s.canvas.width >= w * D * 0.98) continue;
    const px = gauche(i), py = doc.haut[i];
    const vu = { x0: clamp(x0 - px, 0, w), x1: clamp(x0 + W - px, 0, w), y0: clamp(y0 - py, 0, h), y1: clamp(y0 + H - py, 0, h) };
    if (vu.x1 - vu.x0 < 8 || vu.y1 - vu.y0 < 8) continue;
    const z = s.detail;
    if (z && z.echelle === e && z.dpr === D && z.x0 <= vu.x0 + 1 && z.x1 >= vu.x1 - 1 && z.y0 <= vu.y0 + 1 && z.y1 >= vu.y1 - 1) continue;
    // un peu plus grand que l'écran, pour ne pas recommencer au moindre mouvement
    for (let m = 0.25; m >= 0; m -= 0.05) {
      const zone = {
        x0: Math.floor(clamp(vu.x0 - W * m, 0, w) * D) / D, x1: Math.ceil(clamp(vu.x1 + W * m, 0, w) * D) / D,
        y0: Math.floor(clamp(vu.y0 - H * m, 0, h) * D) / D, y1: Math.ceil(clamp(vu.y1 + H * m, 0, h) * D) / D
      };
      if ((zone.x1 - zone.x0) * (zone.y1 - zone.y0) * D * D <= PIXELS_DETAIL) return { i, q: 'detail', zone };
    }
  }
  return null;
}

// ---------- Le calme : ce qui attend que tu ne bouges plus ----------
// Texte à sélectionner, liens, finesse maximale, aperçus : rien de tout ça ne se prépare
// pendant que la page défile, pour ne jamais la ralentir.
let calme = true, minuteurCalme = 0, couchesEnCours = false;
function agiter() {
  calme = false;
  doc?.apercus?.interrompre();
  clearTimeout(minuteurCalme);
  minuteurCalme = setTimeout(() => { calme = true; if (doc?.pret) { planifierRendus(); preparerCouches(); } }, 130);
}
async function preparerCouches() {
  if (couchesEnCours) return;
  couchesEnCours = true;
  try {
    for (let encore = true; encore;) {
      encore = false;
      const d = doc;
      if (!d?.pret || !calme || scrub.actif) return;
      const ordre = [];
      for (let i = d.a; i <= d.b; i++) ordre.push(i);
      ordre.push(d.b + 1, d.a - 1);
      for (const i of ordre) {
        const s = fen.get(i);
        if (!s?.canvas || s.qualite !== 'net' || ((s.texte || s.sansTexte) && s.liens)) continue;
        await assurerTexte(i);
        await assurerLiens(i);
        encore = true;
        if (doc !== d || !calme) return;
      }
    }
  } finally { couchesEnCours = false; }
}
const occupe = () => !calme || scrub.actif || !!g || !!pince || !!rendEnCours || fileRendu.length > 0 || !!ouverture;

// Les formats des pages, lus en arrière-plan (pages paysage au milieu d'un cours, etc.)
async function lireFormats(d) {
  let change = false;
  for (let i = 1; i < d.n; i++) {
    if (doc !== d) return;
    try {
      const v = (await d.pdf.getPage(i + 1)).getViewport({ scale: 1 });
      if (Math.abs(v.width - d.w[i]) > 0.5 || Math.abs(v.height - d.h[i]) > 0.5) { d.w[i] = v.width; d.h[i] = v.height; change = true; }
    } catch { /* page illisible : on garde le format par défaut */ }
    if (i % 40 === 0 || i === d.n - 1) {
      if (change && doc === d && !scrub.actif) { remettreEnPage(); majVisibles(); change = false; }
      await attendre(0);
    }
  }
}

// ---------- La couche de texte : sélection comme dans Chrome ----------
const couchesTexte = new Map(); // couche -> son repère de fin (voir plus bas)
async function assurerTexte(i) {
  const d = doc, s = fen.get(i);
  if (!d || !s || s.texte || s.sansTexte) return;
  try {
    const page = await d.pdf.getPage(i + 1);
    const contenu = await page.getTextContent();
    if (doc !== d || fen.get(i) !== s) return;
    memoriserTexte(d, i, contenu);
    const div = el('div', 'textLayer');
    const echelle = ech(i);
    const tl = new lib.TextLayer({ textContentSource: contenu, container: div, viewport: page.getViewport({ scale: echelle }) });
    await tl.render();
    if (doc !== d || fen.get(i) !== s) return;
    const fin = el('div', 'endOfContent');
    div.append(fin);
    couchesTexte.set(div, fin);
    s.rep.after(div);
    s.texte = { div, tl, echelle };
    if (echelle !== ech(i)) majTexte(i, s);
    dessinerReperes(i);
  } catch (e) {
    if (e?.name === 'AbortException') return;
    if (fen.get(i) === s) s.sansTexte = true;
    console.warn('Texte de la page', i + 1, e);
  }
}
function oublierCouche(s) { if (s.texte) couchesTexte.delete(s.texte.div); }
async function majTexte(i, s) {
  const d = doc;
  try {
    const page = await d.pdf.getPage(i + 1);
    if (doc !== d || fen.get(i) !== s || !s.texte) return;
    const e = ech(i);
    s.texte.tl.update({ viewport: page.getViewport({ scale: e }) });
    s.texte.echelle = e;
    dessinerReperes(i);
  } catch { /* rien */ }
}
// Quand la souris passe dans un blanc entre deux lignes, le navigateur aurait tendance à tout
// sélectionner d'un coup. Comme dans la visionneuse de PDF.js (Mozilla, licence Apache 2.0),
// un repère invisible suit le bout de la sélection et l'en empêche.
{
  let appuye = false, plageAvant = null;
  const ranger = (fin, couche) => { couche.append(fin); fin.style.width = fin.style.height = ''; couche.classList.remove('selecting'); };
  const toutRanger = () => couchesTexte.forEach(ranger);
  vue.addEventListener('pointerdown', e => { appuye = true; if (e.pointerType === 'mouse') e.target.closest?.('.textLayer')?.classList.add('selecting'); });
  addEventListener('pointerup', () => { appuye = false; toutRanger(); });
  addEventListener('pointercancel', () => { appuye = false; toutRanger(); });
  addEventListener('blur', () => { appuye = false; toutRanger(); });
  addEventListener('keyup', () => { if (!appuye) toutRanger(); });
  document.addEventListener('selectionchange', () => {
    const sel = getSelection();
    if (!couchesTexte.size) return;
    if (!sel.rangeCount) { toutRanger(); plageAvant = null; return; }
    const plage = sel.getRangeAt(0);
    for (const [couche, fin] of couchesTexte) { if (plage.intersectsNode(couche)) couche.classList.add('selecting'); else ranger(fin, couche); }
    if (/Firefox/.test(UA)) return; // Firefox s'en sort tout seul
    const parDebut = plageAvant && (plage.compareBoundaryPoints(Range.END_TO_END, plageAvant) === 0 || plage.compareBoundaryPoints(Range.START_TO_END, plageAvant) === 0);
    plageAvant = plage.cloneRange();
    let bout = parDebut ? plage.startContainer : plage.endContainer;
    if (bout.nodeType === Node.TEXT_NODE) bout = bout.parentNode;
    if (!parDebut && plage.endOffset === 0) {
      do {
        while (!bout.previousSibling) { bout = bout.parentNode; if (!bout || bout === feuilles || !feuilles.contains(bout)) return; }
        bout = bout.previousSibling;
      } while (!bout.childNodes.length);
    }
    const couche = bout.parentElement?.closest('.textLayer'), fin = couchesTexte.get(couche);
    if (!fin) return;
    fin.style.width = couche.style.width; fin.style.height = couche.style.height;
    bout.parentElement.insertBefore(fin, parDebut ? bout : bout.nextSibling);
  });
}

// ---------- Les liens du PDF : sommaire, renvois, sites ----------
async function assurerLiens(i) {
  const d = doc, s = fen.get(i);
  if (!d || !s || s.liens) return;
  s.liens = true;
  try {
    const page = await d.pdf.getPage(i + 1);
    const liens = (await page.getAnnotations({ intent: 'display' })).filter(a => a.subtype === 'Link' && (a.url || a.dest || a.action));
    if (!liens.length || doc !== d || fen.get(i) !== s) return;
    const v = page.getViewport({ scale: 1 }), couche = el('div', 'liens');
    for (const a of liens) {
      const [xa, ya, xb, yb] = v.convertToViewportRectangle(a.rect);
      const web = a.url && /^(https?|mailto):/i.test(a.url);
      if (a.url && !web) continue;
      const b = el(web ? 'a' : 'button');
      b.style.cssText = `left:${(Math.min(xa, xb) / v.width * 100).toFixed(3)}%;top:${(Math.min(ya, yb) / v.height * 100).toFixed(3)}%;width:${(Math.abs(xb - xa) / v.width * 100).toFixed(3)}%;height:${(Math.abs(yb - ya) / v.height * 100).toFixed(3)}%`;
      if (web) { b.href = a.url; b.target = '_blank'; b.rel = 'noopener noreferrer'; b.title = a.url; b.setAttribute('aria-label', a.url); }
      else { b.type = 'button'; b.setAttribute('aria-label', 'Lien dans le PDF'); b.onclick = () => suivreLien(d, a); }
      couche.append(b);
    }
    s.el.append(couche);
  } catch (e) { console.warn('Liens de la page', i + 1, e); }
}
// Où mène une destination du PDF : la page, et la hauteur dans la page (0 à 1)
async function lireDestination(d, dest) {
  if (typeof dest === 'string') dest = await d.pdf.getDestination(dest);
  if (!Array.isArray(dest) || dest[0] == null) return null;
  const page = typeof dest[0] === 'number' ? dest[0] : await d.pdf.getPageIndex(dest[0]);
  if (!(page >= 0 && page < d.n)) return null;
  const genre = dest[1]?.name, haut = genre === 'XYZ' ? dest[3] : genre === 'FitH' || genre === 'FitBH' ? dest[2] : genre === 'FitR' ? dest[5] : null;
  let dans = 0;
  if (typeof haut === 'number') {
    const v = (await d.pdf.getPage(page + 1)).getViewport({ scale: 1 });
    dans = clamp(v.convertToViewportPoint(0, haut)[1] / v.height, 0, 0.97);
  }
  return { page, dans };
}
async function suivreLien(d, a) {
  const p = pageCourante();
  let cible = null;
  if (a.dest) { try { cible = await lireDestination(d, a.dest); } catch { /* destination illisible */ } }
  else cible = { NextPage: { page: p + 1 }, PrevPage: { page: p - 1 }, FirstPage: { page: 0 }, LastPage: { page: d.n - 1 } }[a.action];
  if (doc !== d) return;
  if (cible) sauterAvecRetour(clamp(cible.page, 0, d.n - 1), cible.dans || 0);
  else toast('Ce lien ne mène nulle part dans ce PDF.');
}

// ---------- Ouvrir un document ----------
async function ouvrirOctets(o, octets, meta) {
  let m;
  try { m = await libPret; } catch { if (!o.annulee) chargementErreur("Le moteur PDF n'a pas pu se charger : recharge la page."); return; }
  if (o.annulee) return;
  chargement(meta.nom, 'Ouverture…');
  const tache = o.tache = m.getDocument({ data: octets, wasmUrl: WASM, standardFontDataUrl: POLICES_PDF });
  tache.onPassword = (maj, raison) => {
    if (o.annulee) return;
    $('#chTexte').textContent = raison === m.PasswordResponses.INCORRECT_PASSWORD ? 'Mot de passe incorrect, réessaie.' : 'Ce PDF est protégé par un mot de passe.';
    $('#chMdp').hidden = false; $('#chOk').hidden = false; $('#chOk').textContent = 'Ouvrir';
    const champ = $('#mdp'); champ.value = ''; champ.focus();
    const valider = ev => { ev?.preventDefault(); $('#chMdp').onsubmit = null; $('#chOk').onclick = null; $('#chMdp').hidden = true; $('#chOk').hidden = true; $('#chTexte').textContent = 'Ouverture…'; maj(champ.value); };
    $('#chMdp').onsubmit = valider; $('#chOk').onclick = valider;
  };
  let pdf, cle, v1;
  try { pdf = await tache.promise; }
  catch (e) {
    if (!o.annulee) chargementErreur(e?.name === 'InvalidPDFException' ? "Ce fichier n'est pas un PDF lisible." : "Ce PDF n'a pas pu être ouvert.");
    return;
  }
  try { cle = await cleDe(pdf); v1 = (await pdf.getPage(1)).getViewport({ scale: 1 }); }
  catch { if (!o.annulee) chargementErreur("La première page n'a pas pu être lue."); return; }
  if (o.annulee) return;
  if (ouverture === o) ouverture = null; // réussi : plus rien à annuler
  fermerDoc();                           // referme le PDF d'avant
  const n = pdf.numPages;
  const d = doc = {
    pdf, tache, cle, n, nom: meta.nom, taille: meta.taille, driveId: meta.driveId || '', dossier: meta.dossier || null, modifie: meta.modifie || '',
    w: new Float64Array(n).fill(v1.width), h: new Float64Array(n).fill(v1.height), haut: new Float64Array(n),
    larg: 0, total: 0, hVue: 0, dispoW: 0, dispoH: 0, a: 0, b: 0, pret: false, couts: [], apercus: null,
    bouge: false, reveil: performance.now(), dernier: null, distantLu: false, vu: 0, arrets: [], ailleurs: null, seul: false,
    textes: new Array(n), chapitres: [], surl: lireSurl(cle), liste: []
  };
  d.liste = listeSurl(d.surl);
  if (ecran.vue === 'lecteur') remplacer({ cle });
  const locaux = local.lire('docs', {});
  let loc = locaux[cle];
  if (!d.driveId && loc?.driveId) d.driveId = loc.driveId;
  if (!d.dossier && loc?.dossier) d.dossier = loc.dossier;
  // le même cours, dans une nouvelle version : on reprend à la page où tu en étais
  const avant = !loc && d.driveId && entrees.find(e => e.driveId === d.driveId && e.cle !== cle && e.page > 1);
  if (avant) { loc = { page: Math.min(avant.page, n), dans: avant.dans || 0, maj: 0, appareil: APPAREIL }; toast(`Ce PDF a changé dans Drive depuis ta dernière lecture : reprise p. ${loc.page}.`, { duree: 7000 }); }
  $('#titre').textContent = d.nom;
  $('#titre').title = d.nom;
  document.title = d.nom.replace(/\.pdf$/i, '') + ' · Liseuse';
  $('#bulleTot').textContent = '/ ' + n;
  tambour.setAttribute('aria-valuemax', n); rail.setAttribute('aria-valuemax', n);
  zoom.mode = ['largeur', 'page', 'libre'].includes(affichage.zoom) ? affichage.zoom : 'largeur';
  mettreEnPage();
  d.apercus = new Apercus({ pdf, cle, n, occupe, affichee: i => fen.has(i), centre: () => (doc === d ? pageCourante() : 0), prete: montrerApercu });
  d.pret = true;
  if (loc?.page) {
    const a = { page: clamp(loc.page - 1, 0, n - 1), dans: clamp(+loc.dans || 0, 0, 1) };
    d.dernier = { ...a, maj: loc.maj || 0 };
    d.vu = loc.vu || 0;
    allerAncre(a);
  } else { vue.scrollTop = 0; d.dernier = { ...ancre(), maj: 0 }; }
  $('#chargement').hidden = true;
  mesurerRail(); majZoomLabel(); majVisibles(); majIndicateur(); dessinerChapitres();
  vue.focus({ preventScroll: true });
  majFocus();
  garderEcranAllume();
  const entree = { ...(loc || { page: 1, dans: 0, maj: 0, appareil: APPAREIL }), nom: d.nom, pages: n, taille: d.taille || 0, type: 'pdf' };
  if (d.driveId) entree.driveId = d.driveId;
  if (d.dossier) entree.dossier = d.dossier;
  locaux[cle] = entree;
  local.ecrire('docs', locaux);
  if (meta.blob) garderIci(cle, d.nom, meta.blob, { driveId: d.driveId, modifie: d.modifie }); else toucherIci(cle);
  ecouterDoc(d);
  lireChapitres(d);
  lireFormats(d);
  d.apercus.demarrer();
  if (meta.cache) verifierVersion(d);
}
// Le PDF gardé ici a-t-il été remplacé dans Drive depuis ? (seulement si l'accès à Drive est déjà ouvert)
async function verifierVersion(d) {
  if (!d.driveId || !d.modifie || !compte.connecte() || !compte.driveAutorise()) return;
  try {
    const f = await compte.infosFichier(d.driveId);
    if (doc !== d || !f?.modifie || f.modifie === d.modifie) return;
    toast('Ce PDF a été mis à jour dans Drive.', { action: 'Ouvrir la nouvelle version', faire: () => ouvrirDepuisDrive({ ...f, dossier: d.dossier }), duree: 12000 });
  } catch { /* tant pis */ }
}
async function cleDe(pdf) {
  const [a, b] = pdf.fingerprints || [];
  const texte = `${a || ''}|${b || ''}|${pdf.numPages}`;
  try {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texte)));
    return 'pdf-' + [...h.slice(0, 12)].map(x => x.toString(16).padStart(2, '0')).join('');
  } catch {
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (const ch of texte) { const c = ch.charCodeAt(0); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519); }
    return 'pdf-' + (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16);
  }
}
function fermerDoc() {
  sauver(true);
  arreterGlisse(); arreterAnim(); arreterScrub();
  cacherMiniBarre(); cacherRecherche();
  $('#vSurl').hidden = true;
  if (ecran.volet) remplacer({ volet: '' });
  if (rendEnCours) { rendEnCours.annule = true; rendEnCours.tache?.cancel(); rendEnCours = null; }
  fileRendu = [];
  arreterEcouteDoc(doc);
  doc?.apercus?.arreter();
  for (const i of [...fen.keys()]) liberer(i);
  couchesTexte.clear();
  feuilles.replaceChildren();
  $('#chapitres').replaceChildren();
  if (doc) { const t = doc.tache; doc = null; t.destroy().catch(() => {}); }
  libererEcran();
  $('#retour').hidden = true;
  $('#ailleurs').hidden = true;
}

// =====================================================================
//  Ta page : gardée ici, envoyée au compte, reprise sur l'autre appareil
// =====================================================================
function ecouterDoc(d) {
  arreterEcouteDoc(d);
  if (!d || !compte.connecte()) return;
  const erreur = e => { arreterEcouteDoc(d); erreurSync(e); };
  d.arrets = [
    compte.ecouter(['docs', d.cle], (r, infos) => { etatReseau(infos); recevoirPosition(d, r, infos); }, erreur),
    compte.ecouter(['surlignages', d.cle], (r, infos) => recevoirSurl(d, r, infos), erreur)
  ];
}
function arreterEcouteDoc(d) { if (d) { d.arrets.forEach(f => f()); d.arrets = []; } }
// Ce que le compte sait de ce PDF : au moment de l'ouvrir, puis à chaque changement
function recevoirPosition(d, r, infos) {
  if (doc !== d || infos.cache || infos.attente) return; // on attend la réponse du serveur
  const premiere = !d.distantLu;
  d.distantLu = true;
  if (!r || r.retire) { // jamais ouvert, ou retiré de la liste : l'ouvrir le remet ; retiré ailleurs pendant qu'il est ouvert ici : seulement si tu continues à le lire
    d.vu = r?.maj || 0;
    if (premiere) envoyerPosition(d);
    return;
  }
  if (!d.driveId && r.driveId) d.driveId = r.driveId;
  if (!d.dossier && r.dossier) d.dossier = r.dossier;
  const ici = d.dernier, dAilleurs = r.session !== SESSION && +r.page >= 1;
  if (dAilleurs && (r.maj || 0) > (ici?.maj || 0)) {
    d.ailleurs = r;
    if (d.seul || document.hidden || d.ancreCachee) { /* au réveil */ }
    else if (!d.bouge && performance.now() - d.reveil < 20000) reprendre(d);
    else proposerAilleurs(d);
  } else if (premiere) {
    // tu as lu ici sans réseau, et ailleurs entre-temps : ta dernière lecture gagne, l'autre reste à un toucher
    if (dAilleurs && ici && (r.maj || 0) > d.vu && Math.abs(r.page - 1 - ici.page) >= 2) { d.ailleurs = r; proposerAilleurs(d); }
    if ((ici?.maj || 0) > (r.maj || 0) || (d.driveId && r.driveId !== d.driveId) || (d.dossier && r.dossier?.id !== d.dossier.id)) envoyerPosition(d);
  }
  if ((r.maj || 0) > d.vu) { d.vu = r.maj; const l = local.lire('docs', {}); if (l[d.cle]) { l[d.cle].vu = d.vu; local.ecrire('docs', l); } }
}
// Va à la page lue sur l'autre appareil
function reprendre(d) {
  const r = d.ailleurs;
  d.ailleurs = null;
  $('#ailleurs').hidden = true;
  if (!r || doc !== d) return;
  const cible = { page: clamp(r.page - 1, 0, d.n - 1), dans: clamp(+r.dans || 0, 0, 1) }, avant = ancre();
  arreterGlisse(); arreterAnim();
  allerAncre(cible);
  d.dernier = { ...cible, maj: r.maj };
  memoriserIci(d, cible, r.maj, r.appareil, r.session);
  majVisibles(); majIndicateur();
  if (avant.page !== cible.page) toast(`Repris p. ${r.page}, là où tu t'étais arrêté ${surAppareil(r.appareil)}.`, { action: 'Annuler', faire: () => { if (doc !== d) return; d.seul = true; d.bouge = true; allerAncre(avant); majVisibles(); }, duree: 7000 });
}
// Tu es en train de lire ici : on ne déplace rien, on propose
function proposerAilleurs(d) {
  const r = d.ailleurs;
  if (!r || r.page - 1 === pageCourante()) { $('#ailleurs').hidden = true; return; }
  const ou = surAppareil(r.appareil);
  $('#ailleursTxt').textContent = `${ou[0].toUpperCase()}${ou.slice(1)}, tu en es p. ${r.page}.`;
  $('#ailleurs').hidden = false;
}
$('#ailleursOui').onclick = () => {
  const d = doc, r = d?.ailleurs;
  $('#ailleurs').hidden = true;
  if (!r) return;
  d.ailleurs = null;
  d.bouge = true;
  sauterAvecRetour(clamp(r.page - 1, 0, d.n - 1), clamp(+r.dans || 0, 0, 1), true);
};
$('#ailleursNon').onclick = () => { $('#ailleurs').hidden = true; if (doc) { doc.ailleurs = null; doc.seul = true; } vue.focus({ preventScroll: true }); };
// La liseuse revient au premier plan : on reprend là où l'autre appareil en était
function reveil() {
  const d = doc;
  relancerEcoutes();
  if (corps.dataset.vue === 'biblio') construireBiblio();
  if (!d?.pret || d.ancreCachee || corps.dataset.vue !== 'lecteur') return;
  if (d.ailleurs && !d.seul) { reprendre(d); return; }
  d.reveil = performance.now();
  d.bouge = false;
}

let minuteurSauver = 0, minuteurEnvoi = 0, dernierEnvoi = 0;
function planifierSauvegarde() { clearTimeout(minuteurSauver); minuteurSauver = setTimeout(sauver, 1200); }
function memoriserIci(d, a, maj, appareil, session) {
  const locaux = local.lire('docs', {});
  const e = { ...(locaux[d.cle] || {}), nom: d.nom, pages: d.n, taille: d.taille || 0, type: 'pdf', page: a.page + 1, dans: +a.dans.toFixed(4), maj, appareil, session, vu: d.vu };
  if (d.driveId) e.driveId = d.driveId;
  if (d.dossier) e.dossier = d.dossier;
  locaux[d.cle] = e;
  local.ecrire('docs', locaux);
}
// vite : on part (écran éteint, PDF refermé), l'envoi n'attend pas
function sauver(vite = false) {
  clearTimeout(minuteurSauver);
  const d = doc;
  if (!d?.pret || d.ancreCachee || !vue.clientHeight) return;
  const a = ancre();
  if (!d.dernier || a.page !== d.dernier.page || Math.abs(a.dans - d.dernier.dans) >= 0.003) {
    const maj = Date.now();
    d.dernier = { ...a, maj };
    memoriserIci(d, a, maj, APPAREIL, SESSION);
    d.aEnvoyer = true;
  }
  if (!d.aEnvoyer) return;
  clearTimeout(minuteurEnvoi);
  const reste = vite === true ? 0 : 4000 - (Date.now() - dernierEnvoi); // au plus un envoi toutes les 4 s
  if (reste <= 0) envoyerPosition(d);
  else minuteurEnvoi = setTimeout(() => { if (doc === d && d.aEnvoyer) envoyerPosition(d); }, reste);
}
// Tant que le serveur n'a pas dit où tu en étais ailleurs, on n'envoie rien : dès qu'il répond,
// recevoirPosition s'en charge. (PDF refermé avant ? rattraper() l'enverra plus tard.)
function envoyerPosition(d) {
  const l = local.lire('docs', {})[d.cle];
  if (!l || !d.distantLu || !compte.connecte()) return;
  d.aEnvoyer = false;
  dernierEnvoi = Date.now();
  envoyer(champsDoc(l), 'docs', d.cle);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { sauver(true); arreterGlisse(); }
  else { reveil(); garderEcranAllume(); }
});
addEventListener('pagehide', () => sauver(true));
let dernierFocus = 0;
addEventListener('focus', () => { majFocus(); if (Date.now() - dernierFocus > 4000) reveil(); });
addEventListener('blur', () => { dernierFocus = Date.now(); majFocus(); arreterGlisse(); });

// ---------- Écran allumé pendant la lecture (tablette) ----------
let verrouEcran = null;
async function garderEcranAllume() {
  if (!TACTILE || !doc || document.hidden || verrouEcran) return;
  try { verrouEcran = await navigator.wakeLock.request('screen'); verrouEcran.addEventListener('release', () => { verrouEcran = null; }); } catch { /* refusé : tant pis */ }
}
function libererEcran() { try { verrouEcran?.release(); } catch { /* rien */ } verrouEcran = null; }

// ---------- Indicateurs ----------
let courseRail = 0; // distance que peut parcourir la poignée, mesurée quand l'écran change de taille
function mesurerRail() { courseRail = Math.max(0, rail.clientHeight - poignee.offsetHeight); }
function majIndicateur() {
  if (!doc?.pret) return;
  const p = scrub.actif ? scrub.page : pageCourante();
  if (p !== majIndicateur.p || doc !== majIndicateur.d) {
    majIndicateur.p = p; majIndicateur.d = doc;
    $('#bPage').textContent = `${p + 1} / ${doc.n}`;
    $('#poigneeNum').textContent = p + 1;
    tambour.setAttribute('aria-valuenow', p + 1); rail.setAttribute('aria-valuenow', p + 1);
  }
  let f = 0;
  if (doc.n > 1) { const a = scrub.actif ? null : ancre(); f = a ? clamp((a.page + a.dans) / (doc.n - 1), 0, 1) : scrub.page / (doc.n - 1); }
  poignee.style.setProperty('--y', Math.round(f * courseRail) + 'px');
}
function majZoomLabel() {
  $('#bMode').textContent = zoom.mode === 'largeur' ? 'Largeur' : zoom.mode === 'page' ? 'Page' : Math.round(zoom.facteur * 100) + ' %';
}

// ---------- Les chapitres (signets du PDF) : repères sur la molette rapide ----------
async function lireChapitres(d) {
  let plan = null;
  try { plan = await d.pdf.getOutline(); } catch { /* pas de signets */ }
  if (!plan?.length || doc !== d) return;
  const liste = [];
  const ajouter = async (items, niveau) => {
    for (const it of items) {
      if (liste.length > 400 || doc !== d) return;
      try {
        const cible = await lireDestination(d, it.dest);
        if (cible) liste.push({ titre: (it.title || '').trim() || 'Sans titre', ...cible, niveau });
      } catch { /* destination illisible */ }
      if (niveau < 1 && it.items?.length) await ajouter(it.items, niveau + 1);
    }
  };
  await ajouter(plan, 0);
  if (doc !== d) return;
  d.chapitres = liste.sort((a, b) => a.page - b.page || a.niveau - b.niveau || a.dans - b.dans);
  dessinerChapitres();
}
function dessinerChapitres() {
  const box = $('#chapitres');
  box.replaceChildren();
  if (!doc?.chapitres?.length || doc.n < 2) return;
  const principaux = doc.chapitres.filter(c => c.niveau === 0);
  const montres = principaux.length >= 2 ? principaux : doc.chapitres;
  for (const c of montres.slice(0, 120)) {
    const i = el('i');
    i.style.top = (c.page / (doc.n - 1) * 100).toFixed(2) + '%';
    i.title = c.titre;
    box.append(i);
  }
}
// Le chapitre d'une page, avec sa sous-partie s'il y en a une : « Neurologie › Partie 18 »
function chapitreDe(p) {
  const l = doc?.chapitres;
  if (!l?.length) return '';
  let chap = null, sous = null;
  for (const c of l) {
    if (c.page > p) break;
    if (c.niveau === 0) { chap = c; sous = null; } else sous = c;
  }
  return [chap?.titre, sous?.titre].filter(Boolean).join(' › ');
}

// ---------- Barre du haut : se cache quand tu lis vers le bas ----------
let barreIgnoreeJusqua = 0;
const ignorerBarre = () => { barreIgnoreeJusqua = performance.now() + 250; };
function montrerBarre(oui) { lecteur.classList.toggle('barre-cachee', !oui); }
function gererBarre(dy) {
  if (performance.now() < barreIgnoreeJusqua || scrub.actif || pince) return;
  if (!$('#vRecherche').hidden || !$('#vSurl').hidden) return;
  if (vue.scrollTop < 30) montrerBarre(true);
  else if (dy > 4) montrerBarre(false);
  else if (dy < -12) montrerBarre(true);
}
lecteur.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && e.clientY < 56) montrerBarre(true); });

// ---------- Défilement ----------
let rafScroll = 0;
vue.addEventListener('scroll', () => {
  if (!doc?.pret || !vue.clientHeight || doc.ancreCachee) return;
  const y = vue.scrollTop, dy = y - dernierScroll;
  dernierScroll = y;
  if (dy) sens = dy > 0 ? 1 : -1;
  gererBarre(dy);
  agiter();
  if (!mini.hidden) cacherMiniBarre();
  if (rafScroll) return;
  rafScroll = requestAnimationFrame(() => { rafScroll = 0; majVisibles(); majIndicateur(); planifierSauvegarde(); });
}, { passive: true });
new ResizeObserver(() => {
  if (!doc?.pret || !vue.clientHeight || doc.ancreCachee) return;
  mesurerRail();
  remettreEnPage();
  majVisibles(); majIndicateur();
}).observe(vue);

// ---------- ↑ ↓ : le défilement d'EDNi+ ----------
// Tant que la touche est enfoncée, ça défile, toujours à la même vitesse, sans accélération
// ni ralentissement ; au relâchement, arrêt net. Vitesse « × N » celle de Chrome touche
// maintenue (1 200 px/s) ; double appui : 2 fois plus vite. La position est calculée depuis
// l'instant exact de l'appui : le même appui fait toujours la même distance, quelle que soit
// la fluidité de l'écran.
const VITESSE_CHROME = 1200;
const DOUBLE_APPUI_BREF = 300, DOUBLE_ECART = 250;
let g = null, dernierAppui = null;
function appuiFleche(e) {
  const s = e.key === 'ArrowDown' ? 1 : -1;
  if (g && g.sens === s) { g.touche = e.key; return; } // le clavier répète l'appui : on continue, sans à-coup
  arreterGlisse(); arreterAnim();
  const t0 = e.timeStamp;
  let V = VITESSE_CHROME * reglages.vitesse;
  const p = dernierAppui;
  if (reglages.doubleAppui && p && p.touche === e.key && p.duree <= DOUBLE_APPUI_BREF && t0 - p.fin <= DOUBLE_ECART) V *= 2;
  g = { sens: s, touche: e.key, origine: vue.scrollTop, t0, V, raf: 0 };
  doc.bouge = true;
  g.raf = requestAnimationFrame(imageGlisse);
}
function placerGlisse(t) { vue.scrollTop = clamp(g.origine + g.sens * g.V * Math.max(0, t - g.t0) / 1000, 0, doc.total - doc.hVue); }
function imageGlisse(t) { if (!g) return; placerGlisse(t); g.raf = requestAnimationFrame(imageGlisse); }
function relacheFleche(e) {
  if (!g || e.key !== g.touche) return;
  placerGlisse(e.timeStamp);
  dernierAppui = { touche: g.touche, fin: e.timeStamp, duree: e.timeStamp - g.t0 };
  arreterGlisse();
}
function arreterGlisse() { if (g) { cancelAnimationFrame(g.raf); g = null; if (doc?.pret) agiter(); } }

// Petits sauts animés (Espace, Pg↓, Pg↑)
let anim = 0;
function arreterAnim() { cancelAnimationFrame(anim); anim = 0; roue = null; }
function animerVers(y, duree = 200) {
  arreterAnim();
  const y0 = vue.scrollTop, t0 = performance.now();
  y = clamp(y, 0, doc.total - doc.hVue);
  const pas = t => { const k = clamp((t - t0) / duree, 0, 1); vue.scrollTop = y0 + (y - y0) * (1 - (1 - k) ** 3); anim = k < 1 ? requestAnimationFrame(pas) : 0; };
  anim = requestAnimationFrame(pas);
}

const lecteurOuvert = () => corps.dataset.vue === 'lecteur' && doc?.pret && $('#voile').hidden && $('#chargement').hidden;
addEventListener('keydown', e => {
  if (!$('#voile').hidden) { if (e.key === 'Escape') fermerPanneau(); return; }
  if (corps.dataset.vue === 'drive' && e.key === 'Escape' && !e.target.closest?.('input')) { reculer(); return; }
  if (corps.dataset.vue === 'lecteur' && !$('#chargement').hidden && e.key === 'Escape') { reculer(); return; } // comme « Annuler »
  if (!lecteurOuvert()) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); ouvrirRecherche(); return; }
  if (e.key === 'F3') { e.preventDefault(); if (rech.res.length) allerResultat(rech.actif + (e.shiftKey ? -1 : 1)); else ouvrirRecherche(); return; }
  if (e.key === 'Escape') {
    if (!mini.hidden) { cacherMiniBarre(); getSelection()?.removeAllRanges(); return; }
    if (ecran.volet) { fermerVolets(); return; }
  }
  if (e.target.closest?.('input, textarea, select')) return;
  if ((e.key === 'g' || e.key === 'G') && !ctrl && !e.altKey && instantane?.texte) { e.preventDefault(); chercherGoogle(instantane.texte); return; }
  if (e.altKey) return; // Alt + ← : retour
  switch (e.key) {
    case 'ArrowDown': case 'ArrowUp':
      if (ctrl) return;
      e.preventDefault(); appuiFleche(e); break;
    case 'ArrowRight': e.preventDefault(); sauterPage(pageCourante() + 1); break;
    case 'ArrowLeft': e.preventDefault(); sauterPage(pageCourante() - 1); break;
    case 'PageDown': e.preventDefault(); doc.bouge = true; animerVers(vue.scrollTop + doc.hVue - 70); break;
    case 'PageUp': e.preventDefault(); doc.bouge = true; animerVers(vue.scrollTop - doc.hVue + 70); break;
    case ' ':
      if (e.target.closest?.('button, a')) return;
      e.preventDefault(); doc.bouge = true; animerVers(vue.scrollTop + (e.shiftKey ? -1 : 1) * (doc.hVue - 70)); break;
    case 'Home': e.preventDefault(); sauterAvecRetour(0); break;
    case 'End': e.preventDefault(); sauterAvecRetour(doc.n - 1); break;
    case '+': case '=': if (ctrl) { e.preventDefault(); zoomPas(1.15); } break;
    case '-': if (ctrl) { e.preventDefault(); zoomPas(1 / 1.15); } break;
    case '0': if (ctrl) { e.preventDefault(); changerMode('largeur'); } break;
  }
});
addEventListener('keyup', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') relacheFleche(e); });

// ---------- La molette de la souris ----------
// Ctrl + molette : zoom. Sur la tablette, Chrome saute d'un cran à l'autre : ici, la page
// rejoint le cran suivant en douceur, et les crans s'additionnent.
let roue = null; // { cible, y, t }
function imageRoue(t) {
  if (!roue) return;
  const dt = Math.min(50, t - roue.t);
  roue.t = t;
  roue.y += (roue.cible - roue.y) * (1 - Math.exp(-dt / 45));
  if (Math.abs(roue.cible - roue.y) < 0.6) { vue.scrollTop = roue.cible; roue = null; return; }
  vue.scrollTop = roue.y;
  anim = requestAnimationFrame(imageRoue);
}
vue.addEventListener('wheel', e => {
  arreterGlisse();
  if (!doc?.pret) return;
  doc.bouge = true;
  if (e.ctrlKey) {
    e.preventDefault(); arreterAnim();
    const r = vue.getBoundingClientRect();
    zoomAutour(facteurActuel() * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)), e.clientX - r.left, e.clientY - r.top);
    return;
  }
  const dy = e.deltaY * (e.deltaMode === 1 ? 33 : 1);
  if (!ANDROID || e.shiftKey || Math.abs(dy) < 30 || Math.abs(e.deltaX) > Math.abs(dy)) { arreterAnim(); return; } // pavé tactile ou ordinateur : le navigateur s'en charge
  e.preventDefault();
  if (!roue) { arreterAnim(); roue = { cible: vue.scrollTop, y: vue.scrollTop, t: performance.now() }; anim = requestAnimationFrame(imageRoue); }
  roue.cible = clamp(roue.cible + dy, 0, doc.total - doc.hVue);
}, { passive: false });

// ---------- Aller à une page ----------
function allerPage(i) {
  i = clamp(i, 0, doc.n - 1);
  ignorerBarre();
  vue.scrollTop = doc.haut[i] - (lecteur.classList.contains('barre-cachee') ? MARGE : HAUT0);
  majVisibles(); majIndicateur();
}
function sauterPage(i) {
  if (!doc?.pret) return;
  arreterGlisse(); arreterAnim();
  doc.bouge = true;
  allerPage(i);
}

// dans : hauteur dans la page (0 : tout en haut)
function sauterAvecRetour(i, dans = 0, exact = false) {
  if (!doc?.pret) return;
  const dep = ancre();
  sauterPage(i);
  if (dans > 0.01 || exact) {
    ignorerBarre();
    vue.scrollTop = exact ? doc.haut[i] + dans * hP(i) - REF : doc.haut[i] + dans * hP(i) - HAUT0 - 12;
    majVisibles(); majIndicateur();
  }
  if (Math.abs(dep.page - i) >= 2) proposerRetour(dep);
}

// ---------- Les molettes ----------
// Molette rapide (macrométrique) : sa hauteur, c'est tout le document, avec les chapitres
// en repère. Molette précise (micrométrique) : une page par cran. Dans les deux cas, la vue
// principale montre la page visée en direct, et la bulle son numéro et son chapitre.
const scrub = { actif: false, page: 0, montree: -1, enRoute: false, depart: null, fin: 0, vise: false, qualite: '', t1: 0, t2: 0 };
function debutScrub() {
  if (!doc?.pret) return false;
  clearTimeout(scrub.fin);
  if (!scrub.actif) {
    arreterGlisse(); arreterAnim(); cacherMiniBarre();
    Object.assign(scrub, { actif: true, depart: ancre(), page: pageCourante(), montree: -1, qualite: '' });
    doc.bouge = true;
    lecteur.classList.add('scrub');
    majBulle();
  }
  return true;
}
function majBulle() {
  $('#bulleNum').textContent = scrub.page + 1;
  const c = chapitreDe(scrub.page);
  $('#bulleChap').hidden = !c;
  $('#bulleChap').textContent = c;
}
function viser(i) {
  i = clamp(Math.round(i), 0, doc.n - 1);
  if (i === scrub.page && scrub.vise) return;
  scrub.page = i; scrub.vise = true;
  // Tant que ça tourne, l'aperçu suffit : dessiner chaque page au passage ferait attendre celle
  // que tu vises. Dès que ça ralentit : un brouillon, puis la page nette.
  scrub.qualite = renduRapide(doc) ? 'brouillon' : '';
  clearTimeout(scrub.t1); clearTimeout(scrub.t2);
  scrub.t1 = setTimeout(() => { scrub.qualite = 'brouillon'; planifierRendus(); }, 70);
  scrub.t2 = setTimeout(() => { scrub.qualite = 'net'; planifierRendus(); }, 350);
  majBulle();
  suivreVisee();
}
// Les aperçus de la page visée sont décodés d'abord (quelques millièmes de seconde), puis on y
// va : elle apparaît dessinée, jamais blanche. Si ça tourne vite, on saute à la plus récente.
async function suivreVisee() {
  if (scrub.enRoute) return;
  scrub.enRoute = true;
  try {
    while (scrub.actif && doc?.pret && scrub.montree !== scrub.page) {
      const d = doc, i = scrub.page, l = [], fin = pageA(d.haut[i] + d.hVue);
      for (let k = i; k <= fin; k++) if (d.apercus.a(k) && !d.apercus.decodee(k)) l.push(k);
      if (l.length) await d.apercus.decoder(l);
      if (doc !== d || !scrub.actif) continue;
      scrub.montree = i;
      allerPage(i);
      d.apercus.decoder([i + 1, i + 2, i - 1].filter(k => k >= 0 && k < d.n)); // les voisines, d'avance
    }
  } finally { scrub.enRoute = false; }
}
function arreterScrub() {
  clearTimeout(scrub.fin); clearTimeout(scrub.t1); clearTimeout(scrub.t2);
  if (scrub.actif && scrub.vise && doc?.pret && scrub.montree !== scrub.page) { scrub.montree = scrub.page; allerPage(scrub.page); }
  scrub.actif = scrub.vise = false; scrub.qualite = '';
  lecteur.classList.remove('scrub');
  tambour.classList.remove('actif'); rail.classList.remove('actif');
}
function finScrub(apres = 0) {
  clearTimeout(scrub.fin);
  scrub.fin = setTimeout(() => {
    if (!scrub.actif) return;
    arreterScrub();
    if (!doc?.pret) return;
    majIndicateur(); planifierRendus(); agiter(); sauver();
    const dep = scrub.depart;
    if (dep && Math.abs(dep.page - scrub.page) >= 2) proposerRetour(dep);
  }, apres);
}
function proposerRetour(dep) {
  const b = $('#retour');
  b.textContent = `↩ Revenir à la p. ${dep.page + 1}`;
  b.hidden = false;
  b.onclick = () => { b.hidden = true; allerAncre(dep); majVisibles(); majIndicateur(); };
  clearTimeout(proposerRetour.t);
  proposerRetour.t = setTimeout(() => { b.hidden = true; }, 8000);
}

// Molette précise : glisser (souris ou doigt), molette de la souris, boutons ▲ ▼
const PAS_PRECIS = 26; // px de glissement par page
let rotation = 0;
function tourner(dy) { rotation += dy; tambour.style.setProperty('--rot', (rotation % 10) + 'px'); }
tambour.addEventListener('pointerdown', e => {
  if (!debutScrub()) return;
  e.preventDefault();
  tambour.setPointerCapture(e.pointerId);
  tambour.classList.add('actif');
  let y = e.clientY, acc = 0;
  const bouger = ev => {
    const dy = ev.clientY - y; y = ev.clientY;
    acc += dy; tourner(dy);
    let pas = 0;
    while (acc >= PAS_PRECIS) { acc -= PAS_PRECIS; pas++; }
    while (acc <= -PAS_PRECIS) { acc += PAS_PRECIS; pas--; }
    if (pas) viser(scrub.page + pas);
  };
  const lacher = () => {
    tambour.removeEventListener('pointermove', bouger);
    tambour.removeEventListener('pointerup', lacher);
    tambour.removeEventListener('pointercancel', lacher);
    finScrub(350);
  };
  tambour.addEventListener('pointermove', bouger);
  tambour.addEventListener('pointerup', lacher);
  tambour.addEventListener('pointercancel', lacher);
});
let accRoue = 0;
tambour.addEventListener('wheel', e => {
  e.preventDefault();
  if (!debutScrub()) return;
  tambour.classList.add('actif');
  const d = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 600 : 1);
  tourner(-Math.sign(d) * 6);
  let pas = 0;
  if (Math.abs(d) >= 40) { pas = Math.sign(d); accRoue = 0; }
  else { accRoue += d; while (accRoue >= 60) { accRoue -= 60; pas++; } while (accRoue <= -60) { accRoue += 60; pas--; } }
  if (pas) viser(scrub.page + pas);
  finScrub(500);
}, { passive: false });
function boutonPage(delta) {
  if (!debutScrub()) return;
  tourner(delta * 10);
  viser(scrub.page + delta);
  finScrub(450);
}
$('#mPrec').onclick = () => boutonPage(-1);
$('#mSuiv').onclick = () => boutonPage(1);

// Molette rapide : la poignée suit le doigt, tout le document sur la hauteur du rail
rail.addEventListener('pointerdown', e => {
  if (!debutScrub()) return;
  e.preventDefault();
  rail.setPointerCapture(e.pointerId);
  rail.classList.add('actif');
  const r = rail.getBoundingClientRect(), hp = poignee.offsetHeight;
  const surRail = ev => clamp((ev.clientY - r.top - hp / 2) / Math.max(1, r.height - hp), 0, 1) * (doc.n - 1);
  scrub.vise = false;
  viser(surRail(e));
  const bouger = ev => viser(surRail(ev));
  const lacher = () => {
    rail.removeEventListener('pointermove', bouger);
    rail.removeEventListener('pointerup', lacher);
    rail.removeEventListener('pointercancel', lacher);
    finScrub(350);
  };
  rail.addEventListener('pointermove', bouger);
  rail.addEventListener('pointerup', lacher);
  rail.addEventListener('pointercancel', lacher);
});
rail.addEventListener('wheel', e => {
  e.preventDefault();
  if (!debutScrub()) return;
  rail.classList.add('actif');
  const d = e.deltaY * (e.deltaMode === 1 ? 33 : 1);
  if (Math.abs(d) < 1) return;
  viser(scrub.page + Math.sign(d) * Math.max(1, Math.round(doc.n / 40)));
  finScrub(500);
}, { passive: false });

// ---------- Zoom : boutons, Ctrl + molette, pincement ----------
function zoomAutour(e, px, py) {
  if (!doc?.pret) return;
  e = clamp(e, ZMIN, ZMAX);
  if (zoom.mode === 'libre' && Math.abs(e - zoom.facteur) < 1e-4) return;
  const y = vue.scrollTop + py, x = vue.scrollLeft + px;
  const i = pageA(y);
  const fy = (y - doc.haut[i]) / hP(i), fx = (x - gauche(i)) / wP(i);
  zoom.mode = 'libre'; zoom.facteur = e;
  affichage.zoom = 'libre'; affichage.facteur = e; memoriserAffichage();
  mettreEnPage();
  ignorerBarre();
  vue.scrollTop = doc.haut[i] + fy * hP(i) - py;
  vue.scrollLeft = gauche(i) + fx * wP(i) - px;
  majZoomLabel(); majVisibles(); majIndicateur();
}
function zoomPas(k) { zoomAutour(facteurActuel() * k, vue.clientWidth / 2, REF); }
function changerMode(mode) {
  if (!doc?.pret) return;
  const a = ancre();
  zoom.mode = mode; zoom.facteur = 1;
  affichage.zoom = mode; memoriserAffichage();
  mettreEnPage(); vue.scrollLeft = 0;
  if (mode === 'page') allerPage(a.page); else allerAncre(a);
  majZoomLabel(); majVisibles(); majIndicateur();
}
$('#bPlus').onclick = () => zoomPas(1.15);
$('#bMoins').onclick = () => zoomPas(1 / 1.15);
$('#bMode').onclick = () => changerMode(zoom.mode === 'largeur' ? 'page' : 'largeur');

let pince = null;
const ecart = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
vue.addEventListener('touchstart', e => {
  arreterGlisse(); arreterAnim();
  if (doc) doc.bouge = true;
  if (e.touches.length === 2 && doc?.pret) {
    e.preventDefault();
    cacherMiniBarre();
    const [a, b] = e.touches, r = vue.getBoundingClientRect();
    const cx = (a.clientX + b.clientX) / 2 - r.left, cy = (a.clientY + b.clientY) / 2 - r.top;
    const y = vue.scrollTop + cy, x = vue.scrollLeft + cx, i = pageA(y);
    pince = { d0: ecart(a, b), cx0: cx, cy0: cy, cx, cy, f: 1, e0: facteurActuel(), i, fy: (y - doc.haut[i]) / hP(i), fx: (x - gauche(i)) / wP(i) };
    feuilles.style.transformOrigin = `${x}px ${y}px`;
  }
}, { passive: false });
vue.addEventListener('touchmove', e => {
  if (!pince || e.touches.length < 2) return;
  e.preventDefault();
  const [a, b] = e.touches, r = vue.getBoundingClientRect();
  pince.f = clamp(ecart(a, b) / pince.d0, ZMIN / pince.e0, ZMAX / pince.e0);
  pince.cx = (a.clientX + b.clientX) / 2 - r.left; pince.cy = (a.clientY + b.clientY) / 2 - r.top;
  feuilles.style.transform = `translate(${pince.cx - pince.cx0}px, ${pince.cy - pince.cy0}px) scale(${pince.f})`;
}, { passive: false });
function finPince() {
  const p = pince; pince = null;
  feuilles.style.transform = ''; feuilles.style.transformOrigin = '';
  if (!p || Math.abs(p.f - 1) < 0.01 || !doc?.pret) return;
  zoom.mode = 'libre'; zoom.facteur = clamp(p.e0 * p.f, ZMIN, ZMAX);
  affichage.zoom = 'libre'; affichage.facteur = zoom.facteur; memoriserAffichage();
  mettreEnPage();
  ignorerBarre();
  vue.scrollTop = doc.haut[p.i] + p.fy * hP(p.i) - p.cy;
  vue.scrollLeft = gauche(p.i) + p.fx * wP(p.i) - p.cx;
  majZoomLabel(); majVisibles(); majIndicateur();
}
vue.addEventListener('touchend', e => { if (pince && e.touches.length < 2) finPince(); });
vue.addEventListener('touchcancel', () => { if (pince) finPince(); });

// Une touche brève sur la page (tablette) : montre ou cache la barre du haut,
// ou ouvre un surlignage touché. Un clic de souris sur un surlignage l'ouvre aussi.
let tape = null;
vue.addEventListener('pointerdown', e => {
  tape = e.isPrimary && !e.target.closest?.('.liens') ? { x: e.clientX, y: e.clientY, t: performance.now(), type: e.pointerType } : null;
  vue.focus({ preventScroll: true });
  majFocus();
});
vue.addEventListener('pointerup', e => {
  if (!tape) return;
  const bref = performance.now() - tape.t < (tape.type === 'mouse' ? 600 : 300) && Math.hypot(e.clientX - tape.x, e.clientY - tape.y) < 10;
  const type = tape.type;
  tape = null;
  if (!bref || pince) return;
  setTimeout(() => {
    const sel = getSelection();
    if (sel && !sel.isCollapsed) return;
    const h = surlignageSous(e.clientX, e.clientY);
    if (h) { montrerBarreSurlignage(h, e.clientX, e.clientY); return; }
    if (!mini.hidden) { cacherMiniBarre(); return; }
    if (type !== 'mouse') montrerBarre(lecteur.classList.contains('barre-cachee'));
  }, 30);
});
vue.addEventListener('pointercancel', () => { tape = null; });

// ---------- Barre : boutons ----------
$('#bBiblio').onclick = () => reculer();
$('#bPage').onclick = () => {
  $('#allerNum').value = pageCourante() + 1;
  $('#allerNum').max = doc.n;
  rendreSommaire();
  ouvrirPanneau('pAller');
  setTimeout(() => $('#allerNum').select(), 30);
};
const allerValider = ev => {
  ev?.preventDefault();
  const v = parseInt($('#allerNum').value, 10);
  fermerPanneau();
  if (Number.isFinite(v) && doc?.pret) sauterAvecRetour(clamp(v - 1, 0, doc.n - 1));
};
function rendreSommaire() {
  const ul = $('#sommaire');
  ul.replaceChildren();
  const l = doc?.chapitres || [], ici = pageCourante();
  ul.hidden = !l.length;
  let actuel = null;
  for (const c of l) {
    const li = el('li');
    const b = el('button');
    if (c.niveau) b.style.paddingLeft = '26px';
    if (c.page <= ici) actuel = b;
    b.append(el('span', null, c.titre), el('small', null, 'p. ' + (c.page + 1)));
    b.onclick = () => { fermerPanneau(); sauterAvecRetour(c.page, c.dans); };
    li.append(b);
    ul.append(li);
  }
  if (actuel) { actuel.setAttribute('aria-current', 'true'); requestAnimationFrame(() => actuel.scrollIntoView({ block: 'center' })); }
}
$('#fAller').onsubmit = allerValider; $('#allerOk').onclick = allerValider; $('#allerNon').onclick = () => fermerPanneau();
function majMolettes() {
  corps.classList.toggle('sans-molettes', !affichage.molettes);
  $('#bMolettes').setAttribute('aria-pressed', String(!!affichage.molettes));
  $('#rMolettes').checked = !!affichage.molettes;
}
$('#bMolettes').onclick = () => { affichage.molettes = !affichage.molettes; memoriserAffichage(); majMolettes(); };
if (!document.fullscreenEnabled) $('#bPlein').hidden = true;
$('#bPlein').onclick = async () => {
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); }
  catch { toast('Le plein écran est refusé par le navigateur.'); }
};
$('#bReglages').onclick = () => ouvrirPanneau('pReglages');
$('#bReglages1').onclick = () => ouvrirPanneau('pReglages');
$('#bChercher').onclick = () => (ecran.volet === 'recherche' ? fermerVolets() : ouvrirRecherche());
$('#bSurl').onclick = () => (ecran.volet === 'surl' ? fermerVolets() : ouvrirListeSurl());
$('#sFermer').onclick = () => fermerVolets();
$('#rFermer').onclick = () => fermerVolets();
// après un clic dans la barre ou les molettes, le clavier revient à la page (Espace ne relance pas le bouton)
for (const zone of [$('#barre'), $('#molettes')]) zone.addEventListener('click', () => setTimeout(() => { if ($('#voile').hidden && document.activeElement?.tagName !== 'INPUT') vue.focus({ preventScroll: true }); }, 0));

function majFocus() {
  $('#aideFocus').hidden = TACTILE || !lecteurOuvert() || document.hasFocus();
}

// ---------- Les volets (recherche, surlignages) ----------
function ouvrirVolet(nom) {
  if (ecran.volet === nom) return;
  if (ecran.volet) remplacer({ volet: nom }); else avancer({ volet: nom });
  if (nom !== 'recherche') cacherRecherche();
  $('#vSurl').hidden = nom !== 'surl';
  montrerBarre(true);
}
function fermerVolets() {
  if (!ecran.volet) return;
  cacherRecherche();
  $('#vSurl').hidden = true;
  vue.focus({ preventScroll: true });
  reculer();
}

// =====================================================================
//  Recherche dans le PDF
// =====================================================================
const rech = { q: '', qn: '', pages: new Map(), res: [], actif: -1, gen: 0, fini: false, lues: 0, vide: true, centrer: false, debut: 0, depart: null };
// Le texte « à chercher » : minuscules, sans accents, œ = oe, ligatures séparées, espaces
// regroupés, mots coupés en fin de ligne recollés. « oedeme » trouve donc « œdème ».
const PARTICULIERS = { 'œ': 'oe', 'Œ': 'oe', 'æ': 'ae', 'Æ': 'ae', '’': "'", '‘': "'", 'ʼ': "'", '‐': '-', '‑': '-', '–': '-', '—': '-', '\u00ad': '' };
const memoNorm = new Map();
function normaliserCar(c) {
  let r = memoNorm.get(c);
  if (r === undefined) memoNorm.set(c, r = PARTICULIERS[c] ?? c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
  return r;
}
const estLettre = c => c !== undefined && /\p{L}/u.test(c);
// carte (facultative) : pour chaque caractère du résultat, sa place dans le texte d'origine
function aplatir(brut, carte) {
  let norm = '', espace = true;
  for (let k = 0; k < brut.length;) {
    const code = brut.codePointAt(k), pas = code > 0xffff ? 2 : 1;
    const c = pas === 1 ? brut[k] : String.fromCodePoint(code);
    const r = code < 128 ? (code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : c) : normaliserCar(c);
    if (r === '-' && estLettre(brut[k - 1])) { // trait d'union entre deux lettres, ou mot coupé en fin de ligne : ignoré
      const m = /^\s*\n\s*/.exec(brut.slice(k + pas, k + pas + 6)), apres = k + pas + (m ? m[0].length : 0);
      if (estLettre(brut[apres])) { k = apres; continue; }
    }
    for (const x of r) {
      if (/\s/.test(x)) { if (!espace) { norm += ' '; carte?.push(k); } espace = true; }
      else { norm += x; carte?.push(k); espace = false; }
    }
    k += pas;
  }
  carte?.push(brut.length);
  return norm;
}
const normaliserRecherche = q => aplatir(q).trim();
function memoriserTexte(d, i, contenu) {
  if (d.textes[i]) return d.textes[i];
  let brut = '';
  const debuts = [];
  for (const it of contenu.items) {
    if (it.str === undefined) continue;
    debuts.push(brut.length);
    brut += it.str;
    if (it.hasEOL) brut += '\n';
  }
  return d.textes[i] = { brut, debuts: Uint32Array.from(debuts), norm: aplatir(brut), carte: null };
}
async function textePage(d, i) {
  if (d.textes[i]) return d.textes[i];
  const page = await d.pdf.getPage(i + 1);
  return memoriserTexte(d, i, await page.getTextContent());
}
// Un résultat { i, a, b } (places dans norm) -> [début, fin] dans le texte d'origine
function placesDe(r) {
  const t = doc.textes[r.i];
  if (!t.carte) { const c = []; aplatir(t.brut, c); t.carte = Uint32Array.from(c); }
  return [t.carte[r.a], t.carte[r.b - 1] + (t.brut.codePointAt(t.carte[r.b - 1]) > 0xffff ? 2 : 1)];
}

function ouvrirRecherche(texte) {
  if (!doc?.pret) return;
  ouvrirVolet('recherche');
  $('#vRecherche').hidden = false;
  const champ = $('#qRecherche');
  if (texte != null) champ.value = texte;
  champ.focus(); champ.select();
  if (texte != null) lancerRecherche(texte);
}
// Ferme la recherche et retire ses repères de la page
function cacherRecherche() {
  $('#vRecherche').hidden = true;
  if (!rech.qn && !rech.res.length) return;
  const dep = rech.depart;
  rech.depart = null;
  if (dep && doc?.pret && !doc.ancreCachee && Math.abs(dep.page - pageCourante()) >= 2) proposerRetour(dep); // pour revenir d'où tu étais parti
  rech.gen++;
  Object.assign(rech, { q: '', qn: '', pages: new Map(), res: [], actif: -1, fini: false });
  for (const i of fen.keys()) dessinerReperes(i);
  $('#rListe').replaceChildren(); $('#rCompte').textContent = '';
}
$('#fRecherche').onsubmit = ev => {
  ev.preventDefault();
  const q = $('#qRecherche').value;
  if (normaliserRecherche(q) === rech.qn && rech.res.length) allerResultat(rech.actif + 1);
  else lancerRecherche(q);
};
$('#qRecherche').addEventListener('keydown', e => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); allerResultat(rech.actif - 1); } });
$('#rPrec').onclick = () => allerResultat(rech.actif - 1);
$('#rSuiv').onclick = () => allerResultat(rech.actif + 1);
async function lancerRecherche(q) {
  const d = doc;
  if (!d?.pret) return;
  const gen = ++rech.gen;
  Object.assign(rech, { q, qn: normaliserRecherche(q), pages: new Map(), res: [], actif: -1, fini: false, lues: 0, vide: true, debut: 0, depart: rech.depart || ancre() });
  for (const i of fen.keys()) dessinerReperes(i);
  afficherResultats();
  if (rech.qn.length < 2) { $('#rCompte').textContent = rech.qn ? 'Tape au moins 2 lettres.' : ''; return; }
  // On commence par la page où tu es : le résultat le plus proche arrive tout de suite.
  const depart = pageCourante(), LOT = 12;
  let vu = 0;
  const montrer = () => {
    const tenu = rech.res[rech.actif];
    rech.res = [...rech.pages.keys()].sort((a, b) => a - b).flatMap(i => rech.pages.get(i));
    if (tenu) rech.actif = rech.res.indexOf(tenu);
    if (rech.actif < 0 && rech.res.length) { const k = rech.res.findIndex(r => r.i >= depart); allerResultat(k < 0 ? 0 : k); }
    else afficherResultats();
  };
  for (let k = 0; k < d.n; k += LOT) {
    const lot = Array.from({ length: Math.min(LOT, d.n - k) }, (_, j) => (depart + k + j) % d.n);
    const textes = await Promise.all(lot.map(i => d.textes[i] || textePage(d, i).catch(() => null)));
    if (gen !== rech.gen || doc !== d) return;
    lot.forEach((i, j) => {
      const t = textes[j];
      if (!t) return;
      if (t.norm.length > 3) rech.vide = false;
      const l = [];
      for (let p = t.norm.indexOf(rech.qn); p !== -1; p = t.norm.indexOf(rech.qn, p + rech.qn.length)) l.push({ i, a: p, b: p + rech.qn.length });
      if (l.length) { rech.pages.set(i, l); if (fen.has(i)) dessinerReperes(i); }
    });
    rech.lues = Math.min(d.n, k + LOT);
    const t = performance.now();
    if (t - vu > 250 || (rech.actif < 0 && rech.pages.size)) { vu = t; montrer(); await attendre(0); if (gen !== rech.gen || doc !== d) return; }
  }
  rech.fini = true;
  montrer();
}
const MONTRES = 300;
function extrait(r) {
  const t = doc.textes[r.i], [a0, b0] = placesDe(r);
  const a = Math.max(0, a0 - 40), b = Math.min(t.brut.length, b0 + 50), net = s => s.replace(/\s+/g, ' ');
  return [(a > 0 ? '…' : '') + net(t.brut.slice(a, a0)), net(t.brut.slice(a0, b0)), net(t.brut.slice(b0, b)) + (b < t.brut.length ? '…' : '')];
}
function compterResultats() {
  const n = rech.res.length, s = n > 1 ? 's' : '';
  $('#rCompte').textContent = !rech.qn ? ''
    : !rech.fini ? `${rech.actif < 0 ? '' : fr(rech.actif + 1) + ' sur '}${fr(n)} résultat${s} pour l'instant · ${fr(rech.lues)} / ${fr(doc?.n || 0)} pages lues`
    : rech.vide ? 'Ce PDF ne contient pas de texte (c’est un scan) : on ne peut pas y chercher.'
    : n ? `${fr(rech.actif + 1)} sur ${fr(n)} résultat${s}` : 'Aucun résultat.';
}
function afficherResultats() {
  compterResultats();
  const n = rech.res.length, ul = $('#rListe'), tout = [];
  rech.debut = rech.actif > MONTRES - 60 ? Math.min(rech.actif - 60, Math.max(0, n - MONTRES)) : 0;
  if (rech.debut) tout.push(el('li', 'videV', `${fr(rech.debut)} résultats avant ceux-ci.`));
  rech.res.slice(rech.debut, rech.debut + MONTRES).forEach((r, j) => {
    const k = rech.debut + j, li = el('li'), b = el('button'), e = el('span', 'e'), ex = extrait(r);
    if (k === rech.actif) b.setAttribute('aria-current', 'true');
    b.append(el('span', 'p', 'p. ' + (r.i + 1)));
    e.append(ex[0], el('mark', null, ex[1]), ex[2]);
    b.append(e);
    b.onclick = () => allerResultat(rech.res.indexOf(r));
    li.append(b);
    tout.push(li);
  });
  if (rech.debut + MONTRES < n) tout.push(el('li', 'videV', `… et ${fr(n - rech.debut - MONTRES)} autres : précise ta recherche.`));
  ul.replaceChildren(...tout);
  ul.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
}
function allerResultat(k) {
  const n = rech.res.length;
  if (!n || !doc?.pret) return;
  const avant = rech.res[rech.actif];
  rech.actif = ((k % n) + n) % n;
  const r = rech.res[rech.actif];
  rech.centrer = true;
  if (r.i < doc.a || r.i > doc.b) sauterPage(r.i);
  if (avant && avant.i !== r.i) dessinerReperes(avant.i);
  dessinerReperes(r.i);
  // la liste : on déplace juste la marque, sauf si le résultat n'y est pas encore
  const boutons = $('#rListe').querySelectorAll('button'), j = rech.actif - rech.debut;
  if (boutons[j] && avant && j < MONTRES) {
    $('#rListe').querySelector('[aria-current=true]')?.removeAttribute('aria-current');
    boutons[j].setAttribute('aria-current', 'true');
    boutons[j].scrollIntoView({ block: 'nearest' });
    compterResultats();
  } else afficherResultats();
}
function rectsPlage(i, a, b) {
  const s = fen.get(i), t = doc?.textes[i];
  if (!s?.texte || !t) return [];
  const divs = s.texte.tl.textDivs;
  const item = off => { let lo = 0, hi = t.debuts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (t.debuts[m] <= off) lo = m; else hi = m - 1; } return lo; };
  const boite = s.el.getBoundingClientRect();
  const rects = [];
  const k1 = item(a), k2 = item(Math.max(a, b - 1));
  for (let k = k1; k <= k2; k++) {
    const noeud = divs[k]?.firstChild;
    if (!noeud) continue;
    const debut = k === k1 ? a - t.debuts[k] : 0;
    const fin = k === k2 ? b - t.debuts[k] : noeud.length;
    const r = document.createRange();
    r.setStart(noeud, clamp(debut, 0, noeud.length));
    r.setEnd(noeud, clamp(fin, 0, noeud.length));
    for (const x of r.getClientRects()) {
      if (x.width < 0.5 || x.height < 0.5) continue;
      rects.push([(x.left - boite.left) / boite.width, (x.top - boite.top) / boite.height, x.width / boite.width, x.height / boite.height]);
    }
  }
  return rects;
}
function dessinerReperes(i) {
  const s = fen.get(i);
  if (!s) return;
  s.rep.replaceChildren();
  const l = rech.pages.get(i), actif = rech.res[rech.actif];
  if (!l || !s.texte) return;
  for (const r of l) {
    for (const [x, y, w, h] of rectsPlage(i, ...placesDe(r))) {
      const b = el('i', r === actif ? 'actif' : null);
      b.style.cssText = `left:${(x * 100).toFixed(3)}%;top:${(y * 100).toFixed(3)}%;width:${(w * 100).toFixed(3)}%;height:${(h * 100).toFixed(3)}%`;
      s.rep.append(b);
      if (r === actif && rech.centrer) {
        rech.centrer = false;
        const ici = doc.haut[i] + y * hP(i), cible = ici - doc.hVue * 0.3;
        if (ici < vue.scrollTop + 60 || ici > vue.scrollTop + doc.hVue - 60) { ignorerBarre(); vue.scrollTop = cible; }
        const gx = gauche(i) + x * wP(i); // page plus large que l'écran : on amène aussi le mot en largeur
        if (gx < vue.scrollLeft || gx + w * wP(i) > vue.scrollLeft + vue.clientWidth) vue.scrollLeft = gx - vue.clientWidth * 0.4;
      }
    }
  }
}

// =====================================================================
//  Surlignage
// =====================================================================
// Chaque surlignage est rangé sous son propre identifiant, avec sa date : deux appareils
// peuvent surligner le même cours, même sans réseau, sans jamais s'effacer l'un l'autre.
//   { h: { id: { i: page, r: [x, y, l, h, x, y, l, h…], c: couleur, t: texte, d: créé, m: modifié, x: 1 si retiré } } }
// (r : 4 nombres par rectangle, à la suite.) Dans le compte, chaque surlignage est un seul texte :
// Firestore limite le nombre de valeurs par fiche, il y a ainsi de la place pour des milliers.
const COULEURS = { jaune: '#ffe600', vert: '#62e07a', rose: '#ff8fc7', bleu: '#7cc4ff' };
function lireSurl(cle) {
  const v = local.lire('surl:' + cle, null);
  if (v?.h) return { h: v.h, e: v.e || {} };
  const h = {}; // ancien format
  for (const s of v?.liste || []) h[s.id] = { i: s.i, r: s.r.flat(), c: s.c, t: s.t || '', d: s.d || 1, m: s.d || 1, x: 0 };
  return { h, e: Object.fromEntries(Object.keys(h).map(id => [id, 1])) }; // e : pas encore envoyés
}
function ecrireSurl(cle, s) { local.ecrire('surl:' + cle, s); }
const listeSurl = s => Object.entries(s.h).filter(([, h]) => !h.x && h.r?.length).map(([id, h]) => ({ id, ...h })).sort((a, b) => a.i - b.i || a.r[1] - b.r[1]);
function envoyerSurl(cle, s, ids) { envoyer({ h: Object.fromEntries(ids.map(id => [id, JSON.stringify(s.h[id])])), maj: Date.now() }, 'surlignages', cle); }
function dessinerSurlignages(i) {
  const s = fen.get(i);
  if (!s || !doc) return;
  s.surl.replaceChildren();
  s.surl.classList.remove('plein');
  for (const h of doc.liste) {
    if (h.i !== i) continue;
    for (let k = 0; k < h.r.length; k += 4) {
      const b = el('i', 'c-' + (COULEURS[h.c] ? h.c : 'jaune'));
      b.style.cssText = `left:${(h.r[k] * 100).toFixed(3)}%;top:${(h.r[k + 1] * 100).toFixed(3)}%;width:${(h.r[k + 2] * 100).toFixed(3)}%;height:${(h.r[k + 3] * 100).toFixed(3)}%`;
      s.surl.append(b);
    }
    s.surl.classList.add('plein');
  }
}
// Ajoute, change ou retire des surlignages : ici tout de suite, puis dans le compte
function changerSurl(d, changements) {
  const pages = new Set(), ids = Object.keys(changements);
  for (const id of ids) {
    d.surl.h[id] = { x: 0, ...d.surl.h[id], ...changements[id], m: Date.now() };
    pages.add(d.surl.h[id].i);
    if (!compte.connecte()) d.surl.e[id] = 1;
  }
  d.liste = listeSurl(d.surl);
  ecrireSurl(d.cle, d.surl);
  if (compte.connecte()) envoyerSurl(d.cle, d.surl, ids);
  for (const i of pages) dessinerSurlignages(i);
  if (!$('#vSurl').hidden) rendreListeSurl();
}
// Ce que disent les autres appareils
function recevoirSurl(d, r, infos) {
  if (doc !== d) return;
  const la = {};
  for (const [id, v] of Object.entries(r?.h || {})) { try { la[id] = typeof v === 'string' ? JSON.parse(v) : v; } catch { /* illisible : ignoré */ } }
  let change = false;
  for (const [id, h] of Object.entries(la)) if ((h.m || 0) > (d.surl.h[id]?.m || 0)) { d.surl.h[id] = h; change = true; }
  if (change) {
    d.liste = listeSurl(d.surl);
    for (const i of fen.keys()) dessinerSurlignages(i);
    if (!$('#vSurl').hidden) rendreListeSurl();
  }
  if (!infos.cache && !infos.attente) {
    // ceux d'ici que le compte n'a pas encore
    const manquants = Object.keys(d.surl.h).filter(id => (d.surl.h[id].m || 0) > (la[id]?.m || 0) && !(d.surl.h[id].x && !la[id]) && dejaTente.get(id) !== d.surl.h[id].m);
    if (manquants.length) { for (const id of manquants) dejaTente.set(id, d.surl.h[id].m); envoyerSurl(d.cle, d.surl, manquants); }
    if (Object.keys(d.surl.e).length) { d.surl.e = {}; change = true; }
  }
  if (change) ecrireSurl(d.cle, d.surl);
}
// Les rectangles du texte sélectionné, page par page, en fractions de la page
function rectsSelection() {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const plage = sel.getRangeAt(0);
  if (!feuilles.contains(plage.commonAncestorContainer)) return null;
  const parPage = new Map();
  const racine = plage.commonAncestorContainer.nodeType === 1 ? plage.commonAncestorContainer : plage.commonAncestorContainer.parentNode;
  const marcheur = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT);
  const noeuds = [];
  if (plage.commonAncestorContainer.nodeType === 3) noeuds.push(plage.commonAncestorContainer);
  else while (marcheur.nextNode()) if (plage.intersectsNode(marcheur.currentNode)) noeuds.push(marcheur.currentNode);
  for (const n of noeuds) {
    const couche = n.parentElement?.closest('.textLayer');
    const feuille = couche?.parentElement;
    if (!couche || !feuille) continue;
    const i = +feuille.dataset.n - 1;
    const r = document.createRange();
    r.selectNodeContents(n);
    if (n === plage.startContainer) r.setStart(n, plage.startOffset);
    if (n === plage.endContainer) r.setEnd(n, plage.endOffset);
    const boite = feuille.getBoundingClientRect();
    for (const x of r.getClientRects()) {
      if (x.width < 1 || x.height < 1) continue;
      if (!parPage.has(i)) parPage.set(i, []);
      parPage.get(i).push([(x.left - boite.left) / boite.width, (x.top - boite.top) / boite.height, x.width / boite.width, x.height / boite.height]);
    }
  }
  for (const [i, l] of parPage) parPage.set(i, fusionnerRects(l));
  return parPage.size ? parPage : null;
}
// Regroupe les morceaux d'une même ligne, pour un surlignage net
function fusionnerRects(l) {
  l.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const out = [];
  for (const r of l) {
    const p = out.at(-1);
    if (p) {
      const recouvre = Math.min(p[1] + p[3], r[1] + r[3]) - Math.max(p[1], r[1]);
      if (recouvre > 0.5 * Math.min(p[3], r[3]) && r[0] <= p[0] + p[2] + 0.006) {
        const x = Math.min(p[0], r[0]), y = Math.min(p[1], r[1]);
        p[2] = Math.max(p[0] + p[2], r[0] + r[2]) - x; p[3] = Math.max(p[1] + p[3], r[1] + r[3]) - y;
        p[0] = x; p[1] = y;
        continue;
      }
    }
    out.push([...r]);
  }
  return out.flatMap(r => r.map(v => +v.toFixed(4)));
}
const texteSelection = () => (getSelection()?.toString() || '').replace(/\s+/g, ' ').trim();
function surligner(couleur) {
  const d = doc;
  let snap = instantane;
  if (!snap) { const p = rectsSelection(); snap = p && { parPage: p, texte: texteSelection() }; }
  getSelection().removeAllRanges();
  cacherMiniBarre();
  if (!d || !snap) return;
  const t = Date.now(), nouveaux = {};
  let premier = true;
  for (const [i, r] of [...snap.parPage].sort((a, b) => a[0] - b[0])) {
    nouveaux[t.toString(36) + Math.random().toString(36).slice(2, 8)] = { i, r, c: couleur, t: premier ? snap.texte.slice(0, 300) : '', d: t };
    premier = false;
  }
  changerSurl(d, nouveaux);
}
function surlignageSous(x, y) {
  if (!doc) return null;
  for (const [i, s] of fen) {
    const b = s.el.getBoundingClientRect();
    if (x < b.left || x > b.right || y < b.top || y > b.bottom) continue;
    const fx = (x - b.left) / b.width, fy = (y - b.top) / b.height;
    for (let k = doc.liste.length - 1; k >= 0; k--) {
      const h = doc.liste[k];
      if (h.i !== i) continue;
      for (let j = 0; j < h.r.length; j += 4) if (fx >= h.r[j] && fx <= h.r[j] + h.r[j + 2] && fy >= h.r[j + 1] - 0.002 && fy <= h.r[j + 1] + h.r[j + 3] + 0.002) return h;
    }
  }
  return null;
}
// ---------- La petite barre au-dessus du texte sélectionné ou d'un surlignage ----------
const mini = $('#miniBarre');
let instantane = null; // { parPage, texte } : la sélection au moment où la barre s'affiche
mini.addEventListener('pointerdown', ev => { ev.preventDefault(); mini.dataset.presse = '1'; }); // garde la sélection
function pastilles(choisir, actuelle) {
  return Object.entries(COULEURS).map(([nom, c]) => {
    const b = el('button', 'pastille');
    b.title = 'Surligner en ' + nom;
    b.setAttribute('aria-label', 'Surligner en ' + nom);
    const i = el('i'); i.style.background = c;
    if (nom === actuelle) i.style.boxShadow = 'inset 0 0 0 2px #0006, 0 0 0 2px #fff';
    b.append(i);
    b.onclick = () => { delete mini.dataset.presse; choisir(nom); };
    return b;
  });
}
function placerMiniBarre(rect) {
  mini.hidden = false;
  const bw = mini.offsetWidth, bh = mini.offsetHeight;
  let x = rect.left + rect.width / 2 - bw / 2;
  x = clamp(x, 8, innerWidth - bw - 8);
  let y = TACTILE ? rect.bottom + 14 : rect.top - bh - 10;
  if (y < 58) y = rect.bottom + 14;
  if (y + bh > innerHeight - 8) y = Math.max(58, rect.top - bh - 10);
  mini.style.left = x + 'px';
  mini.style.top = y + 'px';
}
function montrerBarreSelection() {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount || !lecteurOuvert()) { cacherMiniBarre(); return; }
  const plage = sel.getRangeAt(0);
  if (!feuilles.contains(plage.commonAncestorContainer)) { cacherMiniBarre(); return; }
  const parPage = rectsSelection();
  if (!parPage) { cacherMiniBarre(); return; }
  instantane = { parPage, texte: texteSelection() };
  mini.dataset.mode = 'selection';
  const rects = [...plage.getClientRects()].filter(r => r.width > 1 && r.height > 1 && r.width < innerWidth * 0.95);
  if (!rects.length) return;
  const premier = rects[0], dernier = rects.at(-1);
  const boite = TACTILE ? dernier : premier;
  mini.replaceChildren(...pastilles(surligner));
  mini.append(el('span', 'sep'));
  const bouton = (nom, titre, faire) => { const b = el('button', null, nom); b.title = titre; b.onclick = faire; mini.append(b); };
  bouton('Google', 'Chercher ce texte sur Google (touche G)', () => chercherGoogle(instantane?.texte || texteSelection()));
  bouton('Copier', 'Copier le texte', async () => {
    const t = instantane?.texte || texteSelection();
    try { await navigator.clipboard.writeText(t); toast('Texte copié.'); } catch { document.execCommand?.('copy'); }
    cacherMiniBarre();
  });
  bouton('Dans le PDF', 'Chercher ce texte dans tout le PDF', () => {
    const t = (instantane?.texte || texteSelection()).slice(0, 80);
    getSelection().removeAllRanges();
    cacherMiniBarre();
    ouvrirRecherche(t);
  });
  placerMiniBarre(boite);
}
// Ouvre la recherche Google dans un nouvel onglet : la liseuse reste à ta page
function chercherGoogle(texte) {
  const t = texte.slice(0, 250).trim();
  if (t) window.open('https://www.google.com/search?q=' + encodeURIComponent(t), '_blank', 'noopener');
  cacherMiniBarre();
}
function montrerBarreSurlignage(h, x, y) {
  const d = doc;
  instantane = null;
  mini.dataset.mode = 'surlignage';
  mini.replaceChildren(...pastilles(nom => { changerSurl(d, { [h.id]: { c: nom } }); cacherMiniBarre(); }, h.c));
  mini.append(el('span', 'sep'));
  if (h.t) { const b = el('button', null, 'Google'); b.title = 'Chercher ce texte sur Google'; b.onclick = () => chercherGoogle(h.t); mini.append(b); }
  const retirer = el('button', null, 'Retirer');
  retirer.onclick = () => {
    changerSurl(d, { [h.id]: { x: 1, r: [], t: '' } });
    cacherMiniBarre();
    toast('Surlignage retiré.', { action: 'Annuler', faire: () => { if (doc === d) changerSurl(d, { [h.id]: { x: 0, r: h.r, t: h.t, c: h.c, i: h.i, d: h.d } }); } });
  };
  mini.append(retirer);
  placerMiniBarre({ left: x - 1, top: y - 12, width: 2, height: 24, right: x + 1, bottom: y + 12 });
}
function cacherMiniBarre() { mini.hidden = true; instantane = null; delete mini.dataset.presse; delete mini.dataset.mode; }
let minuteurSelection = 0;
document.addEventListener('selectionchange', () => {
  clearTimeout(minuteurSelection);
  if (corps.dataset.vue !== 'lecteur') return;
  const sel = getSelection();
  if (!sel || sel.isCollapsed) {
    // la sélection disparaît : la barre part aussi, sauf si tu es en train de la toucher
    if (mini.dataset.mode === 'selection') minuteurSelection = setTimeout(() => { if (!mini.dataset.presse) cacherMiniBarre(); }, 250);
    return;
  }
  minuteurSelection = setTimeout(montrerBarreSelection, TACTILE ? 350 : 120);
});
// ---------- La liste des surlignages ----------
function ouvrirListeSurl() {
  if (!doc?.pret) return;
  ouvrirVolet('surl');
  rendreListeSurl();
}
function rendreListeSurl() {
  const ul = $('#sListe'), l = doc?.liste || [];
  $('#sVide').hidden = l.length > 0;
  ul.replaceChildren(...l.map(h => {
    const li = el('li'), b = el('button'), e = el('span', 'e'), pt = el('span', 'pt');
    pt.style.background = COULEURS[h.c] || COULEURS.jaune;
    b.append(el('span', 'p', 'p. ' + (h.i + 1)));
    e.append(pt, h.t || '(suite)');
    b.append(e);
    b.onclick = () => {
      const dep = ancre();
      sauterPage(h.i);
      ignorerBarre();
      vue.scrollTop = doc.haut[h.i] + h.r[1] * hP(h.i) - doc.hVue * 0.3;
      if (Math.abs(dep.page - h.i) >= 2) proposerRetour(dep);
    };
    li.append(b);
    return li;
  }));
}

// =====================================================================
//  Panneaux, réglages, écrans
// =====================================================================
let focusAvant = null;
function ouvrirPanneau(id) {
  if ($('#voile').hidden) { focusAvant = document.activeElement; avancer({ panneau: id }); }
  for (const p of document.querySelectorAll('.panneau')) p.hidden = p.id !== id;
  $('#voile').hidden = false;
  if (id === 'pReglages') { majPanneauReglages(); majCompte(); }
  setTimeout(() => $('#' + id).querySelector('input,button')?.focus(), 20);
}
function cacherPanneau() {
  $('#voile').hidden = true;
  if (corps.dataset.vue === 'lecteur') vue.focus({ preventScroll: true }); else focusAvant?.focus?.();
}
function fermerPanneau() {
  if ($('#voile').hidden) return Promise.resolve();
  cacherPanneau();
  return reculer();
}
$('#voile').addEventListener('pointerdown', e => { if (e.target === $('#voile')) fermerPanneau(); });
$('#fermerReglages').onclick = () => fermerPanneau();
function majPanneauReglages() {
  $('#rVitesse').value = reglages.vitesse;
  $('#oVitesse').textContent = '× ' + fr(reglages.vitesse, 2);
  $('#rDouble').checked = reglages.doubleAppui;
  $('#rVersion').textContent = 'Version ' + VERSION;
  majMolettes();
}
$('#rVitesse').oninput = e => { const v = +e.target.value; $('#oVitesse').textContent = '× ' + fr(v, 2); changerReglage('vitesse', v); };
$('#rDouble').onchange = e => changerReglage('doubleAppui', e.target.checked);
$('#rMolettes').onchange = e => { affichage.molettes = e.target.checked; memoriserAffichage(); majMolettes(); };

// Le lecteur caché (Drive ouvert par-dessus) n'a plus de taille : on garde la page lue
// pour la remettre exactement au retour.
function cacherLecteur() {
  if (!doc?.pret || corps.dataset.vue !== 'lecteur' || doc.ancreCachee) return;
  sauver(true);
  arreterGlisse(); arreterAnim(); arreterScrub(); cacherMiniBarre();
  doc.ancreCachee = ancre();
  libererEcran();
}
function montrerLecteur() {
  corps.dataset.vue = 'lecteur';
  montrerBarre(true);
  const d = doc;
  if (!d?.pret) return;
  document.title = d.nom.replace(/\.pdf$/i, '') + ' · Liseuse';
  if (!d.ancreCachee) return;
  const a = d.ancreCachee;
  d.ancreCachee = null;
  garderEcranAllume();
  mesurerRail(); mettreEnPage(); allerAncre(a); majVisibles(); majIndicateur();
  if (d.ailleurs && !d.seul) proposerAilleurs(d);
}
function quitterLecteur() {
  annulerOuverture();
  fermerDoc();
  $('#chargement').hidden = true;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

// =====================================================================
//  Appli installable, mises à jour
// =====================================================================
const DEMARRAGE = Date.now();
const libre = () => corps.dataset.vue === 'biblio' && !ouverture && $('#voile').hidden && !document.querySelector('.confirmer');
async function installerSW() {
  const sw = navigator.serviceWorker;
  if (!sw || !(location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) return;
  let recharger = false;
  sw.addEventListener('controllerchange', () => { if (recharger) { recharger = false; location.reload(); } });
  sw.addEventListener('message', e => { // config.js a changé sur le site
    if (e.data !== 'config') return;
    if (libre() && Date.now() - DEMARRAGE < 20000) location.reload();
    else toast('Ta configuration a changé.', { action: 'Recharger', faire: () => location.reload(), duree: 60000 });
  });
  // Une nouvelle version est prête : au démarrage on la prend tout de suite, sinon on demande
  const proposer = w => {
    const prendre = () => { recharger = true; w.postMessage('activer'); };
    if (libre() && Date.now() - DEMARRAGE < 20000) prendre();
    else toast('Une nouvelle version de la liseuse est prête.', { action: 'Mettre à jour', faire: prendre, duree: 60000 });
  };
  const suivre = w => w?.addEventListener('statechange', () => { if (w.state === 'installed' && sw.controller) proposer(w); });
  try {
    const reg = await sw.register('./sw.js');
    if (reg.waiting && sw.controller) proposer(reg.waiting);
    suivre(reg.installing);
    reg.addEventListener('updatefound', () => suivre(reg.installing));
    let derniere = Date.now(); // appli laissée ouverte : regarde au plus une fois par heure
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - derniere > 36e5) { derniere = Date.now(); reg.update().catch(() => {}); } });
  } catch { /* le site marche sans */ }
}
let invite = null;
function majInstall() { for (const b of [$('#bInstaller'), $('#bInstaller2')]) b.hidden = !invite; }
addEventListener('beforeinstallprompt', e => { e.preventDefault(); invite = e; majInstall(); });
addEventListener('appinstalled', () => { invite = null; majInstall(); toast('La liseuse est installée : tu la trouveras avec tes applis.'); });
for (const b of [$('#bInstaller'), $('#bInstaller2')]) b.onclick = async () => {
  if (!invite) return;
  invite.prompt();
  try { await invite.userChoice; } catch { /* rien */ }
  invite = null; majInstall();
};
$('#aideInstall').textContent = matchMedia('(display-mode: standalone)').matches ? '' :
  "Pour l'installer comme une appli : sur l'ordinateur, bouton d'installation dans la barre d'adresse de Chrome ; sur la tablette, menu ⋮ puis « Ajouter à l'écran d'accueil ».";

// =====================================================================
//  Démarrage
// =====================================================================
majMolettes();
majPanneauReglages();
majCompte();
installerSW();
{
  // Page rechargée (ou onglet fermé par la tablette puis rouvert) : on revient au même endroit
  const avant = history.state;
  if (avant?.vue === 'lecteur' && avant.cle) {
    ecran = { ...RACINE, ...avant, volet: '', panneau: '' };
    history.replaceState(ecran, '');
    construireBiblio().then(() => rouvrir(avant.cle));
  } else if (avant?.vue === 'drive' && avant.drive && compte.driveConfigure) {
    ecran = { ...RACINE, ...avant, volet: '', panneau: '' };
    history.replaceState(ecran, '');
    montrerDrive();
  } else {
    ecran = { ...RACINE, n: avant?.n || 0 };
    history.replaceState(ecran, '');
    construireBiblio(true);
  }
}
demarrerCompte();
if (compte.configPerdue) toast('Le fichier config.js de ton site est vide : celui du zip a dû remplacer le tien. Cet appareil a gardé tes clés, remets-les sur GitHub pour les autres.', {
  action: 'Copier mes clés', duree: 90000,
  async faire() {
    try { await navigator.clipboard.writeText(compte.texteConfig()); toast('Copié. Sur GitHub, ouvre config.js, clique sur le crayon, remplace tout par ce texte, puis « Commit changes ».', { duree: 20000 }); }
    catch { toast("La copie a été refusée par le navigateur : le guide explique où retrouver tes clés (étape 4)."); }
  }
});

// Pour les tests automatiques
window.__liseuse = {
  etat: () => doc?.pret ? { cle: doc.cle, n: doc.n, page: pageCourante(), ancre: ancre(), echelle: ech(pageCourante()), facteur: zoom.facteur, mode: zoom.mode, scrollTop: vue.scrollTop, rendus: [...fen].filter(([, s]) => s.canvas).map(([i, s]) => [i, s.qualite, s.canvas.width]), textes: [...fen].filter(([, s]) => s.texte).map(([i]) => i), details: [...fen].filter(([, s]) => s.detail).map(([i, s]) => [i, s.detail.canvas.width, +(s.detail.x1 - s.detail.x0).toFixed(1)]), scrub: scrub.actif, barreCachee: lecteur.classList.contains('barre-cachee'), surl: doc.liste.length, chapitres: doc.chapitres.length, driveId: doc.driveId, apercus: doc.apercus.nombre, distantLu: doc.distantLu } : null,
  ecran: () => ecran,
  recherche: () => ({ n: rech.res.length, actif: rech.actif, fini: rech.fini }),
  distance: (t, V) => V * t, reglages: () => reglages, dernierAppui: () => dernierAppui, reveil, compte
};
