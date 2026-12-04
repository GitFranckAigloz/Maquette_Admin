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
| GET | `/api/data/sync.json` | État de tous les documents (id, nom, fichier, thème, sous-thème, actif, taille/date du PDF, thèmes, sous-thèmes, `rev`) : la licence `akto` de Compagnon V1 le suit (`app/mirror.py` de V1, voir son CLAUDE.md). **La maquette est la référence des jeux d'essai** : créer, modifier ou supprimer un document ici le crée, modifie ou met de côté dans V1 (~20 s, V1 lancé) |
| POST | `/api/data/related` | `{doc}` → documents liés proposés par Lumi `{related: [{id, lien, force, raison}]}` (`lumi-lies.js`, ~5 s ; 502 si Claude ne répond pas) |

## Volets « Créer / Modifier un document »

En-tête clair (`.sidehead` : fond blanc, liseré violet en haut, icône `.sh-ico` devant le titre) pour se distinguer du bandeau Lumiva ; volet ouvert (`.scrim.on`) : bandeau `.top` à 30 % d'opacité. Dans « Créer un document », les réglages Compagnon Lumi, Indexer, Affichage PDF et Bibliothèque sont sous la vignette (`formToggles`, `.cover-opts`) ; dans « Modifier », ils restent dans les options.

## Bibliothèque des lecteurs

Champ `library` de `meta.json` (absent = oui) : le document est proposé, ou non, dans la Bibliothèque des lecteurs de Compagnon V1. Liste des documents : colonne « Bibliothèque » (bascule `data-librow`, triable, s'applique aux lignes cochées ; grisée sur « Non » pour un document inactif). Fiche « Modifier un document » : bascule « Bibliothèque » (`#libtog`) sous l'image, entre « Statut » et « Supprimer ». Formulaire « Créer un document » : champ « Bibliothèque » Oui / Non (`#flib`) en fin de formulaire (création simple et par lot). Envoyé dans `sync.json` (`library`) et repris par `app/mirror.py` de V1. Un document rendu inactif (fiche, menu de la ligne, actions groupées : `setActive`) sort aussi de la Bibliothèque (`library` faux, bascule grisée) ; réactivé, il y revient s'il y était avant (`libraryAvantInactif`).

## Alerte téléchargement

Champ `alertEmails` de `meta.json` (liste d'adresses ; **absent = le mail du propriétaire de la licence**, `LIC_MAIL` de `maquette.html` et de `server.js`, à garder identiques ; liste vide = personne à prévenir) : chaque adresse doit recevoir un mail quand un lecteur remplit la landing page du document pour le télécharger. Saisie en pastilles (`.kwed`, Entrée ou « + » ; plusieurs adresses séparées par espace, virgule ou point-virgule ; adresses mises en minuscules, doublons ignorés, adresse invalide laissée dans le champ avec un message ; `addMails`, `MAIL_RE`, `alertChips`) :
- par défaut (`alertsOf`) : un nouveau document et un document sans le champ affichent le propriétaire de la licence (pastille avec infobulle « Propriétaire de la licence »), qu'on peut retirer ;
- formulaire « Créer un document » (`#falertin`, `#addalert`, `data-delalert`), dans la colonne principale sous « XLSX de surcharge » ; création simple et par lot (`_mcBatchParams.alertEmails`) ;
- fiche « Modifier un document » (`data-alertadd`, `data-alertdel`), dans « Options » : enregistré tout de suite (`saveDoc`) et tracé dans l'historique (« Alerte téléchargement »).
Envoyé dans `sync.json` (`alertEmails`, adresses invalides filtrées). **L'envoi des mails n'est pas fait par la maquette** : c'est à Compagnon V1 (qui sert la landing page) de lire `alertEmails` dans `app/mirror.py` et d'écrire aux adresses à chaque formulaire rempli.

## Menu Outils

Le menu « ⚙ Outils » du bandeau (`.mq-tools`, `<details>`) reprend la liste des outils de LumivaPDF (sans action, comme le bandeau de Compagnon V1) puis « Gérer le cycle de vie des documents » (`#cfgCycle`, page `/admin/akto/cycle-de-vie` de V1 : classement des documents par ancienneté et suivi des mises à jour) et « Paramétrer le Compagnon », lien vers l'administration de la licence akto de Compagnon V1 (nouvel onglet ; `V1_ADMIN` : `/admin/akto/` du même serveur quand la page est relayée par V1 sur le 5001, sinon `http://<hôte>:5001/admin/akto/`). Fermé par un clic ailleurs ou Échap.

## Documents liés

`lumi-lies.js` : 1) présélection sans IA des 8 documents les plus proches — ressemblance TF-IDF (cosinus) sur nom ×3, notions ×2, thème, résumé et points importants, +1 pour un code ROME ou RNCP partagé (lu aussi dans `document.txt`) ; 2) `claude -p` (sans outil, `--json-schema`) ne garde que les candidats utiles au lecteur, 3 au plus, avec le type de lien (même métier, métier voisin, même branche, formation / prérequis, complémentaire, même famille de métiers), une force (1 à 3) et une raison. Une liste vide est une réponse valable. Les raisons sont enregistrées dans `relatedWhy` du `meta.json` (`{id: {lien, force, raison}}`, `keepWhy` retire celles des documents ôtés à la main) et affichées en pastille et en infobulle (`whyOf`, `relTip`, `.rel-lien`). Appelé par `lumiRelated` de `maquette.html` : formulaire de création (après les notions), réindexation, création multiple (notions communes tout de suite, puis Lumi en arrière-plan, `relateDocs`). Sans serveur ou si Claude échoue : repli sur `suggestRelated` (notions communes pondérées par leur rareté), sans raison. `import-v1.js` garde l'ancien calcul.

