/**
 * Analyse d'un PDF par Claude (Claude Code installé sur le poste, comme l'agent de Compagnon V1 :
 * abonnement de l'utilisateur, pas de clé API). Produit les champs IA de la fiche :
 * { summary, points_cles, keywords }, enregistrés dans data/documents/<id>-<slug>/lumi.json.
 *
 * Une seule analyse à la fois (file d'attente) ; ~30 s à 2 min par PDF.
 * Commande : claude -p "<consigne courte>" --output-format json --allowedTools Read, lancée dans le dossier
 * du document ; la consigne complète est écrite dans .lumi-consigne.md (évite les soucis de guillemets
 * et de retours à la ligne en ligne de commande sous Windows), supprimée après l'analyse.
 */
const fs   = require("fs");
const path = require("path");
const { spawn, execFile } = require("child_process");

/**
 * Claude Code à utiliser, dans l'ordre : variable LUMI_CLAUDE, copie embarquée par le SDK Python de
 * Compagnon V1 (celle qu'utilise déjà son agent, avec la même connexion), installations habituelles,
 * puis la commande « claude » du PATH.
 */
function findClaude() {
  if (process.env.LUMI_CLAUDE) return process.env.LUMI_CLAUDE;
  const home = process.env.USERPROFILE || process.env.HOME || "";
  const v1 = path.join(process.env.COMPAGNON_V1 || path.join(__dirname, "..", "Compagnon_V1"), ".venv");
  const candidates = [
    path.join(v1, "Lib", "site-packages", "claude_agent_sdk", "_bundled", "claude.exe"),   // Windows
    path.join(home, ".local", "bin", "claude.exe"),
    path.join(process.env.APPDATA || "", "npm", "claude.cmd"),
    path.join(home, ".local", "bin", "claude"),
  ];
  try {                                                                                    // Linux / macOS
    for (const py of fs.readdirSync(path.join(v1, "lib")))
      candidates.push(path.join(v1, "lib", py, "site-packages", "claude_agent_sdk", "_bundled", "claude"));
  } catch {}
  return candidates.find(c => c && fs.existsSync(c)) || "claude";
}
const CLAUDE = findClaude();

/**
 * Extraction du texte du PDF, page par page, avec PyMuPDF (installé dans le .venv de Compagnon V1).
 * Sans elle, Claude doit lire le PDF lui-même : sur un poste sans poppler (pdftoppm), son outil Read
 * échoue et l'analyse est refusée. Résultat dans document.txt (refait si le PDF est plus récent).
 */
function findPython() {
  if (process.env.LUMI_PYTHON) return process.env.LUMI_PYTHON;
  const v1 = path.join(process.env.COMPAGNON_V1 || path.join(__dirname, "..", "Compagnon_V1"), ".venv");
  return [path.join(v1, "Scripts", "python.exe"), path.join(v1, "bin", "python3"), path.join(v1, "bin", "python")]
    .find(c => fs.existsSync(c)) || null;
}
const PYTHON = findPython();
const EXTRACT = [
  "import sys, pymupdf",
  "doc = pymupdf.open(sys.argv[1])",
  "parts = ['=== Page %d / %d ===\\n%s' % (i, doc.page_count, p.get_text()) for i, p in enumerate(doc, 1)]",
  "open(sys.argv[2], 'w', encoding='utf-8').write('\\n'.join(parts))",
].join("\n");
function extractText(folder) {
  const pdf = path.join(folder, "document.pdf"), txt = path.join(folder, "document.txt");
  if (fs.existsSync(txt) && fs.statSync(txt).mtimeMs >= fs.statSync(pdf).mtimeMs) return Promise.resolve(txt);
  if (!PYTHON) return Promise.resolve(null);
  return new Promise(ok => execFile(PYTHON, ["-c", EXTRACT, pdf, txt], { windowsHide: true, timeout: 60000 }, err => {
    if (err) { console.warn(`[Lumi] extraction du texte impossible (${folder}) : ${err.message.split("\n")[0]}`); return ok(null); }
    // PDF scanné (presque pas de texte) : Claude devra lire le PDF lui-même
    const n = fs.readFileSync(txt, "utf8").replace(/=== Page .*===|\s/g, "").length;
    ok(n > 200 ? txt : null);
  }));
}
const MODEL  = process.env.LUMI_LLM_MODEL || "sonnet";
const TIMEOUT_MS = 5 * 60 * 1000;

