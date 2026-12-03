/**
 * Documents liés proposés par Lumi (création d'un document, réindexation).
 *
 * 1. Présélection, sans IA : chaque document est décrit par son nom (×3), ses notions (×2), son thème,
 *    son résumé et ses points importants ; ressemblance cosinus pondérée par la rareté des mots dans la
 *    base (TF-IDF). Un code ROME ou RNCP partagé (lu aussi dans document.txt quand il existe) ajoute 1.
 *    On garde les SHORTLIST meilleurs candidats.
 * 2. Claude tranche : il reçoit le document et les candidats (titre, thème, résumé, identifiants communs)
 *    et ne garde que ceux qui sont vraiment utiles à un lecteur, avec le type de lien, une force (1 à 3)
 *    et une raison d'une phrase. Une liste vide est une bonne réponse.
 *
 * ~7 s par document (claude -p, sans outil). En cas d'échec, l'appelant se rabat sur l'ancien calcul
 * (notions communes, suggestRelated de maquette.html).
 */
const fs   = require("fs");
const os   = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { CLAUDE } = require("./lumi-ia");

const MODEL = process.env.LUMI_LLM_MODEL || "sonnet";
const SHORTLIST = 8;
const MAX_RELATED = 3;
const TIMEOUT_MS = 90 * 1000;
const PARALLEL = 2;
const LIENS = ["même métier", "métier voisin", "même branche", "formation / prérequis", "complémentaire", "même famille de métiers"];

// ── Présélection ──────────────────────────────────────────────────────────────
const STOP = new Set(("les des une pour par dans sur avec aux est sont qui que quoi dont ses son leur leurs plus "
  + "pas ou et en au du de la le un ce cette ces tout tous toute toutes etre avoir fait faire peut peuvent "
  + "akto fiche fiches metier metiers document documents page pages edition observatoire selon ainsi entre "
  + "afin chez lors comme sans sous elle ils elles vous nous").split(" "));
const fold = t => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
/** Racine grossière : sans accents, pluriel et féminin courants retirés */
const stem = w => w.replace(/(euses|euse|eurs|trices|trice|ices)$/, "eur").replace(/(aux)$/, "al").replace(/(es|s|x|e)$/, "");
function terms(text) {
  const out = new Map();
  for (const w of fold(text).split(/[^a-z0-9]+/)) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
    const s = stem(w);
    out.set(s, (out.get(s) || 0) + 1);
  }
  return out;
}
const ID_RE = { ROME: /\bROME\s*[:n°]*\s*([A-N]\d{4})\b/g, RNCP: /\bRNCP\s*[:n°]*\s*(\d{3,6})\b/g, IDCC: /\bIDCC\s*[:n°]*\s*(\d{3,4})\b/g };
function identifiers(text) {
  const ids = {};
  for (const [k, re] of Object.entries(ID_RE)) ids[k] = new Set([...String(text).matchAll(re)].map(m => k === "IDCC" ? m[1].padStart(4, "0") : m[1]));
  return ids;
}
function sharedIds(a, b) {
  const out = [];
  for (const k of ["ROME", "RNCP", "IDCC"]) for (const v of a[k]) if (b[k].has(v)) out.push(`${k} ${v}`);
  return out;
}
const list = v => Array.isArray(v) ? v : String(v || "").split(/\n+/);
const keywordsOf = d => (d.kwSet && d.kwSet.length ? d.kwSet : d.kw || d.keywords || []);
const summaryOf = d => String(d.summary || d.subj || "").trim();
function profileText(d) {
  const kw = keywordsOf(d).join(" ; ");
  return [d.name, d.name, d.name, d.type, d.sub, summaryOf(d), list(d.points || d.points_cles).join(" "), kw, kw].filter(Boolean).join("\n");
}

/** Présélection : [{d, score, ids}] du plus au moins proche */
function shortlist(target, others) {
  const all = [target, ...others];
  const tfs = all.map(d => terms(profileText(d)));
  const df = new Map();
  for (const tf of tfs) for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const N = all.length;
  const vecs = tfs.map(tf => {
    const v = new Map(); let norm = 0;
    for (const [t, c] of tf) {
      const idf = Math.log((N + 1) / (df.get(t) + 0.5));
      if (idf <= 0) continue;
      const x = (1 + Math.log(c)) * idf; v.set(t, x); norm += x * x;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [t, x] of v) v.set(t, x / norm);
    return v;
  });
  const cos = (a, b) => { let s = 0; for (const [t, x] of a) s += x * (b.get(t) || 0); return s; };
  return others.map((d, i) => {
    const ids = sharedIds(target._ids, d._ids);
    const strong = ids.some(x => /^(ROME|RNCP)/.test(x));
    return { d, score: cos(vecs[0], vecs[i + 1]) + (strong ? 1 : 0), ids };
  }).sort((a, b) => b.score - a.score).slice(0, SHORTLIST);
}

// ── Jugement de Claude ────────────────────────────────────────────────────────
const SCHEMA = { type: "object", required: ["related"], properties: { related: { type: "array", items: {
  type: "object", required: ["id", "lien", "force", "raison"], properties: {
    id: { type: "integer" }, lien: { type: "string", enum: LIENS },
    force: { type: "integer", minimum: 1, maximum: 3 }, raison: { type: "string" } } } } } };

