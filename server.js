/**
 * Serveur local Maquette_Admin
 * Usage : node server.js   →  http://127.0.0.1:5050
 *
 * Les dossiers de documents sont nommés <id>-<slug> (ex: 3-ccn-commerces-de-gros).
 * Le serveur les retrouve par préfixe numérique.
 *
 * API REST sur /api/data/ :
 *   GET  /api/data/types.json              → contenu de data/types.json
 *   PUT  /api/data/types.json              → remplace data/types.json
 *   GET  /api/data/subtypes.json           → sous-thèmes de chaque thème {thème: [sous-thèmes]}
 *   PUT  /api/data/subtypes.json           → remplace data/subtypes.json
 *   GET  /api/data/documents/index.json    → index léger [{id,name}]
 *   GET  /api/data/documents/:id/meta.json → fiche d'un document
 *   PUT  /api/data/documents/:id/meta.json → sauvegarde une fiche
 *   POST /api/data/documents               → crée un document (auto-id, dossier id-slug)
 *   DELETE /api/data/documents/:id         → supprime un dossier
 *   PUT  /api/data/documents/:id/document.pdf → range le PDF d'origine dans le dossier du document
 *   GET  /api/data/documents/:id/document.pdf → renvoie ce PDF
 *   POST /api/data/analyse                  → analyse d'un PDF (corps binaire) avant création : type proposé + champs IA
 *   POST /api/data/documents/:id/analyse    → champs IA (Compagnon V1, sinon analyse du PDF par Claude)
 *   GET  /api/data/lumi-data?file=<pdf>    → résumé, points clés, mots-clés lus dans Compagnon V1
 */

const http = require("http");
const fs   = require("fs");
const path = require("path");

const PORT = 5050;
const ROOT = __dirname;
const DATA = path.join(ROOT, "data");
const DOCS = path.join(DATA, "documents");
const INDEX = path.join(DOCS, "index.json");
const TYPES = path.join(DATA, "types.json");
const SUBTYPES = path.join(DATA, "subtypes.json");   // {thème: [sous-thèmes]}

// ── Utilitaires ───────────────────────────────────────────────────────────────

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}
function writeJson(p, v) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(v, null, 2), "utf8");
}

/** Fabrique un slug depuis un nom (ex: "CCN Cafétérias 2024" → "ccn-cafeterias-2024") */
function slugify(name) {
  return String(name)
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 50);
}

/** Trouve le dossier d'un document par son id (préfixe "<id>-" ou dossier "<id>") */
function docFolder(id) {
  const prefix = String(id) + "-";
  const exact  = String(id);
  const entries = fs.existsSync(DOCS) ? fs.readdirSync(DOCS) : [];
  const found = entries.find(n => n === exact || n.startsWith(prefix));
  return found ? path.join(DOCS, found) : null;
}

/** Recrée index.json depuis les dossiers présents */
function rebuildIndex() {
  const entries = fs.existsSync(DOCS) ? fs.readdirSync(DOCS) : [];
  const ids = entries
    .filter(n => /^\d+(-|$)/.test(n))
    .map(n => parseInt(n))
    .filter(n => !isNaN(n));
  ids.sort((a, b) => a - b);
  const index = ids.map(id => {
    const folder = docFolder(id);
    const m = folder ? readJson(path.join(folder, "meta.json")) : null;
    return { id, name: m ? m.name : "" };
  });
  writeJson(INDEX, index);
  return index;
}

function nextId() {
  const index = readJson(INDEX) || [];
  return index.length ? Math.max(...index.map(d => d.id)) + 1 : 1;
}

// ── Données IA de Compagnon V1 : voir lumi-v1.js ────────────────────────────
const { findV1Document } = require("./lumi-v1");
const { analysePdf } = require("./lumi-ia");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js":   "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css":  "text/css; charset=utf-8",
  ".pdf":  "application/pdf",
  ".png":  "image/png",
  ".ico":  "image/x-icon",
};

