/**
 * Importe dans la maquette les documents analysés de Compagnon V1, champs IA remplis.
 *
 * Usage : node import-v1.js [licence]        (licence par défaut : akto)
 *
 * Pour chaque document de Compagnon_V1/data/licences/<licence>/documents/ dont le
 * document.md est analysé (statut différent de « brut ») :
 *   - nom, fichier, type (catégorie V1), pages, actif ;
 *   - résumé (coupé à 255 caractères, à la dernière phrase complète), points importants,
 *     notions (mots-clés) ;
 *   - documents liés : les 3 documents qui partagent le plus de notions rares.
 * Un PDF déjà présent dans la maquette (même fichier) n'est pas réimporté.
 * Le serveur n'a pas besoin d'être redémarré : il relit les fichiers à chaque requête.
 */
const fs   = require("fs");
const path = require("path");
const { listV1Docs, fullSlug, V1_LICENCES } = require("./lumi-v1");

const DOCS  = path.join(__dirname, "data", "documents");
const INDEX = path.join(DOCS, "index.json");
const TYPES = JSON.parse(fs.readFileSync(path.join(__dirname, "data", "types.json"), "utf8"));
const lic   = process.argv[2] || "akto";

const readJson  = p => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
const writeJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 2), "utf8"); };
const fold = t => String(t).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
const key  = f => fullSlug(String(f).replace(/\.(pdf|zip)$/i, ""));

// Même règle que fitSummary() dans maquette.html
function fitSummary(t, max = 255) {
  t = String(t || "").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.endsWith(".") ? cut.length - 1 : -1);
  if (end > 80) return cut.slice(0, end + 1);
  return cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:\s]+$/, "") + "…";
}

// Documents déjà présents dans la maquette
const folders = fs.existsSync(DOCS) ? fs.readdirSync(DOCS).filter(n => /^\d+(-|$)/.test(n)) : [];
const existing = folders.map(n => readJson(path.join(DOCS, n, "meta.json"))).filter(Boolean);
const known = new Set(existing.map(d => key(d.file || "")));
let nextId = existing.length ? Math.max(...existing.map(d => d.id)) + 1 : 1;

const src = listV1Docs(lic);
if (!src.length) {
  console.error(`Aucun document analysé trouvé dans ${path.join(V1_LICENCES, lic)}`);
  process.exit(1);
}

const now = new Date();
const d = now.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
const h = now.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });

const added = [], skipped = [];
for (const v of src) {
  const k = key(v.file || v.slug);
  if (known.has(k)) { skipped.push(`${v.slug} (PDF déjà présent)`); continue; }
  known.add(k);
  const type = TYPES.includes(v.type) ? v.type : "À classer";
  added.push({
    id: nextId++, created: d, name: v.name || v.title, file: v.file, type, d, h,
    active: v.active, lumi: "ok", pages: v.pages || 1, links: 0, anom: 0,
    summary: v.summary, kw: v.keywords.slice(), kwSet: v.keywords.slice(),
    subj: fitSummary(v.summary),
    points: v.points_cles.map(p => "• " + String(p).replace(/^•\s*/, "")).join("\n"),
    related: [], q: [], stats: { dl: 0, readers: 0, questions: 0, profile: 0 }, top: [], notions: [], warnings: [],
    v1: `${lic}/${v.slug}`,
  });
}

// Documents liés : notions communes pondérées par leur rareté (une notion présente
// dans plus de la moitié des documents, comme « AKTO » ou « fiche métier », ne compte pas)
const all = existing.concat(added);
const sets = new Map(all.map(x => [x.id, new Set((x.kwSet || []).map(fold))]));
const df = new Map();
for (const s of sets.values()) for (const k of s) df.set(k, (df.get(k) || 0) + 1);
const N = all.length;
for (const doc of added) {
  const mine = sets.get(doc.id);
  doc.related = all.filter(o => o.id !== doc.id).map(o => {
    let score = 0;
    for (const k of sets.get(o.id)) if (mine.has(k) && df.get(k) <= N / 2) score += Math.log(N / df.get(k));
    return { id: o.id, score };
  }).filter(x => x.score >= 3).sort((a, b) => b.score - a.score).slice(0, 3).map(x => x.id);
}

for (const doc of added) {
  writeJson(path.join(DOCS, `${doc.id}-${fullSlug(doc.name).slice(0, 50).replace(/-$/, "")}`, "meta.json"), doc);
}
const index = all.map(x => ({ id: x.id, name: x.name })).sort((a, b) => a.id - b.id);
writeJson(INDEX, index);

console.log(`Licence ${lic} : ${added.length} document(s) importé(s), ${skipped.length} ignoré(s).`);
for (const doc of added) console.log(`  + ${doc.id}. ${doc.name} [${doc.type}] · ${doc.kwSet.length} notions · liés : ${doc.related.join(", ") || "aucun"}`);
for (const s of skipped) console.log(`  = ${s}`);