const PROMPT = (types, src) => `Tu es Lumi, l'assistant de LumivaPDF. ${src === "txt"
  ? "Lis le fichier document.txt de ce dossier (outil Read, en entier) : c'est le texte du PDF, page par page. N'utilise aucun autre outil."
  : "Lis le fichier document.pdf de ce dossier (outil Read, toutes les pages)."}
puis rédige en français les champs de sa fiche, sans rien inventer : uniquement ce que dit le PDF.

Réponds UNIQUEMENT par un objet JSON valide, sans texte autour ni bloc de code.
Dans les textes, n'utilise jamais de guillemets droits (") : écris les citations et les noms entre « ».
{
  "title": "titre exact du document tel qu'il apparaît en couverture",
  "type": "le type de document qui convient le mieux, recopié exactement dans cette liste : ${types.map(t => `« ${t} »`).join(", ")} ; « À classer » si aucun ne convient",
  "summary": "2 ou 3 phrases (350 caractères au plus) : de quoi parle le document, pour qui, ce qu'on y trouve. La première phrase doit se suffire à elle-même.",
  "points_cles": ["4 à 6 phrases courtes : ce qu'un lecteur doit retenir (chiffres, conditions, diplômes, obligations…)"],
  "keywords": ["20 à 35 notions : métiers et leurs féminins, sigles (IDCC, ROME, RNCP…), diplômes, compétences, organismes, termes courants qu'un lecteur taperait"]
}`;

let queue = Promise.resolve();
const RETRY_RE = /illisible|pas rédigé/;
const jobs = new Map();   // dossier → { promise, waiters, cancelled, child } : une analyse partagée par dossier

/**
 * Analyse document.pdf du dossier ; résultat mis en cache dans lumi.json (refait si le PDF est plus récent).
 * signal (AbortSignal) : le demandeur abandonne. L'analyse est arrêtée (processus Claude tué, ou retirée
 * de la file) quand plus personne ne l'attend.
 */
function analysePdf(folder, { force = false, types = [], signal } = {}) {
  const pdf = path.join(folder, "document.pdf"), out = path.join(folder, "lumi.json");
  if (!fs.existsSync(pdf)) return Promise.reject(new Error("PDF absent : déposez-le à nouveau (Modifier › Remplacer le PDF)"));
  if (!force && !jobs.has(folder) && fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(pdf).mtimeMs) {
    try { return Promise.resolve(JSON.parse(fs.readFileSync(out, "utf8"))); } catch { /* cache illisible : on refait */ }
  }
  let job = jobs.get(folder);
  if (!job) {
    job = { waiters: 0, cancelled: false, child: null };
    job.promise = queue
      .then(() => extractText(folder))
      .then(txt => { job.src = txt ? "txt" : "pdf"; if (job.cancelled) throw new Error("analyse annulée"); return runClaude(folder, types, job); })
      // Réponse illisible (JSON mal formé, de temps en temps) : un second essai suffit en général
      .catch(e => { if (job.cancelled || !RETRY_RE.test(e.message)) throw e; console.warn(`[Lumi] ${e.message} : nouvel essai (${folder})`); return runClaude(folder, types, job); })
      .then(data => { fs.writeFileSync(out, JSON.stringify(data, null, 2), "utf8"); return data; })
      .finally(() => jobs.delete(folder));
    queue = job.promise.catch(() => {});   // une erreur ou une annulation ne bloque pas les analyses suivantes
    jobs.set(folder, job);
  }
  job.waiters++;
  return new Promise((ok, ko) => {
    let gone = false;
    job.promise.then(d => { if (!gone) ok(d); }, e => { if (!gone) ko(e); });
    if (signal) {
      const leave = () => {
        if (gone) return; gone = true;
        if (--job.waiters <= 0) cancelJob(job);
        ko(new Error("analyse annulée"));
      };
      if (signal.aborted) leave(); else signal.addEventListener("abort", leave, { once: true });
    }
  });
}

/** Arrête une analyse : retirée de la file, ou processus Claude tué (avec ses sous-processus sous Windows) */
function cancelJob(job) {
  job.cancelled = true;
  const c = job.child;
  if (!c || c.exitCode !== null) return;
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(c.pid), "/T", "/F"], { windowsHide: true }).on("error", () => {});
  else c.kill();
}