function send(res, status, body, type = "application/json") {
  const buf = typeof body === "string"
    ? Buffer.from(body, "utf8")
    : Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(status, { "Content-Type": type, "Content-Length": buf.length,
    "Access-Control-Allow-Origin": "*" });
  res.end(buf);
}
/** Corps brut (binaire) d'une requête, limité à maxBytes */
function readRaw(req, maxBytes = 200 * 1024 * 1024) {
  return new Promise((ok, ko) => {
    const chunks = []; let size = 0;
    req.on("data", c => { size += c.length; if (size > maxBytes) { ko(new Error("trop gros")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => ok(Buffer.concat(chunks)));
    req.on("error", ko);
  });
}
function readBody(req) {
  return new Promise((ok, ko) => {
    let d = "";
    req.on("data", c => d += c);
    req.on("end", () => ok(d));
    req.on("error", ko);
  });
}

// ── Serveur ───────────────────────────────────────────────────────────────────

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, "http://127.0.0.1");
  const pathname = decodeURIComponent(parsed.pathname);
  const method = req.method.toUpperCase();

  if (method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,PUT,POST,DELETE",
      "Access-Control-Allow-Headers": "Content-Type" });
    return res.end();
  }

  if (pathname.startsWith("/api/data/")) {
    const rel = pathname.slice("/api/data/".length);

    // GET /api/data/lumi-data?file=<nom du PDF> → champs IA lus dans Compagnon V1
    if (rel === "lumi-data" && method === "GET") {
      const file = parsed.searchParams.get("file") || "";
      const found = findV1Document(file);
      return found ? send(res, 200, found) : send(res, 404, { error: "aucune analyse Lumi pour ce PDF" });
    }

    // types.json
    if (rel === "types.json") {
      if (method === "GET") return send(res, 200, readJson(TYPES) || []);
      if (method === "PUT") {
        const body = await readBody(req);
        try { writeJson(TYPES, JSON.parse(body)); return send(res, 200, { ok: true }); }
        catch { return send(res, 400, { error: "JSON invalide" }); }
      }
    }

    // subtypes.json : sous-thèmes de chaque thème
    if (rel === "subtypes.json") {
      if (method === "GET") return send(res, 200, readJson(SUBTYPES) || {});
      if (method === "PUT") {
        const body = await readBody(req);
        try {
          const v = JSON.parse(body);
          if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
          writeJson(SUBTYPES, v); return send(res, 200, { ok: true });
        } catch { return send(res, 400, { error: "JSON invalide : {thème: [sous-thèmes]} attendu" }); }
      }
    }

    // GET index
    if (rel === "documents/index.json" && method === "GET") {
      return send(res, 200, readJson(INDEX) || rebuildIndex());
    }

    // POST → créer un document dans un dossier id-slug
    if (rel === "documents" && method === "POST") {
      const body = await readBody(req);
      try {
        const doc = JSON.parse(body);
        const id = nextId();
        doc.id = id;
        const slug = slugify(doc.name || "document");
        const folderName = `${id}-${slug}`;
        const folder = path.join(DOCS, folderName);
        fs.mkdirSync(folder, { recursive: true });
        writeJson(path.join(folder, "meta.json"), doc);
        rebuildIndex();
        return send(res, 201, { ok: true, id, folder: folderName });
      } catch { return send(res, 400, { error: "JSON invalide" }); }
    }

    // GET/PUT /documents/:id/meta.json
    const mMatch = rel.match(/^documents\/(\d+)\/meta\.json$/);
    if (mMatch) {
      const id = parseInt(mMatch[1]);
      const folder = docFolder(id);
      if (method === "GET") {
        if (!folder) return send(res, 404, { error: "introuvable" });
        const v = readJson(path.join(folder, "meta.json"));
        if (!v) return send(res, 404, { error: "introuvable" });
        return send(res, 200, v);
      }
      if (method === "PUT") {
        const body = await readBody(req);
        try {
          const v = JSON.parse(body);
          v.id = id;
          // Si le dossier existe, on garde son nom ; sinon on le crée avec slug
          const targetFolder = folder || path.join(DOCS, `${id}-${slugify(v.name || "document")}`);
          writeJson(path.join(targetFolder, "meta.json"), v);
          rebuildIndex();
          return send(res, 200, { ok: true });
        } catch { return send(res, 400, { error: "JSON invalide" }); }
      }
    }

    // PUT/GET /documents/:id/document.pdf → PDF d'origine rangé dans le dossier du document
    const pMatch = rel.match(/^documents\/(\d+)\/document\.pdf$/);
    if (pMatch) {
      const id = parseInt(pMatch[1]);
      let folder = docFolder(id);
      if (method === "GET") {
        const pdf = folder && path.join(folder, "document.pdf");
        if (!pdf || !fs.existsSync(pdf)) return send(res, 404, { error: "PDF absent" });
        const buf = fs.readFileSync(pdf);
        const meta = readJson(path.join(folder, "meta.json")) || {};
        res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": buf.length,
          "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(meta.file || "document.pdf")}` });
        return res.end(buf);
      }
      if (method === "PUT") {
        let buf;
        try { buf = await readRaw(req); } catch { return send(res, 413, { error: "fichier trop gros (200 Mo max)" }); }
        if (buf.slice(0, 5).toString() !== "%PDF-") return send(res, 400, { error: "ce fichier n'est pas un PDF" });
        if (!folder) {
          const name = decodeURIComponent(req.headers["x-file-name"] || "document").replace(/\.pdf$/i, "");
          folder = path.join(DOCS, `${id}-${slugify(name)}`);
        }
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, "document.pdf"), buf);
        return send(res, 200, { ok: true, bytes: buf.length });
      }
    }

    // POST /analyse (corps : le PDF) → analyse d'un PDF avant la création du document (type proposé, champs IA).
    // Le PDF est gardé dans data/_analyses/<empreinte>/ : déposer deux fois le même PDF ne relance pas Claude.
    if (rel === "analyse" && method === "POST") {
      let buf;
      try { buf = await readRaw(req); } catch { return send(res, 413, { error: "fichier trop gros (200 Mo max)" }); }
      if (buf.slice(0, 5).toString() !== "%PDF-") return send(res, 400, { error: "ce fichier n'est pas un PDF" });
      const sha = require("crypto").createHash("sha1").update(buf).digest("hex");
      const dir = path.join(DATA, "_analyses", sha);
      fs.mkdirSync(dir, { recursive: true });
      const pdf = path.join(dir, "document.pdf");
      if (!fs.existsSync(pdf)) fs.writeFileSync(pdf, buf);
      // Page fermée ou formulaire annulé : la connexion se coupe, l'analyse est arrêtée
      const ac = new AbortController();
      res.on("close", () => { if (!res.writableFinished) ac.abort(); });
      try {
        const data = await analysePdf(dir, { types: readJson(TYPES) || [], signal: ac.signal });
        return send(res, 200, { source: "claude", ...data });
      } catch (e) {
        return send(res, 422, { error: e.message });
      }
    }

    // POST /documents/:id/analyse → champs IA : analyse de Compagnon V1 si elle existe, sinon Claude lit le PDF
    const aMatch = rel.match(/^documents\/(\d+)\/analyse$/);
    if (aMatch && method === "POST") {
      const id = parseInt(aMatch[1]);
      const folder = docFolder(id);
      if (!folder) return send(res, 404, { error: "document introuvable" });
      const meta = readJson(path.join(folder, "meta.json")) || {};
      let force = false;
      try { force = !!JSON.parse((await readBody(req)) || "{}").force; } catch {}
      const v1 = findV1Document(meta.file || "");
      if (v1) return send(res, 200, { source: "v1", ...v1 });
      try {
        let data;
        const pdf = path.join(folder, "document.pdf");
        if (!force && fs.existsSync(pdf)) {
          // Même PDF déjà analysé avant la création (data/_analyses/<empreinte>) : on réutilise l'analyse
          const sha = require("crypto").createHash("sha1").update(fs.readFileSync(pdf)).digest("hex");
          const dir = path.join(DATA, "_analyses", sha);
          fs.mkdirSync(dir, { recursive: true });
          if (!fs.existsSync(path.join(dir, "document.pdf"))) fs.copyFileSync(pdf, path.join(dir, "document.pdf"));
          data = await analysePdf(dir, { types: readJson(TYPES) || [] });
          fs.writeFileSync(path.join(folder, "lumi.json"), JSON.stringify(data, null, 2), "utf8");
        } else {
          data = await analysePdf(folder, { force, types: readJson(TYPES) || [] });
        }
        return send(res, 200, { source: "claude", ...data });
      } catch (e) {
        return send(res, 422, { error: e.message });
      }
    }

    // DELETE /documents/:id
    const dMatch = rel.match(/^documents\/(\d+)$/);
    if (dMatch && method === "DELETE") {
      const id = parseInt(dMatch[1]);
      const folder = docFolder(id);
      if (!folder) return send(res, 404, { error: "introuvable" });
      fs.rmSync(folder, { recursive: true, force: true });
      rebuildIndex();
      return send(res, 200, { ok: true });
    }

    return send(res, 404, { error: "route inconnue" });
  }

  // Fichiers statiques
  if (method !== "GET") return send(res, 405, { error: "method not allowed" });
  let filePath = pathname === "/" ? "/maquette.html" : pathname;
  filePath = path.join(ROOT, filePath);
  if (!filePath.startsWith(ROOT)) return send(res, 403, "Forbidden", "text/plain");
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory())
    return send(res, 404, "Not found", "text/plain");
  const ext  = path.extname(filePath).toLowerCase();
  const mime = MIME[ext] || "application/octet-stream";
  const buf  = fs.readFileSync(filePath);
  res.writeHead(200, { "Content-Type": mime, "Content-Length": buf.length,
    "Access-Control-Allow-Origin": "*" });
  res.end(buf);
});

server.requestTimeout = 0;   // une analyse par Claude peut prendre plusieurs minutes
server.listen(PORT, "127.0.0.1", () => {
  console.log(`\nMaquette Admin → http://127.0.0.1:${PORT}\n`);
});
