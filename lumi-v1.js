/**
 * Lecture des analyses Lumi de Compagnon V1 (document.md rédigés par Claude).
 * Utilisé par server.js (GET /api/data/lumi-data) et import-v1.js.
 */
const fs   = require("fs");
const path = require("path");

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

// Dossier de Compagnon V1 : à côté de Maquette_Admin, ou variable COMPAGNON_V1
const V1_LICENCES = path.join(process.env.COMPAGNON_V1 || path.join(__dirname, "..", "Compagnon_V1"), "data", "licences");

/** Lit l'en-tête YAML d'un document.md (sous-ensemble utile : chaînes, blocs >- et |, listes) */
function parseFrontMatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const lines = m[1].split(/\r?\n/);
  const out = {};
  const unq = v => {
    v = v.trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      const inner = v.slice(1, -1);
      return v[0] === '"' ? inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\") : inner.replace(/''/g, "'");
    }
    return v;
  };
  const flow = v => {               // [a, "b, c", d]
    const items = []; let cur = "", q = null;
    for (const ch of v.trim().slice(1, -1)) {
      if (q) { cur += ch; if (ch === q) q = null; }
      else if ((ch === '"' || ch === "'") && !cur.trim()) { q = ch; cur += ch; }   // guillemet en début d'élément seulement (« d'information »)
      else if (ch === ",") { items.push(cur); cur = ""; }
      else cur += ch;
    }
    if (cur.trim()) items.push(cur);
    return items.map(unq).filter(Boolean);
  };
  for (let i = 0; i < lines.length; i++) {
    const km = lines[i].match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!km) continue;
    const [, key, rest] = km;
    if (/^[>|]/.test(rest)) {        // bloc replié (>-) ou littéral (|)
      const buf = [];
      while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]) || lines[i + 1] === "")) buf.push(lines[++i].trim());
      out[key] = rest[0] === ">" ? buf.join(" ").replace(/\s+/g, " ").trim() : buf.join("\n").trim();
    } else if (rest.startsWith("[")) {
      out[key] = flow(rest);
    } else if (rest === "") {        // liste en bloc ou sous-objet
      const items = [], sub = {};
      while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) {
        const l = lines[++i];
        const li = l.match(/^\s+-\s+(.*)$/), si = l.match(/^\s+([\w-]+):\s*(.+)$/);
        if (li) items.push(unq(li[1])); else if (si) sub[si[1]] = unq(si[2]);
      }
      out[key] = items.length ? items : sub;
    } else {
      out[key] = unq(rest);
    }
  }
  return out;
}

/** Slug complet, comme Compagnon V1 (sans la limite de 50 caractères de slugify) */
function fullSlug(name) {
  return String(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** Cherche dans Compagnon V1 le document correspondant à un nom de fichier PDF */
function findV1Document(fname) {
  const key = fullSlug(String(fname).replace(/\.(pdf|zip)$/i, ""));
  if (!key || !fs.existsSync(V1_LICENCES)) return null;
  const candidates = [];
  for (const lic of fs.readdirSync(V1_LICENCES)) {
    const docs = path.join(V1_LICENCES, lic, "documents");
    if (!fs.existsSync(docs)) continue;
    for (const slug of fs.readdirSync(docs)) {
      const dir = path.join(docs, slug);
      const meta = readJson(path.join(dir, "meta.json")) || {};
      const orig = fullSlug(String(meta.original_filename || "").replace(/\.pdf$/i, ""));
      if (slug === key || orig === key) candidates.push({ lic, slug, dir, meta, exact: slug === key });
    }
  }
  candidates.sort((a, b) => b.exact - a.exact);
  for (const c of candidates) {
    const found = readV1Doc(c.lic, c.slug);
    if (found) return found;
  }
  return null;
}

/** Champs IA d'un document de Compagnon V1, ou null s'il n'est pas analysé (document.md absent ou « brut ») */
function readV1Doc(lic, slug) {
  const dir = path.join(V1_LICENCES, lic, "documents", slug);
  const md = path.join(dir, "document.md");
  if (!fs.existsSync(md)) return null;
  const meta = readJson(path.join(dir, "meta.json")) || {};
  const h = parseFrontMatter(fs.readFileSync(md, "utf8"));
  const review = (h.review && h.review.status) || "";
  if (review === "brut" || !h.summary) return null;   // extraction automatique non relue : rien à proposer
  return {
    licence: lic, slug,
    name: meta.name || "",
    file: meta.original_filename || "",
    active: meta.active !== false,
    title: h.title || meta.name || "",
    type: meta.category || "",
    pages: parseInt(h.source && h.source.pages) || null,
    summary: h.summary || "",
    points_cles: Array.isArray(h.points_cles) ? h.points_cles : [],
    keywords: Array.isArray(h.keywords) ? h.keywords : [],
  };
}

/** Tous les documents analysés d'une licence de Compagnon V1 */
function listV1Docs(lic) {
  const docs = path.join(V1_LICENCES, lic, "documents");
  if (!fs.existsSync(docs)) return [];
  return fs.readdirSync(docs).sort().map(slug => readV1Doc(lic, slug)).filter(Boolean);
}


module.exports = { V1_LICENCES, parseFrontMatter, fullSlug, findV1Document, readV1Doc, listV1Docs };
