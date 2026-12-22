// apercus.js : une petite image de chaque page, préparée en arrière-plan quand tu ne touches
// à rien, et gardée sur l'appareil. C'est ce qui permet de voir tout de suite la page visée
// avec la molette rapide, même dans un gros cours scanné.

const LARGEUR = 300; // px
const LOT = 20;      // pages par fiche gardée sur l'appareil
const DECODEES = 48; // images prêtes à dessiner, gardées en mémoire (0,5 Mo chacune)
const attendre = ms => new Promise(r => setTimeout(r, ms));
const auRepos = () => new Promise(r => ('requestIdleCallback' in window ? requestIdleCallback(() => r(), { timeout: 400 }) : setTimeout(r, 30)));

// ---------- Rangement (IndexedDB, à part des PDF) ----------
let ouverture = null;
const base = () => ouverture ??= new Promise((ok, ko) => {
  const r = indexedDB.open('liseuse-apercus', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('lots', { keyPath: 'id' }).createIndex('cle', 'cle');
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); ouverture = null; }; ok(r.result); };
  r.onerror = () => { ouverture = null; ko(r.error); };
});
async function tx(mode, fn) {
  const b = await base();
  return new Promise((ok, ko) => {
    const t = b.transaction('lots', mode), req = fn(t.objectStore('lots'));
    t.oncomplete = () => ok(req?.result);
    t.onerror = t.onabort = () => ko(t.error);
  });
}
export async function oublierApercus(cle) {
  try {
    const cles = await tx('readonly', s => s.index('cle').getAllKeys(cle));
    if (cles.length) await tx('readwrite', s => { for (const k of cles) s.delete(k); });
  } catch { /* rien */ }
}

export class Apercus {
  #decodees = new Map(); // page -> ImageBitmap
  // occupe() : la liseuse défile ou dessine, on attend. affichee(i) : la page est à l'écran.
  // centre() : la page en cours. prete(i) : un aperçu vient d'arriver.
  constructor({ pdf, cle, n, occupe, affichee, centre, prete }) {
    Object.assign(this, { pdf, cle, n, occupe, affichee, centre, prete });
    this.images = new Array(n); // Blob ; null : page impossible à dessiner
    this.reste = n;
    this.arrete = false;
    this.aGarder = new Set();
    this.tache = null;
  }
  a(i) { return !!this.images[i]; }
  get nombre() { return this.n - this.reste; }
  // Décode d'avance les aperçus de ces pages ; ensuite decodee(i) se dessine sans attendre
  async decoder(pages) {
    await Promise.all(pages.map(async i => {
      const b = this.images[i];
      if (!b || this.#decodees.has(i)) return;
      const img = await createImageBitmap(b).catch(() => null);
      if (!img) return;
      if (this.arrete || this.#decodees.has(i)) { img.close(); return; }
      this.#decodees.set(i, img);
      for (const [k, v] of this.#decodees) { if (this.#decodees.size <= DECODEES) break; v.close(); this.#decodees.delete(k); }
    }));
  }
  decodee(i) { return this.#decodees.get(i) || null; }
  #poser(i, blob) { if (this.images[i] === undefined) this.reste--; this.images[i] = blob; }

  async demarrer() {
    try {
      const lots = await tx('readonly', s => s.index('cle').getAll(this.cle));
      if (this.arrete) return;
      for (const l of lots) l.images.forEach((b, k) => { const i = l.lot * LOT + k; if (b && i < this.n) this.#poser(i, b); });
      if (lots.length) for (let i = 0; i < this.n; i++) if (this.images[i] && this.affichee(i)) this.prete(i);
    } catch { /* pas de rangement : on les refera */ }
    this.#boucle();
  }
  // La page manquante la plus proche de celle que tu lis
  #suivante() {
    const c = this.centre();
    for (let d = 0; d < this.n; d++) {
      if (c + d < this.n && this.images[c + d] === undefined) return c + d;
      if (c - d >= 0 && this.images[c - d] === undefined) return c - d;
    }
    return -1;
  }
  async #boucle() {
    const toile = document.createElement('canvas');
    let faits = 0;
    while (!this.arrete && this.reste > 0) {
      if (document.hidden || this.occupe()) { await attendre(150); continue; }
      await auRepos();
      if (this.arrete || this.occupe()) continue;
      const i = this.#suivante();
      if (i < 0) break;
      const fait = await this.#faire(i, toile);
      if (fait && ++faits % 25 === 0) await this.#ranger();
    }
    toile.width = toile.height = 0;
    await this.#ranger();
  }
  async #faire(i, toile) {
    let page;
    try {
      page = await this.pdf.getPage(i + 1);
      if (this.arrete) return false;
      const vp = page.getViewport({ scale: LARGEUR / page.getViewport({ scale: 1 }).width });
      toile.width = Math.round(vp.width); toile.height = Math.max(1, Math.min(2000, Math.round(vp.height)));
      this.tache = page.render({ canvas: toile, viewport: vp });
      await this.tache.promise;
      const blob = await new Promise(r => toile.toBlob(r, 'image/jpeg', 0.62));
      if (this.arrete) return false;
      this.#poser(i, blob || null);
      this.aGarder.add(Math.floor(i / LOT));
      if (this.affichee(i)) this.prete(i);
      return true;
    } catch (e) {
      if (e?.name === 'RenderingCancelledException' || this.arrete) return false; // interrompu : on la refera
      this.#poser(i, null);
      return false;
    } finally {
      this.tache = null;
      if (page && !this.arrete && !this.affichee(i)) page.cleanup();
    }
  }
  // Tu recommences à bouger : on laisse la place tout de suite
  interrompre() { this.tache?.cancel(); }
  async #ranger() {
    const lots = [...this.aGarder]; this.aGarder.clear();
    for (const lot of lots) {
      const images = Array.from({ length: LOT }, (_, k) => this.images[lot * LOT + k] || null);
      try { await tx('readwrite', s => s.put({ id: `${this.cle}#${lot}`, cle: this.cle, lot, images })); } catch { return; /* plus de place : tant pis */ }
    }
  }
  arreter() {
    this.arrete = true;
    this.tache?.cancel();
    for (const v of this.#decodees.values()) v.close();
    this.#decodees.clear();
    this.#ranger();
  }
}