function runClaude(cwd, types, job = {}) {
  return new Promise((ok, ko) => {
    const consigne = path.join(cwd, ".lumi-consigne.md");
    fs.writeFileSync(consigne, PROMPT(types, job.src), "utf8");
    const cleanup = () => { try { fs.unlinkSync(consigne); } catch {} };
    const short = "Lis le fichier .lumi-consigne.md et applique-le exactement.";
    // Le shell n'est utile que pour une commande du PATH ou un .cmd sous Windows (il faut alors citer la consigne)
    const shell = process.platform === "win32" && (!path.isAbsolute(CLAUDE) || /\.cmd$/i.test(CLAUDE));
    const args = ["-p", shell ? `"${short}"` : short, "--output-format", "json", "--model", MODEL, "--allowedTools", "Read"];
    let child;
    try {
      child = spawn(shell && /\s/.test(CLAUDE) ? `"${CLAUDE}"` : CLAUDE, args, { cwd, shell, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) { cleanup(); return ko(new Error("Claude Code introuvable sur ce poste (commande « claude »)")); }
    job.child = child;
    let stdout = "", stderr = "";
    const timer = setTimeout(() => { child.kill(); ko(new Error("analyse trop longue (plus de 5 minutes)")); }, TIMEOUT_MS);
    child.stdout.on("data", d => stdout += d);
    child.stderr.on("data", d => stderr += d);
    child.on("error", () => { clearTimeout(timer); cleanup(); ko(new Error("Claude Code introuvable sur ce poste (commande « claude »)")); });
    // Analyse annulée : on libère la file dès la fin du processus, sans attendre la fermeture de ses flux
    child.on("exit", () => { if (job.cancelled) { clearTimeout(timer); cleanup(); ko(new Error("analyse annulée")); } });
    child.on("close", code => {
      clearTimeout(timer); cleanup();
      if (job.cancelled) return ko(new Error("analyse annulée"));
      if (code !== 0 && !stdout) {
        const msg = /not recognized|reconnu|introuvable|ENOENT|not found/i.test(stderr) ? "Claude Code introuvable sur ce poste : lancez une fois Compagnon V1 (start.bat) ou installez Claude Code"
          : /log ?in|logged|auth|credential|api key/i.test(stderr + stdout) ? "Claude Code n'est pas connecté : ouvrez un terminal, tapez « claude » et connectez-vous"
          : (stderr.trim() || stdout.trim() || `code ${code}`).slice(-300);
        return ko(new Error(msg));
      }
      try { const d = parseResult(stdout); if (d.type && !types.includes(d.type)) d.type = ""; ok(d); }
      catch (e) {
        // Réponse inexploitable : on la garde pour comprendre (data/…/lumi-erreur.txt)
        try { fs.writeFileSync(path.join(cwd, "lumi-erreur.txt"), `${new Date().toISOString()}\n${e.message}\n\n${stdout}\n\n--- stderr ---\n${stderr}`, "utf8"); } catch {}
        console.error(`[Lumi] analyse impossible (${cwd}) : ${e.message}`);
        ko(e);
      }
    });
  });
}

/** Sortie de « claude -p --output-format json » : { result: "<texte>" } ; le texte contient l'objet JSON demandé */
function parseResult(stdout) {
  let text = stdout;
  try { const j = JSON.parse(stdout); if (j.is_error) throw new Error(j.result || "erreur de Claude"); text = j.result || ""; }
  catch (e) { if (e.message && !/JSON/.test(e.message)) throw e; }
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b < a) {
    const why = text.trim().split("\n")[0].replace(/[*`]/g, "").slice(0, 200);
    throw new Error(why ? `Claude n'a pas rédigé l'analyse : « ${why} »` : "réponse de Claude vide");
  }
  let d;
  try { d = JSON.parse(text.slice(a, b + 1)); }
  catch { try { d = JSON.parse(repairQuotes(text.slice(a, b + 1))); } catch { throw new Error("réponse de Claude illisible"); } }
  const list = v => (Array.isArray(v) ? v : []).map(x => String(x).trim()).filter(Boolean);
  const data = { title: String(d.title || "").trim(), type: String(d.type || "").replace(/^[«"\s]+|[»"\s]+$/g, ""), summary: String(d.summary || "").trim(),
    points_cles: list(d.points_cles), keywords: list(d.keywords), generated: { by: `claude ${MODEL}`, at: new Date().toISOString() } };
  if (!data.summary) throw new Error("Claude n'a pas rédigé de résumé");
  return data;
}

/** Échappe les guillemets droits placés à l'intérieur d'une chaîne JSON (« CQP "Cuisinier" ») */
function repairQuotes(json) {
  let out = "", inStr = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (c === "\\" && inStr) { out += c + (json[++i] || ""); continue; }
    if (c === '"') {
      if (!inStr) { inStr = true; out += c; continue; }
      // fin de chaîne seulement si la suite est : ] } ou une virgule suivie d'une nouvelle valeur (" [ {)
      const rest = json.slice(i + 1);
      if (/^\s*($|[:\]}]|,\s*["\[{])/.test(rest)) { inStr = false; out += c; } else out += '\\"';
      continue;
    }
    out += c;
  }
  return out;
}

module.exports = { analysePdf, parseResult, repairQuotes, extractText, CLAUDE, PYTHON };
