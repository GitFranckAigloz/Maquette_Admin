# CLAUDE.md — Maquette_Admin

Maquette HTML autonome de l'interface d'administration de **LumivaPDF** (liste des documents, volet de fiche, actions groupées, etc.). Sert à prototyper l'UX avant intégration dans Compagnon V1.

Le projet est en français : garder textes, accents et messages en français.

## Lancer le projet

```bat
start.bat        ← double-clic sous Windows
```

Ouvre automatiquement http://127.0.0.1:5050 dans le navigateur.  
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
        └── <id>/
            └── meta.json  ← fiche complète d'un document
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

## Relation avec Compagnon V1

Cette maquette est **indépendante** de Compagnon V1 (port 5001). Les deux peuvent tourner en même temps. Les données (`data/`) sont propres à Maquette_Admin et ne sont pas partagées avec V0/V1.

## Pas de tests, pas de linter

Vérifier manuellement dans le navigateur. La console JS affiche le mode de données (`[DB] serveur` ou `[DB] localStorage` ou `[DB] seeds`).