function card(d, ids) {
  const sum = summaryOf(d).replace(/\s+/g, " ").slice(0, 600);
  let s = `- id: ${d.id}\n  titre: ${d.name || "Sans titre"}\n  thème: ${d.type || "Indéfini"}${d.sub ? " › " + d.sub : ""}\n  résumé: ${sum || "(aucun)"}`;
  const kw = keywordsOf(d).slice(0, 15).join(", ");
  if (kw) s += `\n  notions: ${kw}`;
  if (ids && ids.length) s += `\n  identifiants communs avec A: ${ids.join(", ")}`;
  return s;
}
function prompt(target, cands) {
  const ids = Object.entries(target._ids).filter(([, v]) => v.size).map(([k, v]) => `${k} ${[...v].join(", ")}`).join(" ; ");
  return `Tu es Lumi, l'assistant de LumivaPDF. Tu relies les documents d'une bibliothèque documentaire.
Un lecteur qui consulte le document A voit sous le titre « Ces documents pourraient peut-être vous intéresser » au plus ${MAX_RELATED} autres documents.
Ne retiens qu'un candidat réellement utile à ce lecteur : même métier dans une autre branche, métier voisin vers lequel évoluer, formation qui y prépare, guide qui l'aide…
Partager seulement l'éditeur (AKTO), le format (fiche métier) ou des généralités (alternance, CPF) ne suffit pas. Une liste vide est une bonne réponse.
force : 3 = lien évident, 2 = utile, 1 = faible. raison : une phrase courte en français, adressée au lecteur de A, sans guillemets droits.
Réponds UNIQUEMENT par un objet JSON : {"related": [{"id": <id du candidat>, "lien": un de ${LIENS.map(l => `« ${l} »`).join(", ")}, "force": 1-3, "raison": "…"}]}

Document A :
${card(target)}${ids ? `\n  identifiants: ${ids}` : ""}

Candidats :
${cands.map(c => card(c.d, c.ids)).join("\n")}`;
}

let running = 0; const waiting = [];
function slot() { return running < PARALLEL ? (running++, Promise.resolve()) : new Promise(ok => waiting.push(ok)); }
function release() { const next = waiting.shift(); if (next) next(); else running--; }

function askClaude(text) {
  return new Promise((ok, ko) => {
    const shell = process.platform === "win32" && (!path.isAbsolute(CLAUDE) || /\.cmd$/i.test(CLAUDE));
    // --json-schema seulement sans shell (le schéma contient des guillemets) ; sinon le JSON est lu dans le texte
    const args = ["-p", "--output-format", "json", "--model", MODEL, "--tools", "", "--setting-sources", "", "--no-session-persistence"];
    if (!shell) args.push("--json-schema", JSON.stringify(SCHEMA));
    let child;
    try {
      child = spawn(shell && /\s/.test(CLAUDE) ? `"${CLAUDE}"` : CLAUDE, shell ? args.map(a => a === "" ? '""' : a) : args,
        { cwd: os.tmpdir(), shell, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch { return ko(new Error("Claude Code introuvable sur ce poste")); }
    let out = "", err = "";
    const timer = setTimeout(() => { child.kill(); ko(new Error("Claude ne répond pas")); }, TIMEOUT_MS);
    child.stdout.on("data", d => out += d);
    child.stderr.on("data", d => err += d);
    child.on("error", () => { clearTimeout(timer); ko(new Error("Claude Code introuvable sur ce poste")); });
    child.on("close", code => {
      clearTimeout(timer);
      try {
        const j = JSON.parse(out);
        if (j.is_error) throw new Error(j.result || "erreur de Claude");
        if (j.structured_output && typeof j.structured_output === "object") return ok(j.structured_output);
        const t = String(j.result || ""), a = t.indexOf("{"), b = t.lastIndexOf("}");
        if (a < 0 || b < a) throw new Error("réponse sans JSON");
        ok(JSON.parse(t.slice(a, b + 1)));
      } catch (e) { ko(new Error(`documents liés : ${e.message || (err.trim() || `code ${code}`).slice(-200)}`)); }
    });
    child.stdin.end(text, "utf8");
  });
}

/**
 * target : fiche du document (name, type, sub, summary/subj, points, kwSet/kw/keywords, id facultatif).
 * docs : fiches des autres documents (meta.json), avec leur dossier (_folder) quand il existe.
 * Renvoie {related: [{id, lien, force, raison}], candidates: n}.
 */
async function relatedDocs(target, docs, readText = () => "") {
  const others = docs.filter(d => d && d.id !== target.id && d.id != null);
  if (!others.length) return { related: [], candidates: 0 };
  for (const d of [target, ...others]) d._ids = identifiers(`${profileText(d)}\n${readText(d)}`);
  const cands = shortlist(target, others);
  await slot();
  let data;
  try { data = await askClaude(prompt(target, cands)); } finally { release(); }
  const known = new Map(cands.map(c => [c.d.id, c]));
  const seen = new Set();
  const related = (Array.isArray(data.related) ? data.related : [])
    .map(r => ({ id: Number(r.id), lien: LIENS.includes(r.lien) ? r.lien : "complémentaire",
      force: Math.min(3, Math.max(1, parseInt(r.force) || 1)), raison: String(r.raison || "").trim() }))
    .filter(r => known.has(r.id) && !seen.has(r.id) && seen.add(r.id))
    .sort((a, b) => b.force - a.force)
    .slice(0, MAX_RELATED);
  return { related, candidates: cands.length };
}

module.exports = { relatedDocs, shortlist, identifiers };
