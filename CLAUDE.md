# CLAUDE.md — Maquette_Admin

Maquette HTML autonome de l'interface d'administration de **LumivaPDF** (liste des documents, volet de fiche, actions groupées, etc.). Sert à prototyper l'UX avant intégration dans Compagnon V1.

Le projet est en français : garder textes, accents et messages en français.

## Lancer le projet

```bat
start.bat        ← double-clic sous Windows
```

Ouvre automatiquement http://127.0.0.1:5050 dans le navigateur. Avec Node 20 ou plus, le serveur tourne en `node --watch` : il redémarre tout seul quand `server.js`, `lumi-v1.js` ou `lumi-ia.js` changent.  
Le serveur Node.js (`server.js`) sert `maquette.html` **et** expose l'API REST sur `/api/data/`.

Prérequis : Node.js installé (`node --version`).  
Si absent : `winget install -e --id OpenJS.NodeJS.LTS`, puis fermer/rouvrir le terminal.

## Architecture

```
Maquette_Admin/
├── CLAUDE.md          ← ce fichier
├── maquette.html      ← UI complète (CSS + JS inline, type="module")
├── server.js          ← serveur Node.js léger (port 5050)
├── start.bat          ← lanceur Windows
└── data/              ← "base de données" fichiers (source de vérité)
    ├── types.json     ← liste des types de documents
    └── documents/
        ├── index.json ← index léger {id, name} de tous les documents
        └── <id>-<slug>/
            ├── meta.json     ← fiche complète d'un document
            └── document.pdf  ← PDF d'origine (déposé à la création ou copié de V1 par import-v1.js)
```

**Les fichiers JSON font foi.** `server.js` les lit et les écrit ; `maquette.html` les charge via `fetch` au démarrage.

## API REST (server.js → port 5050)

