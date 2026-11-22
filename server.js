/**
 * Serveur local Maquette_Admin
 * Usage : node server.js   →  http://127.0.0.1:5050
 *
 * API REST sur /api/data/ :
 *   GET  /api/data/types.json              → contenu de data/types.json
 *   PUT  /api/data/types.json              → remplace data/types.json
 *   GET  /api/data/documents/index.json    → index léger
 *   GET  /api/data/documents/:id/meta.json → fiche d'un document
 *   PUT  /api/data/documents/:id/meta.json → sauvegarde une fiche
 *   POST /api/data/documents               → crée un document (auto-id)
 *   DELETE /api/data/documents/:id         → supprime un dossier
 *
 * Tous les autres GET servent les fichiers statiques (maquette.html, etc.)
 */

const http = require("http");
const fs   = require("fs");
const path = require("path");
const url  = require("url");

const PORT    = 5050;
const ROOT    = __dirname;              // dossier Maquette_Admin
const DATA    = path.join(ROOT, "data");
const DOCS    = path.join(DATA, "documents");
const INDEX   = path.join(DOCS, "index.json");
const TYPES   = path.join(DATA, "types.json");

// ── Utilitaires ──────────────────────────────────────────────────────────────

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}
function writeJson(p, v) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(v, null, 2), "utf8");
}
function rebuildIndex() {
  const ids = fs.readdirSync(DOCS)
    .filter(n => /^\d+$/.test(n) && fs.existsSync(path.join(DOCS, n, "meta.json")))
    .map(n => parseInt(n));
  ids.sort((a, b) => a - b);
  const index = ids.map(id => {
    const m = readJson(path.join(DOCS, String(id), "meta.json"));
    return { id, name: m ? m.name : "" };
  });
  writeJson(INDEX, index);
  return index;
}
function nextId() {
  const index = readJson(INDEX) || [];
  return index.length ? Math.max(...index.map(d => d.id)) + 1 : 1;
}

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
  const buf = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(status, { "Content-Type": type, "Content-Length": buf.length,
    "Access-Control-Allow-Origin": "*" });
  res.end(buf);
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
  const parsed = url.parse(req.url);
  const pathname = decodeURIComponent(parsed.pathname);
  const method = req.method.toUpperCase();

  // OPTIONS (CORS preflight)
  if (method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,PUT,POST,DELETE",
      "Access-Control-Allow-Headers": "Content-Type" });
    return res.end();
  }

  // ── API ──────────────────────────────────────────────────────────────────
  if (pathname.startsWith("/api/data/")) {
    const rel = pathname.slice("/api/data/".length); // ex: "types.json" ou "documents/3/meta.json"

    // GET types.json
    if (rel === "types.json") {
      if (method === "GET") {
        const v = readJson(TYPES) || [];
        return send(res, 200, v);
      }
      if (method === "PUT") {
        const body = await readBody(req);
        try { const v = JSON.parse(body); writeJson(TYPES, v); return send(res, 200, { ok: true }); }
        catch { return send(res, 400, { error: "JSON invalide" }); }
      }
    }

    // GET documents/index.json
    if (rel === "documents/index.json" && method === "GET") {
      const index = readJson(INDEX) || rebuildIndex();
      return send(res, 200, index);
    }

    // POST documents  → créer
    if (rel === "documents" && method === "POST") {
      const body = await readBody(req);
      try {
        const doc = JSON.parse(body);
        const id = nextId();
        doc.id = id;
        const folder = path.join(DOCS, String(id));
        fs.mkdirSync(folder, { recursive: true });
        writeJson(path.join(folder, "meta.json"), doc);
        rebuildIndex();
        return send(res, 201, { ok: true, id });
      } catch { return send(res, 400, { error: "JSON invalide" }); }
    }

    // /documents/:id/meta.json
    const mMatch = rel.match(/^documents\/(\d+)\/meta\.json$/);
    if (mMatch) {
      const id = mMatch[1];
      const metaPath = path.join(DOCS, id, "meta.json");
      if (method === "GET") {
        const v = readJson(metaPath);
        if (!v) return send(res, 404, { error: "introuvable" });
        return send(res, 200, v);
      }
      if (method === "PUT") {
        const body = await readBody(req);
        try {
          const v = JSON.parse(body);
          v.id = parseInt(id); // id immuable
          writeJson(metaPath, v);
          rebuildIndex();
          return send(res, 200, { ok: true });
        } catch { return send(res, 400, { error: "JSON invalide" }); }
      }
    }

    // DELETE /documents/:id
    const dMatch = rel.match(/^documents\/(\d+)$/);
    if (dMatch && method === "DELETE") {
      const id = dMatch[1];
      const folder = path.join(DOCS, id);
      if (!fs.existsSync(folder)) return send(res, 404, { error: "introuvable" });
      fs.rmSync(folder, { recursive: true, force: true });
      rebuildIndex();
      return send(res, 200, { ok: true });
    }

    return send(res, 404, { error: "route inconnue" });
  }

  // ── Fichiers statiques ────────────────────────────────────────────────────
  if (method !== "GET") return send(res, 405, { error: "method not allowed" });

  let filePath = pathname === "/" ? "/maquette.html" : pathname;
  filePath = path.join(ROOT, filePath);

  // Sécurité : rester dans ROOT
  if (!filePath.startsWith(ROOT)) return send(res, 403, "Forbidden", "text/plain");

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return send(res, 404, "Not found", "text/plain");
  }

  const ext  = path.extname(filePath).toLowerCase();
  const mime = MIME[ext] || "application/octet-stream";
  const buf  = fs.readFileSync(filePath);
  res.writeHead(200, { "Content-Type": mime, "Content-Length": buf.length,
    "Access-Control-Allow-Origin": "*" });
  res.end(buf);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`\nMaquette Admin → http://127.0.0.1:${PORT}\n`);
});
