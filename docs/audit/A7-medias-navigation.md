# A7 — Gestion des médias, dossiers et navigation

Audit du 23/12/2026, branche `refonte/audit-perf`, modifications non commitées comprises.
Méthode : lecture du code, comparaison base / disque en lecture seule, essais sur base jetable.
L'organisation qui en résulte est décrite dans [ARCHITECTURE.md](../ARCHITECTURE.md).

## Corrigé

| Id | Constat | Correction |
|---|---|---|
| A7-01 | **Haute.** Un montage désigne ses médias par leur chemin. Changer le titre ou le dossier d'un clip déplaçait le fichier sans prévenir le montage ; au rendu, le clip était sauté sans message. | `media_refs.py` met à jour les timelines |
| A7-02 | **Haute.** Supprimer une vidéo dont le clip « vidéo entière » n'était pas rendu effaçait la source, même partagée avec une autre fiche. | `deletion.py` garde une source partagée |
| A7-03 | **Moyenne.** `views.py` : 2 218 lignes, tous domaines mêlés ; des services importaient les vues. | `views/` et `urls/` par domaine, logique sortie des vues |
| A7-04 | **Moyenne.** Chemins disque recodés dans une douzaine de modules. | `storage.py` |
| A7-05 | **Basse.** Création de dossiers écrite trois fois, avec ou sans la casse : « Stories » et « STORIES » pouvaient coexister et partager un même dossier Windows. | `folders.ensure_folder` |
| A7-06 | **Basse.** Dossiers de découpe vides laissés après suppression. | `deletion.py` |
| A7-07 | **Moyenne.** Menu à plat de 7 entrées ; aucune entrée cohérente dans l'éditeur. | Sections, entrée active, titre d'onglet |
| A7-08 | **Moyenne.** Montages rendus visibles dans Clips, projets dans Montage. | Tout dans Montages (Projets / Rendus), ancien lien redirigé |
| A7-09 | **Moyenne.** Vidéos et Clips montrent les mêmes dossiers sans lien entre eux, et comptaient différemment (sous-dossiers exclus dans Vidéos). | Liens croisés, compteurs identiques |
| A7-10 | **Basse.** « Retour » d'une vidéo menait à la racine. | Retour au dossier de la vidéo |
| A7-11 | **Haute.** Un montage dont les médias ou le rendu ont disparu s'affichait « Rendu » (cas du nº 3 : 8 stories du 07/12 perdues), se rendait sans eux et ne pouvait plus être enregistré. | Médias manquants signalés (liste, éditeur), rendu refusé, bouton « Retirer du montage ». Les fichiers du nº 3 restent perdus |
| A7-12 | **Haute.** Supprimer un clip ou une vidéo utilisés dans un montage n'était pas bloqué. | `deletion.MediaInUse` : réponse 409, ou `in_use` / `montages` dans les actions groupées |

## À traiter

| Id | Constat | Proposition |
|---|---|---|
| A7-13 | **Moyenne.** `downloads_path`, `file_path`, `source_file`, `output_path` sont absolus : déplacer le projet casse tous les liens. | Chemins relatifs à `media/`, avec migration |
| A7-14 | **Moyenne.** `transcriptions/` : 298 Mo de `prepared-*.wav` recalculables sur 378 Mo. | Les supprimer en fin de tâche |
| A7-15 | **Moyenne.** Un même compte a deux dossiers : INSTAGRAM/`<compte>` et STORIES/`<compte>`. | À décider : un dossier par compte |
| A7-16 | **Moyenne.** `tasks.py` (1 768 lignes) mêle téléchargement, transcription, découpe et rendu. | Découper en gardant les noms de tâches Celery |
| A7-17 | **Moyenne.** « En cours » (menu) ne suit que la première page de vidéos : ni rendus, ni montages, ni synchronisations. | Un point d'API « activité » |
| A7-18 | **Basse.** Les stories n'ont pas de fiche : ni recherche, ni dossier, ni compteur au tableau de bord. | Modèle `Story` si le besoin se confirme |
| A7-19 | **Basse.** `GET transcriptions/` écrit en base (tâches orphelines). | Le faire au démarrage |
| A7-20 | **Basse.** `Scripts/MODULE1` et `MODULE2` ne sont pas utilisés par l'application. | Archiver |

## Vérifications

- 71 routes et 37 réponses `GET`, identiques avant et après sur la base réelle.
- 10 tests ajoutés. Sur les 5 premiers, 3 échouent sur l'ancien code (A7-01, A7-02, A7-06) ; les 5 autres couvrent A7-11 et A7-12.
- Sur base jetable : dossiers, clips, stories, rendu d'un clip et d'un montage, suppressions.
- Navigateur : toutes les pages du menu, éditeurs et redirection.
- Non testés : téléchargements YouTube / Instagram, envoi YouTube, transcription, worker Celery.