| Méthode | URL | Action |
|---------|-----|--------|
| GET | `/api/data/types.json` | Liste des types |
| PUT | `/api/data/types.json` | Remplace la liste |
| GET | `/api/data/documents/index.json` | Index léger |
| GET | `/api/data/documents/:id/meta.json` | Fiche d'un document |
| PUT | `/api/data/documents/:id/meta.json` | Sauvegarde une fiche |
| POST | `/api/data/documents` | Crée un document (auto-id) |
| DELETE | `/api/data/documents/:id` | Supprime un dossier |
| PUT | `/api/data/documents/:id/document.pdf` | Range le PDF déposé (corps binaire, 200 Mo max, refusé si ce n'est pas un PDF) |
| GET | `/api/data/documents/:id/document.pdf` | Renvoie ce PDF |
| POST | `/api/data/documents/:id/analyse` | Champs IA : analyse de V1 si elle existe, sinon Claude lit `document.pdf` (`lumi-ia.js`, résultat en cache dans `lumi.json`) ; `{force:true}` refait l'analyse |
| GET | `/api/data/lumi-data?file=<pdf>` | Champs IA du PDF lus dans Compagnon V1 (404 si absent) |

## Thèmes et sous-thèmes

Chaque document a un thème (`type`, liste `TYPES` de `maquette.html`) et un sous-thème facultatif (`sub` du `meta.json`, vide = sans sous-thème). Les sous-thèmes de chaque thème sont dans `data/subtypes.json` (`{thème: [sous-thèmes]}`, API `GET`/`PUT /api/data/subtypes.json` ; sans serveur, `localStorage` puis les valeurs `SUBTYPES` de la page), plus ceux déjà portés par un document (`subsOf`).

- **Menu de gauche**, sans accordéon : au survol d'un thème (ou au clavier), une fenêtre s'ouvre à sa droite avec ses sous-thèmes et leur nombre, et « Sans sous-thème » s'il en reste (`.flyout`, position fixe calculée par `placeFlyout`, car le menu défile ; délais : ouverture quand la souris s'arrête 120 ms sur un thème, passage à un autre thème seulement si elle s'y arrête 300 ms — traverser un thème pour rejoindre la fenêtre ne la change pas —, fermeture 400 ms après la sortie, `flyShow` / `flyHide` ; `.types` a un `z-index` pour passer au-dessus du tableau). Un clic filtre (`sub`, `"*"` = tous) ; le sous-thème choisi s'affiche sous le nom du thème. Le tableau affiche « › sous-thème » sous le thème.
- **Saisie** : les listes de thèmes sont hiérarchiques, chaque thème suivi de ses sous-thèmes en retrait (`themeEntries`, valeur « thème␟sous-thème », `tsKey` / `tsSplit`) : liste du tableau (`openTypeDrop`), fiche « Modifier un document » et formulaire de création (`typeCombo`, dont le bouton affiche « Thème › Sous-thème »). Choisir un thème seul retire le sous-thème ; `setTheme` enregistre et trace dans l'historique. Pas de création de sous-thème dans la maquette : la liste vient de `data/subtypes.json`.
- Changer de thème (liste du tableau, fiche, action groupée) retire un sous-thème qui n'existe pas dans le nouveau thème (`fixSub`).

## Structure d'un `meta.json`

```json
{
  "id": 1,
  "name": "Accord de branche – Cafétérias 2024",
  "type": "Cafétérias",
  "category": "CCN",
  "active": true,
  "pages": 48,
  "file": "CCN-Cafeterias-accord-branche-2024.pdf",
  "lumi": "ok",
  "anom": 0,
  "points": "",
  "keywords": [],
  "related": [3, 8]
}
```

Valeurs de `lumi` : `"ok"` | `"draft"` | `"warn"` | `"off"`.

## Mode dégradé (sans serveur)

Si le serveur n'est pas démarré et que `maquette.html` est ouvert directement (`file://`), l'application se rabat automatiquement sur `localStorage` (données perdues à la fermeture du navigateur). Un message dans la console indique le mode actif.

## Modifier les données

Éditer directement les fichiers JSON dans `data/` : le serveur les relit à chaque requête, pas besoin de redémarrer.

Pour ajouter un type : modifier `data/types.json`.  
Pour ajouter un document à la main : créer `data/documents/<id>/meta.json` puis lancer `node -e "require('./server.js')"` ou redémarrer le serveur (il reconstruit `index.json` au démarrage).

## Champs IA venant de Compagnon V1

Les résumés, points importants et notions ne sont pas générés par la maquette : ils sont lus dans l'en-tête des `document.md` rédigés par Claude dans `../Compagnon_V1/data/licences/<licence>/documents/<slug>/` (chemin surchargeable par la variable `COMPAGNON_V1`), via `lumi-v1.js`. Un `document.md` au statut `brut` est ignoré.

- **Création d'un document** : au dépôt d'un PDF, `maquette.html` appelle `/api/data/lumi-data` et anime le remplissage (résumé coupé à 255 caractères à la dernière phrase, points importants, notions, documents liés, type et pages). PDF inconnu de V1 : champs laissés vides.
- **PDF déposés** : `maquette.html` garde les fichiers choisis ou glissés (`PDF_FILES`) et les envoie au serveur après la création du document (`uploadPdf`), y compris en création multiple et au remplacement du PDF dans « Modifier ». Ils servent à rédiger l'analyse des PDF inconnus de V1.
- **PDF inconnus de V1** : `lumi-ia.js` lance `claude -p` (Claude Code du poste, comme l'agent de V1 ; modèle `LUMI_LLM_MODEL`, défaut `sonnet`) dans le dossier du document, avec la consigne écrite dans `.lumi-consigne.md` ; une analyse à la fois, 30 s à 2 min. Déclenchée après la création (si Lumi n'a rien trouvé dans V1) et par « Réindexer » (fiche ou action groupée), avec une barre d'état en bas de l'écran.
- **Import en masse** : `node import-v1.js [licence]` (défaut `akto`) ajoute tous les documents analysés de la licence, champs IA remplis et documents liés calculés ; un PDF déjà présent n'est pas réimporté.

## Relation avec Compagnon V1

Cette maquette est **indépendante** de Compagnon V1 (port 5001). Les deux peuvent tourner en même temps. **Même port** : `start.bat` de Compagnon V1 lance aussi ce serveur et Compagnon V1 le relaie sur http://127.0.0.1:5001/maquette-admin/ (`app/maquette.py` de V1). Le serveur continue d'écouter sur le 5050 ; `maquette.html` appelle l'API par une adresse relative à la page (`DB_BASE`), à garder ainsi : aucune adresse en `http://127.0.0.1:5050/…` ni en `/…` absolu dans la page, sinon elle ne marche plus derrière le relais. Les données (`data/`) sont propres à Maquette_Admin et ne sont pas partagées avec V0/V1.

## Pas de tests, pas de linter

Vérifier manuellement dans le navigateur. La console JS affiche le mode de données (`[DB] serveur` ou `[DB] localStorage` ou `[DB] seeds`).