Choix de l'administrateur et cycle de vie (`maquette.html`) :
- **Choix manuels** (`toggleRelated`, fenêtre « Gérer les documents liés » et ✕ des pastilles) : un document ajouté à la main va dans `relatedManual`, un document retiré dans `relatedNo`. Quand Lumi recalcule (formulaire, réindexation, PDF remplacé, création multiple), `mergeRelated` garde d'abord les liens manuels, écarte les refusés et complète avec les propositions de Lumi jusqu'à 3 (`MAX_REL`).
- **Liens dans l'autre sens** (`refreshBacklinks`) : après la création, la réindexation ou un lien ajouté à la main, chaque document cité qui ne cite pas encore le document est réévalué par Claude en arrière-plan (`queueRelate`, un à la fois, ~5 s chacun, trace « Documents liés » dans l'historique). Claude décide s'il le garde. Sans Claude, les autres documents ne sont pas touchés.
- **Suppression** : `DELETE /api/data/documents/:id` retire l'identifiant des `related`, `relatedManual`, `relatedNo` et `relatedWhy` de tous les `meta.json` ; la page fait de même en mémoire (`unlinkDeleted`) et réévalue en arrière-plan les documents qui ont perdu un lien.

## Thèmes et sous-thèmes

Chaque document a un thème (`type`, liste `TYPES` de `maquette.html`) et un sous-thème facultatif (`sub` du `meta.json`, vide = sans sous-thème). Les sous-thèmes de chaque thème sont dans `data/subtypes.json` (`{thème: [sous-thèmes]}`, API `GET`/`PUT /api/data/subtypes.json` ; sans serveur, `localStorage` puis les valeurs `SUBTYPES` de la page), plus ceux déjà portés par un document (`subsOf`).

- **Menu de gauche**, sans accordéon : au survol d'un thème (ou au clavier), une fenêtre s'ouvre à sa droite avec ses sous-thèmes et leur nombre, et « Sans sous-thème » s'il en reste (`.flyout`, position fixe calculée par `placeFlyout`, car le menu défile ; délais : ouverture quand la souris s'arrête 120 ms sur un thème, passage à un autre thème seulement si elle s'y arrête 300 ms — traverser un thème pour rejoindre la fenêtre ne la change pas —, fermeture 400 ms après la sortie, `flyShow` / `flyHide` ; `.types` a un `z-index` pour passer au-dessus du tableau). Un clic filtre (`sub`, `"*"` = tous) ; le sous-thème choisi s'affiche sous le nom du thème. Le tableau affiche « › sous-thème » sous le thème. En tête du menu, champ de recherche dans l'arbre (`#typesq`, `.tsearch`), comme dans les listes de choix du thème : sans accents ni majuscules (`fold`, `hl`), thèmes qui correspondent (sous-thèmes au survol) puis groupe « Sous-thèmes » avec les sous-thèmes trouvés en lignes « Thème › Sous-thème » cliquables (`.subhit`) ; « Tous les documents » toujours affiché ; Entrée choisit le premier résultat, flèches pour passer du champ aux résultats, Échap vide le champ. Même recherche dans les arbres de Compagnon V1 (administration `#dtQ`, Bibliothèque `#cp-lib-tq`).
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
