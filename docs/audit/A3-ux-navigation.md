# A3 — Audit UX et navigation

- **Périmètre** : `frontend/src/` (App, pages, components, api) et, côté serveur, `backend/apps/videos/urls.py`, `views.py`, plus les portions de `tasks.py` et `serializers.py` qui déterminent ce que l'interface peut afficher.
- **Méthode** : lecture du code uniquement (branche `refonte/audit-perf`). Aucun serveur lancé, aucun traitement exécuté. Les comportements décrits sont donc déduits du code ; ceux qui dépendent de l'environnement (présence ou non de Redis/Celery) sont signalés « à confirmer à l'exécution ».
- **Objectifs utilisateur servant de grille** : moins de clics, passage fluide d'une page à l'autre, meilleur suivi des traitements longs (portable CPU sans GPU, traitements de plusieurs minutes).

Sévérités : **Critique** (le parcours échoue ou l'interface ment), **Haute** (friction forte à chaque utilisation), **Moyenne**, **Basse**. Effort : **S** (< 0,5 j), **M** (0,5 à 2 j), **L** (> 2 j).

---

## 0. Synthèse

1. Le parcours principal « URL → clips verticaux téléchargés » coûte **5 clics + 1 rechargement manuel + 1 clic par clip** (10 clics pour 5 clips) et produit des clips **sans sous-titres**. Obtenir des sous-titres impose un détour par deux autres pages : **16 clics, 4 changements de page, 3 attentes** pour 5 clips.
2. Le suivi de progression est en grande partie fictif : pourcentages codés en dur par étape, barre figée à 5 % pendant tout le pipeline en mode sans broker, message « Pipeline terminé — 100 % » affiché dès la fin de la découpe alors que le rendu n'a pas commencé.
3. La page détail ne se rafraîchit pas à la fin d'un traitement : les clips n'apparaissent qu'après F5 ou un changement d'onglet.
4. L'éditeur de sous-titres est isolé (accessible seulement depuis la page Clips après sélection d'une vidéo), ne permet pas de modifier le texte des sous-titres, duplique les clips à chaque application, et son aperçu « Live Preview » est une simulation CSS qui ne correspond pas au rendu ffmpeg.
5. Aucun état n'est persisté ni reflété dans l'URL : sélection de vidéo, réglages, suivi de téléchargement et suivi de rendu sont perdus à chaque navigation.

---

## 1. Parcours détaillés (état actuel)

### 1.1 Parcours P1 — « coller une URL → obtenir des clips verticaux exportés »

Hypothèses : départ sur `/` (Dashboard), URL dans le presse-papiers, 5 clips, tout se passe bien.

| # | Action | Type | Page | Référence code |
|---|--------|------|------|----------------|
| 1 | Clic « Ajouter une vidéo » | clic 1 | `/` | `pages/Dashboard.jsx:85-91` (seul point d'entrée, voir A3-08) |
| 2 | Clic dans le champ URL (pas d'`autoFocus`), Ctrl+V | clic 2 | modale | `components/AddVideoModal.jsx:70-77` |
| 3 | Clic « Ajouter » (ou Entrée) | clic 3 | modale | `AddVideoModal.jsx:76`, `:142-146` |
| 4 | **Attente 1** : téléchargement, modale de progression (polling 1 s) | attente | modale | `components/DownloadProgressModal.jsx:34-35` |
| 5 | La modale se ferme seule 1,5 s après la fin, sans proposer de suite | — | `/` | `DownloadProgressModal.jsx:21-24`, `Dashboard.jsx:72-75` |
| 6 | Clic sur la vidéo dans « Dernières vidéos » | clic 4, **changement de page 1** | `/videos/:id` | `Dashboard.jsx:149-153` |
| 7 | Clic « Lancer tout » | clic 5 | `/videos/:id` | `pages/VideoDetail.jsx:274-281` |
| 8 | **Attente 2** : transcription + analyse + découpe + rendu, environ 21 min mesurées pour une vidéo de 11 min (dont ≈ 17 min de transcription) ; barre peu fiable (A3-02, A3-03) | attente | `/videos/:id` | `VideoDetail.jsx:98-102`, `:216` |
| 9 | Les clips n'apparaissent pas : F5 ou changement d'onglet | rechargement | `/videos/:id` | `VideoDetail.jsx:69-72`, `:110-114` (A3-01) |
| 10 | Défilement jusqu'à « Clips générés » (sous le lecteur, la progression, les actions et les moments) | scroll | `/videos/:id` | `VideoDetail.jsx:443-471` |
| 11 | Clic « Télécharger » sur chaque clip, chacun ouvre un nouvel onglet | clics 6 à 10 | `/videos/:id` | `VideoDetail.jsx:464`, `components/ClipCard.jsx:77-83` |

**Total P1 (sans sous-titres) : 10 clics (5 + N), 1 rechargement manuel, 1 changement de page, 2 attentes.**

Les clips obtenus à ce stade sont verticaux mais **sans sous-titres ni titre incrusté** : le rendu du pipeline appelle `render_vertical_task` sans `clip_edit_id` (`backend/apps/videos/tasks.py:1148`), donc `edit_settings` vaut `None` (`tasks.py:889-890`) et aucun fichier de sous-titres n'est construit.

Pour obtenir des clips **sous-titrés** (objectif du produit), il faut poursuivre :

| # | Action | Type | Page | Référence code |
|---|--------|------|------|----------------|
| 12 | Clic « Clips » dans la barre de navigation (aucun lien vers l'éditeur depuis la page vidéo) | clic, **changement de page 2** | `/clips` | `components/Navbar.jsx:18` |
| 13 | Ouvrir la liste « Vidéo source » | clic | `/clips` | `pages/Clips.jsx:141-152` |
| 14 | Choisir la vidéo | clic | `/clips` | `Clips.jsx:144` |
| 15 | Clic « Éditer » | clic, **changement de page 3** | `/videos/:videoId/clips/batch-editor` | `Clips.jsx:231-239` |
| 16 | Réglages éventuels, puis clic « Appliquer aux 5 clips » | clic | éditeur | `pages/BatchClipEditor.jsx:231-234` |
| 17 | **Attente 3** : re-rendu, barre par paliers de 1/N (polling 1,5 s) | attente | éditeur | `BatchClipEditor.jsx:149-166` |
| 18 | Clic « Retour » (mène à la page vidéo, pas à la page Clips d'où l'on vient) | clic, **changement de page 4** | `/videos/:id` | `BatchClipEditor.jsx:204-207` |
| 19 | Défilement, repérage des nouveaux clips parmi les doublons (A3-06), 5 téléchargements | 5 clics | `/videos/:id` | `backend/apps/videos/views.py:586-602` |

**Total P1 avec sous-titres : 16 clics pour 5 clips (11 + N), 1 rechargement manuel, 4 changements de page, 3 attentes.**

Réserve importante (A3-05) : d'après le code, si les clips ont déjà été rendus par « Lancer tout », l'étape 16 ne ré-encode rien. Le seul chemin qui applique réellement les sous-titres consiste à lancer séparément « Transcrire », « Analyser », « Découper » (3 clics et 3 attentes au lieu d'un) puis à passer par l'éditeur.

### 1.2 Parcours P2 — « retoucher les sous-titres / le titre d'un clip et le re-rendre »

Départ sur `/`.

| # | Action | Type | Référence code |
|---|--------|------|----------------|
| 1 | Clic « Clips » | clic 1, changement de page 1 | `Navbar.jsx:18` |
| 2-3 | Ouvrir la liste, choisir la vidéo | clics 2-3 | `Clips.jsx:141-152` |
| 4 | Clic « Éditer » | clic 4, changement de page 2 | `Clips.jsx:231-239` |
| 5 | Clic « Sélection » (le mode par défaut est « Tous les clips ») | clic 5 | `BatchClipEditor.jsx:44`, `:250` |
| 6 | Clic « Aucun » (tous les clips sont pré-sélectionnés) | clic 6 | `BatchClipEditor.jsx:62-63`, `:381` |
| 7 | Clic sur le clip visé | clic 7 | `BatchClipEditor.jsx:386` |
| 8 | Clic dans le champ « Texte » du titre, saisie | clic 8 | `BatchClipEditor.jsx:281` |
| 9 | Clic « Appliquer aux 1 clip » | clic 9 | `BatchClipEditor.jsx:231-234` |
| 10 | Attente du rendu | attente | `BatchClipEditor.jsx:149-166` |
| 11 | Clic « Retour » | clic 10, changement de page 3 | `BatchClipEditor.jsx:204` |
| 12 | Défilement, clic « Télécharger » | clic 11 | `VideoDetail.jsx:464` |

**Total P2 : 11 clics, 3 changements de page, 1 attente.** Limites fonctionnelles constatées dans le code :

- Le **texte des sous-titres n'est modifiable nulle part** : l'éditeur ne règle que style, taille, position et couleurs (`BatchClipEditor.jsx:264-268`) ; le texte vient du fichier `transcript.vtt` (`tasks.py:595-660`).
- Le « titre » est un texte incrusté unique, pré-rempli avec le **titre de la vidéo source** et non le titre IA du clip (`BatchClipEditor.jsx:65`, `:79-81`).
- Le titre, la description et les hashtags IA ne sont pas modifiables : `updateClip` existe (`api/clips.js:5`) mais n'est appelé par aucun composant.
- Le re-rendu crée un **nouveau clip** au lieu de remplacer l'ancien (`BatchClipEditor.jsx:138` envoie `create_new: true`).

### 1.3 Parcours P3 — « retrouver et télécharger un clip rendu »

| Variante | Étapes | Clics |
|----------|--------|-------|
| Par la page Clips | « Clips » (`Navbar.jsx:18`) → ouvrir la liste → choisir la vidéo (`Clips.jsx:141-152`) → « Télécharger » (`ClipCard.jsx:77-83`) | **4 clics**, 1 changement de page, 1 nouvel onglet |
| Par la page Vidéos | « Vidéos » → « Ouvrir » (`pages/Videos.jsx:116-122`) → défilement → « Télécharger » | **3 clics**, 2 changements de page, défilement long |

Il faut se souvenir de quelle vidéo vient le clip : la « Bibliothèque de clips » n'affiche rien tant qu'aucune vidéo n'est choisie (`Clips.jsx:243-252`). Aucune recherche, aucun filtre par statut, aucun tri par date.

---

## 2. Constats

### 2.1 Feedback de progression et suivi des traitements longs

#### A3-01 — La page vidéo ne se rafraîchit pas quand le traitement se termine
- **Où** : `pages/VideoDetail.jsx:69-72` (requête `video` sans `refetchInterval`), `:98-102` (polling du statut conditionné à `video?.status === 'processing'`), `:104-114` (moments et clips sans polling).
- **Sévérité** : Critique.
- **Constat** : seul `/videos/:id/status/` est interrogé toutes les 3 s. L'objet `video` (compteurs, `status`) et les listes de moments et de clips ne sont rechargés qu'après une mutation (`refreshAll`, `:116-125`), c'est-à-dire au moment où le serveur répond 202, pas à la fin du traitement. Conséquences : (a) à la fin du pipeline, « Clips générés » reste vide et les compteurs restent à 0 ; (b) comme `video.status` reste `processing` dans le cache, le polling du statut ne s'arrête jamais ; (c) si la vidéo est en `downloading`, aucun polling ne démarre. Seul le rafraîchissement implicite de react-query au retour de focus de la fenêtre (comportement par défaut, `main.jsx:8`) masque le problème.
- **Impact** : après plusieurs minutes d'attente, l'utilisateur voit « 100 % » mais aucun clip ; il doit deviner qu'il faut recharger.
- **Correctif** : piloter le polling par le statut renvoyé par `/status/` (`refetchInterval: (q) => enCours(q.state.data) ? 3000 : false`) et, à chaque transition (changement de `current_step` ou passage à un état terminal), invalider `['video', id]`, `['video','moments',id]`, `['video','clips',id]`. Inclure `downloading` et `pending` dans les états actifs.
- **Effort** : S.

#### A3-02 — Pourcentages codés en dur, sans rapport avec l'avancement réel
- **Où** : `backend/apps/videos/views.py:66-74` (`STEP_PROGRESS` : 15/35/55/75/90/98/5), `:342`, `:373` (fin d'étape = valeur + 20), `:496-514` (20/35/55/75/85/100) ; affichage `VideoDetail.jsx:216`, `:327-335`.
- **Sévérité** : Haute.
- **Constat** : le pourcentage affiché est une constante associée à l'étape. La seule progression mesurée est celle du téléchargement (hook yt-dlp, `tasks.py:330-341`), mais `VideoStatusView` lit d'abord `metadata.current_progress` (`views.py:246`), donc la constante l'emporte dès qu'une étape a été lancée manuellement. La transcription Whisper et le rendu ffmpeg, étapes les plus longues sur CPU, n'émettent aucune progression : ni segments traités, ni « clip 2/5 », ni temps écoulé, ni estimation.
- **Durées réelles** (mesures communiquées par le coordinateur de l'audit, vidéo de 11 min sur le portable CPU) : transcription ≈ 17 min, découpe ≈ 1,5 min, rendu ≈ 2,5 min pour 5 clips, total ≈ 21 min. La transcription représente donc environ 80 % de l'attente, et c'est précisément l'étape qui n'émet aucune progression : la barre reste sur une valeur fixe (35 % en étape manuelle, 5 % via « Lancer tout », voir A3-03) pendant environ 17 minutes. Les constantes de `STEP_PROGRESS` supposent des étapes de poids comparables (pas de 20 points), sans rapport avec cette répartition.
- **Impact** : la barre reste immobile pendant un quart d'heure ; impossible de distinguer un traitement lent d'un traitement bloqué.
- **Correctif** : faire écrire une progression réelle par les tâches (transcription : temps audio traité / durée totale ; découpe et rendu : `i/N` clips, plus `out_time` de ffmpeg via `-progress`), exposer `step_index`, `step_count`, `step_progress`, `started_at` dans `/status/`, et afficher « Étape 2/5 — Transcription 41 % — 3 min 12 écoulées ».
- **Effort** : M.

#### A3-03 — « Lancer tout » : barre figée à 5 % et étape 1 active pendant tout le pipeline (mode sans broker)
- **Où** : `VideoDetail.jsx:276` (appelle l'étape `pipeline`), `:33-41` (`STEP_INDEX.pipeline = 0`) ; `views.py:339-345` (étape `pipeline`, progression 5) ; `tasks.py:1185-1205` (enchaînement en ligne sans mise à jour de `current_step`).
- **Sévérité** : Critique.
- **Constat** : le frontend passe par `VideoStepActionView`, pas par `VideoPipelineView` (`triggerPipeline`, `api/videos.js:19`, n'est appelé nulle part) qui, elle, met à jour l'étape et la progression à chaque étape (`views.py:203-225`). En mode fil d'exécution (broker indisponible), `full_pipeline_task` enchaîne les tâches sans toucher à `metadata.current_step` ni `current_progress`. Le statut renvoie donc `current_step: 'pipeline'`, `progress: 5`, message « Exécution de l'étape: pipeline » du début à la fin, et le fil d'étapes (`PipelineSteps`) reste sur « Download ». À confirmer à l'exécution pour le mode avec broker, où `current_step` reste aussi `pipeline`.
- **Impact** : pour l'action principale de l'application, le suivi est nul pendant toute la durée du traitement.
- **Correctif** : faire porter la mise à jour d'étape et de progression par les tâches elles-mêmes (ou par `full_pipeline_task`), de sorte que les deux modes d'exécution rapportent la même chose ; supprimer la route redondante.
- **Effort** : M.

#### A3-04 — Statuts trompeurs : « Pipeline terminé — 100 % » avant le rendu, bouton « Arrêter » qui disparaît
- **Où** : `views.py:276-280` (tous les clips en `rendered` ou `done` ⇒ 100 %, « Pipeline terminé ») ; `tasks.py:840` (un clip découpé reçoit le statut `done`), `:534` (fin de transcription ⇒ vidéo `downloaded`), `:862` (fin de découpe ⇒ vidéo `done`) ; `VideoDetail.jsx:217` (`isProcessRunning`), `:282-291` ; `views.py:471-472` (annulation refusée hors `pending/downloading/processing`).
- **Sévérité** : Critique.
- **Constat** : (a) juste après la découpe, tous les clips sont `done` alors qu'ils sont encore horizontaux et non rendus : `/status/` renvoie 100 % et « Pipeline terminé ». (b) Les tâches réécrivent `video.status` en cours de route (`downloaded` après la transcription, `done` après la découpe) ; pendant toute la phase de rendu la vidéo est donc `done`, `isProcessRunning` devient faux, le bouton « Arrêter » disparaît, « Lancer tout » et les boutons d'étape redeviennent cliquables (double lancement possible), et l'API d'annulation répondrait 400. (c) Le statut `done` d'un clip désigne à la fois « découpé, pas encore rendu » (`tasks.py:840`) et « rendu puis métadonnées générées » (`tasks.py:1087`).
- **Impact** : l'utilisateur croit le traitement fini, télécharge des clips horizontaux non rendus, ou relance un pipeline par-dessus celui en cours ; il ne peut pas annuler la phase la plus longue.
- **Correctif** : séparer l'état d'exécution (`run_state` : idle/running/cancelling/error + étape) de l'état des données ; ne déclarer « terminé » que lorsque le fil du pipeline le dit ; introduire des statuts de clip distincts (`cut`, `rendering`, `rendered`, `ready`).
- **Effort** : M.

#### A3-05 — L'éditeur annonce « Appliqué avec succès » sans vérifier le résultat, et le re-rendu d'un clip déjà rendu est sauté
- **Où** : `BatchClipEditor.jsx:139-140` (succès affiché dès la réponse du PATCH, `res.data.errors` jamais lu), `:216-221` ; `views.py:586-602` (duplication du clip avec le même `file_path`), `:614-617` (`apply_async` sans test `broker_is_available()`), `:620-623` ; `tasks.py:937-944` (« already rendered … skipping re-encode »).
- **Sévérité** : Critique.
- **Constat** : (a) le bandeau vert s'affiche quand la demande est acceptée, pas quand le rendu est fini, et même si le serveur renvoie des erreurs. (b) Le nouveau clip hérite du `file_path` de l'original ; si celui-ci a déjà été rendu (cas normal après « Lancer tout » ou « Générer les clips »), le fichier source se trouve dans le dossier de sortie et la tâche marque le clip `rendered` sans ré-encoder : les réglages ne sont pas appliqués, la barre atteint 100 %. (c) Cette vue est la seule à ne pas prévoir de repli sans broker : si Redis est absent, l'appel échoue (à confirmer à l'exécution), l'erreur part dans `errors`, et un clip fantôme `processing` reste en base. (d) Supprimer ensuite un doublon efface le fichier partagé avec l'original (`views.py:400-407`).
- **Impact** : l'utilisateur règle ses sous-titres, voit « succès », télécharge un clip identique à l'ancien.
- **Correctif** : côté interface, n'afficher le succès qu'à la fin du polling, afficher `errors`, afficher un état « en file / en cours / terminé / échec » par clip. Côté serveur, conserver le chemin du clip découpé d'origine comme source du re-rendu, et appliquer le même repli sans broker que les autres vues.
- **Effort** : M.

#### A3-06 — Chaque application de réglages duplique les clips
- **Où** : `BatchClipEditor.jsx:138` (`create_new: true` en dur), `views.py:586-602` ; `tasks.py:822` (chaque découpe crée aussi de nouveaux clips).
- **Sévérité** : Haute.
- **Constat** : chaque clic sur « Appliquer » ajoute N clips ; les cartes affichent le même titre IA (`ClipCard.jsx:59-61`) et aucun indice de version ni de date. Relancer « Découper » ou « Générer les clips » ajoute également des clips sans remplacer les précédents.
- **Impact** : après trois essais de style sur 5 clips, la bibliothèque contient 20 cartes indiscernables.
- **Correctif** : re-rendre en place par défaut (avec une option « conserver l'ancien »), ou regrouper les versions sous une même carte avec horodatage et réglages appliqués.
- **Effort** : M.

#### A3-07 — Le polling de l'éditeur ne s'arrête ni au démontage ni en cas d'échec
- **Où** : `BatchClipEditor.jsx:149-166`.
- **Sévérité** : Haute.
- **Constat** : le `setInterval` (1,5 s) est créé dans le gestionnaire de clic, sans nettoyage : il continue après avoir quitté la page. Il ne s'arrête que si tous les clips cibles sont `rendered` ou `done` ; un rendu en erreur (`tasks.py:1042`) le fait tourner indéfiniment avec une barre figée, sans message. Chaque tour recharge tous les clips avec leurs segments (`serializers.py:97-104`). Cliquer deux fois sur « Appliquer » crée deux intervalles et deux séries de doublons.
- **Impact** : charge CPU inutile sur une machine déjà saturée par ffmpeg, et échec de rendu invisible.
- **Correctif** : passer par `useQuery` avec `refetchInterval` conditionnel (arrêt sur `error`), intervalle de 3 à 5 s, bouton désactivé tant qu'un lot est en cours, message d'erreur par clip.
- **Effort** : S.

#### A3-08 — Suivi de téléchargement enfermé dans une modale non restaurable
- **Où** : `Dashboard.jsx:48` (`downloadingVideoId` en état local), `:192-200` ; `DownloadProgressModal.jsx:96` (clic sur le fond = fermeture), `:21-24`.
- **Sévérité** : Haute.
- **Constat** : la modale est le seul endroit qui affiche le pourcentage réel de téléchargement. La fermer (clic à côté, croix), changer de page ou recharger fait perdre le suivi sans moyen de le rouvrir ; il ne reste qu'un badge « Téléchargement » sans pourcentage (`Videos.jsx:84-86`). À la fin, elle se ferme seule après 1,5 s sans proposer « Ouvrir la vidéo » ni « Lancer le pipeline ». En cas d'erreur de polling, le message s'affiche (`:30`) mais l'intervalle continue et le message ne s'efface jamais.
- **Impact** : deux clics et une recherche visuelle perdus à chaque import ; suivi perdu au moindre clic hors de la modale.
- **Correctif** : remplacer la modale par un élément du centre de tâches (A3-09) ; à la fin, rediriger vers `/videos/:id` ou enchaîner automatiquement le pipeline.
- **Effort** : S (redirection) / M (centre de tâches).

#### A3-09 — Aucun centre de tâches global
- **Où** : `components/Layout.jsx:5-17`, `components/Navbar.jsx:67-78` ; `Dashboard.jsx:55-58` (statistiques sans polling) ; `views.py:440-446` (`videos_processing` : simple compteur).
- **Sévérité** : Haute.
- **Constat** : la progression n'est visible que sur la page qui a lancé l'action (modale du Dashboard, page vidéo, éditeur). Rien dans la mise en page commune n'indique qu'un traitement tourne. Le Dashboard affiche un compteur « En cours » non cliquable et non rafraîchi (`Dashboard.jsx:96-115`). Aucune notification de fin (toast, titre d'onglet, notification système).
- **Impact** : pendant un traitement de plusieurs minutes, l'utilisateur doit rester sur la bonne page ou y revenir pour vérifier.
- **Correctif** : un endpoint `GET /api/videos/tasks/active/` et un composant persistant dans `Layout` (pastille dans la barre + panneau déroulant) listant les traitements avec étape, pourcentage, temps écoulé, « Arrêter », lien vers le résultat ; notification à la fin. La cloche de la Navbar (A3-16) est l'emplacement naturel.
- **Effort** : M.

#### A3-10 — Erreurs partiellement invisibles et erreurs anciennes jamais effacées
- **Où** : `views.py:282-285` (clés lues : `pipeline_exception`, `download_exception`, `transcribe_exception`, `clip_generation_error`, `analyze_error`, `cut_error`), `:381` (clé écrite : `f'{step}_exception'`) ; `tasks.py:437`, `:446` (`transcribe_error`), `:1044` (`render_exception` sur le clip) ; `VideoDetail.jsx:340-342`.
- **Sévérité** : Haute.
- **Constat** : les exceptions des étapes manuelles `analyze`, `cut`, `render`, `metadata` sont enregistrées sous des clés que `/status/` ne lit pas, de même que `transcribe_error` ; les erreurs de rendu sont stockées sur le clip et ne sont affichées nulle part (la carte montre seulement un badge « Erreur », `ClipCard.jsx:74`). À l'inverse, les clés d'erreur ne sont jamais supprimées : une erreur ancienne reste affichée en rouge après un nouveau lancement réussi. Les messages sont bruts (« no moments to cut », exceptions Python).
- **Impact** : soit l'échec est silencieux, soit un vieux message alarme à tort ; dans les deux cas l'utilisateur ne sait pas quoi faire.
- **Correctif** : un champ unique `last_error` `{step, code, message, at}` remis à zéro à chaque lancement ; messages en français avec action proposée (« Aucun moment détecté : lance l'analyse ») ; infobulle d'erreur sur la carte du clip.
- **Effort** : S à M.

#### A3-11 — Annulation : lente, sans état intermédiaire, et vidéo vraisemblablement bloquée ensuite
- **Où** : `VideoDetail.jsx:156-163`, `:211-214` ; `views.py:101-108`, `:51` (seul endroit où `cancel_requested` repasse à `False`) ; `tasks.py:190-200`, `:456-497`, `:820`, `:1146-1149`.
- **Sévérité** : Haute.
- **Constat** : l'annulation n'est vérifiée qu'entre les étapes et les clips ; un ffmpeg en cours va jusqu'au bout. L'interface passe immédiatement à « Annulée » alors que le CPU reste occupé ; aucun état « Annulation en cours… ». Le drapeau `cancel_requested` n'est remis à `False` qu'à la création de la vidéo : d'après le code, toute relance après une annulation serait interrompue au premier contrôle (`tasks.py:192`), obligeant à supprimer et réimporter la vidéo (à confirmer à l'exécution). Les rendus lancés depuis l'éditeur ne sont pas annulables.
- **Impact** : « Arrêter » ne libère pas la machine quand il le faudrait et peut rendre la vidéo inutilisable.
- **Correctif** : remettre `cancel_requested` à `False` à chaque lancement ; conserver le PID ffmpeg pour le terminer ; état `cancelling` affiché jusqu'à l'arrêt effectif ; bouton « Reprendre ».
- **Effort** : M.

#### A3-12 — Polling permanent des listes, sans condition d'arrêt
- **Où** : `Videos.jsx:30-34` et `Clips.jsx:49-53` (`refetchInterval: 5000` inconditionnel) ; `DownloadProgressModal.jsx:35` (1 s) ; `BatchClipEditor.jsx:166` (1,5 s).
- **Sévérité** : Moyenne.
- **Constat** : les pages Vidéos et Clips rechargent la liste complète toutes les 5 s même quand rien ne tourne ; le sérialiseur parcourt le disque et fait trois comptages par vidéo (`serializers.py:27-57`). À l'inverse, le Dashboard n'a aucun polling et affiche des statuts périmés.
- **Impact** : charge de fond sur un portable dont le CPU est la ressource rare, et incohérence entre pages.
- **Correctif** : polling conditionnel (seulement si un élément est actif), cadence de 3 à 5 s partout, pause quand l'onglet est caché, source unique via le centre de tâches.
- **Effort** : S.

### 2.2 Perte d'état entre pages

#### A3-13 — Page Clips : sélection de vidéo et réglages non persistés, absents de l'URL
- **Où** : `Clips.jsx:42-47` (`selectedVideoId`, `clipCount`, `clipDuration`, `windowSize`, `statusMessage` en `useState`), `:243-252`.
- **Sévérité** : Haute.
- **Constat** : chaque arrivée sur `/clips` repart d'une page vide « Aucune vidéo sélectionnée ». Aller dans l'éditeur puis revenir, ou recharger, oblige à resélectionner la vidéo (2 clics). L'URL reste `/clips` : impossible de mettre en favori ou de revenir en arrière vers la bonne vidéo.
- **Impact** : 2 clics perdus à chaque visite ; c'est la principale cause du coût du parcours P3.
- **Correctif** : `useSearchParams` (`/clips?video=<id>`), présélection de la dernière vidéo consultée, et affichage par défaut de tous les clips récents (A3-14).
- **Effort** : S.

#### A3-14 — La « Bibliothèque de clips » n'est pas une bibliothèque ; `fetchClips` vise une route inexistante
- **Où** : `api/clips.js:3` (`GET /videos/clips/?page=`) ; `backend/apps/videos/urls.py:22-40` (aucune route `clips/` de liste : seules `clips/<int:pk>/`, `/edit/`, `/regenerate/`, `/download/` existent, lignes 34-37) ; `Clips.jsx:61-66`.
- **Sévérité** : Haute.
- **Constat** : `fetchClips` renverrait 404 ; elle n'est importée nulle part, de même que `fetchClip` et `updateClip` (`api/clips.js:4-5`). Faute d'endpoint de liste globale, la page Clips ne peut afficher que les clips d'une vidéo à la fois.
- **Impact** : pas de vue « mes derniers clips prêts », pas de recherche transversale.
- **Correctif** : ajouter `GET /api/videos/clips/` (filtres `status`, `video`, tri par date de rendu, pagination) et en faire la vue par défaut de `/clips` ; supprimer ou brancher les fonctions mortes.
- **Effort** : M.

#### A3-15 — Éditeur : réglages jamais rechargés ni sauvegardés, navigation de retour incohérente
- **Où** : `BatchClipEditor.jsx:8-30`, `:45` (réglages par défaut en dur), `:48-76` (chargement sans lecture de `clips/<id>/edit/`, pourtant exposé : `urls.py:35`, `views.py:527-553`), `:204-207` (retour vers `/videos/:id`) ; `VideoDetail.jsx:59-67` (`stepOptions` local), `:223-229` (retour fixe vers `/videos`).
- **Sévérité** : Haute.
- **Constat** : à chaque ouverture, l'éditeur repart des valeurs par défaut ; les réglages du dernier rendu ne sont pas relus, aucun preset n'est mémorisé. Quitter la page en cours de rendu fait perdre la barre de progression (états locaux `:40-41`). Le bouton « Retour » ne ramène pas à la page d'origine (Clips). Le clip prévisualisé et la sélection ne sont pas dans l'URL. Sur la page vidéo, les options (modèle Whisper, nombre et durée des clips…) sont réinitialisées à chaque navigation, et le bouton retour ignore l'historique.
- **Impact** : l'utilisateur refait les mêmes réglages à chaque session.
- **Correctif** : charger le `ClipEdit` existant du clip actif ; mémoriser le dernier réglage et des presets (localStorage puis serveur) ; `navigate(-1)` avec repli ; `?clip=<id>` dans l'URL.
- **Effort** : M.

### 2.3 Frictions et incohérences

#### A3-16 — Boutons décoratifs dans la barre de navigation
- **Où** : `Navbar.jsx:68-71` (cloche avec pastille rouge permanente, sans `onClick`), `:72-74` (paramètres, sans `onClick`), `:75-77` (avatar « RS » en dur).
- **Sévérité** : Moyenne.
- **Constat** : trois éléments sans action. La pastille rouge signale en permanence une notification qui n'existe pas. Aucun des boutons n'a d'`aria-label`.
- **Impact** : clics dans le vide ; perte de confiance dans les indicateurs.
- **Correctif** : retirer ces éléments, ou brancher la cloche sur le centre de tâches (A3-09) et l'engrenage sur une page de presets.
- **Effort** : S.

#### A3-17 — « Live Preview » : vraie vidéo, mais habillage simulé en CSS qui ne correspond pas au rendu final
- **Où** : `components/LivePreview.jsx:34-35` (180 × 320 px), `:155-169`, `:191-214`, `:216-234`, `:236-264`, `:301` ; rendu réel : `tasks.py:595-682`, `:968-994`.
- **Sévérité** : Haute.
- **Constat** : la vidéo affichée est bien le fichier du clip, lu par un `<video>` ; sous-titres, titre, logo, musique, vitesse et miroir sont des calques CSS. Écarts relevés :
  - **Cadrage** : `objectFit: 'cover'` (`:162`) recadre le clip pour remplir le cadre, alors que le rendu conserve l'image entière sur fond flou ou bandes (`tasks.py:968-994`).
  - **Position des sous-titres** : `bottom` en pixels bruts sur 320 px de haut (`:198`), alors que le rendu utilise la même valeur comme marge sur 1920 px (`tasks.py:617`, `:635-636`). La valeur par défaut 80 place le texte à 25 % du bas dans l'aperçu contre environ 4 % au rendu ; le curseur monte à 260 (`BatchClipEditor.jsx:267`), soit le haut de l'aperçu.
  - **Position du titre** : divisée par 3 (`:221`) alors que l'échelle de l'aperçu est de 1/6 (taille de police divisée par 6, `:203`, `:224`).
  - **Apparence** : texte en capitales grasses sur aplat de couleur dans l'aperçu (`:128`, `:205`) ; au rendu, style ASS Arial avec contour, sans capitales forcées (`tasks.py:620-630`).
  - **Styles** : `word_highlight`, `typewriter` et `karaoke` ne changent que l'espacement des lettres dans l'aperçu (`:129-140`) et ne produisent aucun effet dans le générateur ASS, qui ne distingue que `minimal_top` et une taille minimale pour `karaoke` (`tasks.py:610-623`).
  - **Découpage du texte** : par blocs de 28 caractères dans l'aperçu (`:4-31`), par répliques VTT au rendu.
  - **Vitesse** : simple pastille « 1.5x » (`:185-189`), la lecture n'est pas accélérée.
  - **Musique** : pastille « Music » (`:259-264`) ; aucun moyen de choisir un fichier dans l'éditeur (`BatchClipEditor.jsx:308-309`) alors que le rendu exige un `music_path` (`tasks.py:905`).
  - **Logo** : carré « LOGO » (`:237-256`) ; aucun envoi de fichier, et aucune prise en charge du logo dans `Scripts/MODULE3/vertical_editor.py`.
  - **Durée** : `clip.duration` (`:301`) n'est pas un champ du sérialiseur (`serializers.py:76`), l'aperçu affiche toujours « N/A sec ».
  - **Taille** : 180 × 320 px, textes de 7 à 9 px.
- **Impact** : l'utilisateur règle la position et le style à l'œil, attend plusieurs minutes de rendu, et obtient autre chose. Chaque itération coûte un rendu complet sur CPU, alors que l'aperçu a précisément pour rôle de l'éviter.
- **Correctif** : par ordre de rentabilité : (1) aligner les calculs sur un facteur d'échelle unique et reproduire le cadrage (fond flou via une seconde balise vidéo floutée) ; (2) masquer les options sans effet (styles non implémentés, logo, musique) ; (3) appliquer `playbackRate` ; (4) agrandir l'aperçu (360 × 640 au minimum) ; (5) à terme, bouton « Aperçu exact » générant une image fixe ou 3 secondes via ffmpeg avec les vrais filtres.
- **Effort** : M (1 à 4) / L (5).

#### A3-18 — L'éditeur est introuvable depuis la page vidéo
- **Où** : `Clips.jsx:231-239` (unique lien vers l'éditeur, affiché seulement si une vidéo est sélectionnée) ; `VideoDetail.jsx:443-471` (section clips sans lien « Éditer ») ; `ClipCard.jsx:76-99` (actions : télécharger, régénérer, supprimer).
- **Sévérité** : Haute.
- **Constat** : après le pipeline, l'utilisateur est sur la page vidéo, où rien ne mène à l'habillage. Il n'existe pas non plus d'accès par clip.
- **Impact** : 4 clics et 2 changements de page pour atteindre un écran qui devrait être à 1 clic.
- **Correctif** : bouton « Habiller / sous-titrer » dans l'en-tête de « Clips générés » et bouton crayon sur chaque `ClipCard` ouvrant l'éditeur présélectionné sur ce clip.
- **Effort** : S.

#### A3-19 — Deux écrans concurrents pour générer des clips, avec des options différentes
- **Où** : `VideoDetail.jsx:59-67`, `:359-398` (7 options, étapes séparées) ; `Clips.jsx:43-45`, `:94-115`, `:171-194` (3 options) ; `views.py:481-523` (modèle `small` imposé ligne 498).
- **Sévérité** : Moyenne.
- **Constat** : « Générer les clips » (page Clips) et « Lancer tout » (page vidéo) déclenchent deux enchaînements serveur différents, avec des paramètres et des comportements de progression différents. Sur la page vidéo, « Lancer tout » figure deux fois : dans l'en-tête (`:274-281`) et comme septième carte « Tout lancer » (`:185`, `VideoStepPanel.jsx:20`). `handleGenerate` attend une vidéo déjà téléchargée, sinon erreur brute en anglais « Video must be downloaded first » (`views.py:492`, affichée telle quelle par `Clips.jsx:111`).
- **Impact** : l'utilisateur ne sait pas quel bouton utiliser ni pourquoi les résultats diffèrent.
- **Correctif** : un seul formulaire de génération partagé et un seul endpoint ; la page Clips redevient une bibliothèque.
- **Effort** : M.

#### A3-20 — « Ajouter une vidéo » n'existe que sur le Dashboard ; champ sans focus automatique
- **Où** : `Dashboard.jsx:85-91`, `:138-145` ; `Videos.jsx:54-72` (aucun bouton d'ajout, l'état vide dit « Ajoute une vidéo depuis YouTube » sans action) ; `AddVideoModal.jsx:70-77` (pas d'`autoFocus`).
- **Sévérité** : Moyenne.
- **Constat** : depuis Vidéos, Clips ou une page vidéo, il faut revenir au Dashboard pour importer. Dans la modale, il faut cliquer dans le champ avant de coller. L'URL n'est pas validée côté client.
- **Impact** : 1 à 2 clics supplémentaires à chaque import.
- **Correctif** : bouton « + Nouvelle vidéo » global dans la Navbar, `autoFocus`, collage d'une URL n'importe où dans l'application (événement `paste`) ouvrant la modale pré-remplie.
- **Effort** : S.

#### A3-21 — Après l'import, rien ne s'enchaîne : « Lancer tout » relance l'étape de téléchargement
- **Où** : `views.py:48-58` (la création ne lance que le téléchargement) ; `Dashboard.jsx:67-75` ; `tasks.py:1186-1192` (`download_video_task` toujours en tête, sans test de `downloads_path`, contrairement à `_get_pipeline_steps`, `views.py:111-128`).
- **Sévérité** : Moyenne.
- **Constat** : l'utilisateur doit attendre la fin du téléchargement, ouvrir la vidéo, puis lancer le pipeline, qui repasse par une étape de téléchargement (au minimum une requête réseau d'extraction ; le re-téléchargement effectif dépend de yt-dlp, à confirmer à l'exécution). Deux attentes séparées par deux clics, alors que tout peut être demandé d'emblée.
- **Impact** : l'utilisateur doit revenir devant l'écran entre deux longues attentes.
- **Correctif** : case « Générer les clips automatiquement » (cochée par défaut) dans la modale d'ajout, avec choix d'un preset ; le serveur enchaîne en sautant les étapes déjà faites.
- **Effort** : M.

#### A3-22 — Téléchargement des clips : un onglet par clip, pas de lot, bouton actif même sans fichier
- **Où** : `VideoDetail.jsx:464`, `Clips.jsx:80-82` (`window.open(..., '_blank')`) ; `ClipCard.jsx:77-83` (bouton toujours actif) ; `views.py:429-437` (404 si le fichier manque).
- **Sévérité** : Moyenne.
- **Constat** : chaque téléchargement ouvre un onglet vide. Aucun « Tout télécharger ». Le bouton est proposé pour un clip en erreur, en cours ou non rendu : l'utilisateur obtient une page 404 JSON, ou un clip horizontal non rendu (A3-04).
- **Impact** : N clics et N onglets ; risque de publier le mauvais fichier.
- **Correctif** : lien `<a href download>` sans nouvel onglet, bouton désactivé hors statut rendu, endpoint d'archive ZIP par vidéo et bouton « Tout télécharger », option d'export vers un dossier local.
- **Effort** : S (lien et désactivation) / M (ZIP).

#### A3-23 — Les métadonnées de publication ne sont ni affichées ni modifiables
- **Où** : `ClipCard.jsx:59-70` (titre IA, puis chemin absolu du fichier sur le disque) ; `serializers.py:76` (`ai_hashtags` renvoyé), `:146-149` (PATCH possible) ; `api/clips.js:5` (jamais appelé).
- **Sévérité** : Moyenne.
- **Constat** : la carte montre le chemin Windows du fichier, sans intérêt pour l'utilisateur, mais ni les hashtags ni la description, ni bouton « Copier ». Le bouton « Regénérer les metadata » lance une tâche sans retour visuel sur la carte ni rafraîchissement sur la page Clips (`Clips.jsx:84-87`, sans `try/catch`).
- **Impact** : pour publier, l'utilisateur ne peut pas récupérer le titre et les hashtags générés, qui sont pourtant une étape du pipeline.
- **Correctif** : afficher titre, description, hashtags avec édition en place et bouton « Copier » ; retirer le chemin de fichier.
- **Effort** : S à M.

#### A3-24 — Lecteurs vidéo : recadrage de la source, vignettes absentes, un lecteur par carte
- **Où** : `VideoDetail.jsx:236-249` (`object-cover` sur hauteur fixe) ; `ClipCard.jsx:26-37` (`<video controls preload="metadata">` par carte ; en mode `compact`, `max-h-40` soit 160 px) ; `Dashboard.jsx:154-156`, `Videos.jsx:82-84` (icône à la place d'une vignette).
- **Sévérité** : Moyenne.
- **Constat** : le lecteur principal coupe le haut et le bas de la vidéo source. Sur la page vidéo, les clips verticaux sont lus dans un cadre de 160 px de haut. Chaque carte charge les métadonnées de sa vidéo (jusqu'à 20 requêtes à l'ouverture). Aucune vignette nulle part, alors que les métadonnées yt-dlp sont stockées (`tasks.py:255`). Les moments détectés ne sont pas cliquables (`VideoDetail.jsx:419-438`) : impossible d'aller au passage dans le lecteur ni de choisir les moments à découper.
- **Impact** : difficile de reconnaître une vidéo ou de juger un clip sans le télécharger.
- **Correctif** : `object-contain` ; vignettes (source : yt-dlp ; clips : image extraite au rendu) avec lecture au survol ou dans un lecteur unique en panneau latéral ; clic sur un moment = déplacement du lecteur ; cases à cocher sur les moments.
- **Effort** : M.

#### A3-25 — Pagination absente : seule la première page est accessible
- **Où** : `Videos.jsx:26` (`fetchVideoList(1)`), `Dashboard.jsx:52`, `Clips.jsx:21`, `:26` (`?page=1`), `VideoDetail.jsx:106`, `:112` ; `views.py:38-39` (20 par page).
- **Sévérité** : Moyenne.
- **Constat** : au-delà de 20 vidéos, de 20 clips par vidéo ou de 20 moments, les éléments suivants sont inaccessibles. Les compteurs affichés (`Videos.jsx:58`, `VideoDetail.jsx:450`) comptent la page et non le total. La liste déroulante de la page Clips ne propose que les 20 vidéos les plus récentes. Avec la duplication (A3-06), le seuil de 20 clips est vite atteint.
- **Impact** : des clips rendus deviennent introuvables.
- **Correctif** : utiliser `count` et `next` de la réponse paginée, défilement infini ou « Charger plus », recherche par titre.
- **Effort** : S à M.

#### A3-26 — États de chargement et d'erreur absents ; l'état vide s'affiche pendant le chargement
- **Où** : `Dashboard.jsx:50-60`, `:129` ; `Videos.jsx:30-35`, `:63` ; `VideoDetail.jsx:69-72`, `:260` ; `App.jsx:19-62` (pas de route `*`) ; `api/client.js:7-29` (pas d'intercepteur de réponse).
- **Sévérité** : Moyenne.
- **Constat** : aucun `isLoading` ni `isError` n'est exploité. Pendant le chargement, ou si l'API est arrêtée, Dashboard et Vidéos affichent « Aucune vidéo », et la page vidéo affiche « Vidéo » avec des compteurs à 0, y compris pour un identifiant inexistant. Une URL inconnue affiche une page blanche. Les mutations sans `onError` (`Videos.jsx:37-43`, `VideoDetail.jsx:140-154`, `:205-209`) échouent en silence.
- **Impact** : si le backend n'est pas démarré, l'utilisateur croit que sa bibliothèque est vide.
- **Correctif** : squelettes de chargement, bandeau « Serveur injoignable — Réessayer », route 404, système de toasts alimenté par un intercepteur axios.
- **Effort** : S.

#### A3-27 — Messages de retour persistants, bruts et non localisés
- **Où** : `VideoDetail.jsx:58`, `:131` (`Étape "transcribe" lancée.`), `:303-311` (bandeau jamais effacé) ; `Clips.jsx:46`, `:196-200` ; `VideoDetail.jsx:196`, `:201`, `:212`, `Videos.jsx:46`, `Clips.jsx:90` (`window.confirm`).
- **Sévérité** : Basse.
- **Constat** : un bandeau unique, sans fermeture ni disparition automatique, sans distinction succès/erreur (toujours indigo), contenant la clé technique de l'étape. Les confirmations utilisent la boîte native du navigateur.
- **Impact** : des messages périmés restent à l'écran.
- **Correctif** : toasts typés à durée limitée, libellés issus de `stepLabels` (`VideoStepPanel.jsx:13-21`), suppression avec « Annuler » au lieu d'une confirmation bloquante.
- **Effort** : S.

#### A3-28 — Langue mélangée français / anglais et vocabulaire incohérent
- **Où** : `VideoDetail.jsx:165` (`'Download', 'Transcribe', 'Analyze', 'Cut', 'Render & Metadata'`), `:338` (`idle` et clés brutes), `:455` (« l'étape **Cut** » alors que le bouton s'appelle « Découper ») ; `Navbar.jsx:16` (« Dashboard » contre le titre « Tableau de bord », `Dashboard.jsx:82`) ; `BatchClipEditor.jsx:228` (« Progress: »), `:259` (« Captions »), `:265` (« Bold Bottom », « Word Highlight »…), `:296` (« Top Left »…) ; `LivePreview.jsx:175`, `:180`, `:262`, `:271`, `:290`, `:299` ; `StatusBadge.jsx:44` (« Metadata ») ; messages serveur `views.py:472`, `:492` ; `views.py:212`, `:344` (« Exécution de l'étape: transcribe »).
- **Sévérité** : Basse.
- **Constat** : les mêmes notions portent plusieurs noms (Cut / Découper / Découpe ; Analyse / Analyser / Analyze ; Captions / Sous-titres). `StatusBadge` donne le même libellé « Rendu » à `rendering` et `rendered` (`:38`, `:68`) et affiche « En attente » pour tout statut inconnu (`:89`).
- **Impact** : interface d'aspect inachevé ; hésitation entre « rendu en cours » et « rendu terminé ».
- **Correctif** : un fichier unique de libellés français pour étapes et statuts, utilisé par le frontend et les messages serveur ; « Rendu en cours » / « Rendu ».
- **Effort** : S.

#### A3-29 — Accessibilité clavier et lisibilité
- **Où** : `AddVideoModal.jsx:32-45` et `DownloadProgressModal.jsx:91-104` (pas de `role="dialog"`, pas de piège de focus, pas de touche Échap) ; `AddVideoModal.jsx:66-67` (libellé en `<span>` non associé au champ), `:82-88` (bascule playlist sur un `<div onClick>`, inaccessible au clavier) ; `ClipCard.jsx:77-98`, `Videos.jsx:123-129`, `Navbar.jsx:68-74`, `:81-86` (boutons icône sans `aria-label`) ; `BatchClipEditor.jsx:265-268`, `:282-283`, `:322` (libellés non liés, curseurs sans valeur affichée sauf la position) ; `BatchClipEditor.jsx:244-401`, `LivePreview.jsx:174-301` (textes de 7 à 11 px) ; `frontend/index.html` (`<html>` sans attribut `lang`).
- **Sévérité** : Moyenne.
- **Constat** : les modales ne se ferment pas avec Échap et laissent le focus circuler derrière. Les curseurs de taille de police, vitesse, volume et opacité n'affichent pas leur valeur. L'éditeur utilise des capitales de 9 px. Aucun style de focus visible sur les boutons (`index.css:53-71`, pas de `focus-visible`).
- **Impact** : usage au clavier impraticable ; réglages à l'aveugle ; fatigue de lecture.
- **Correctif** : composant de modale unique (focus piégé, Échap, `aria-modal`), `aria-label` sur les boutons icône, valeur à côté de chaque curseur, taille de texte minimale de 12 px, anneau `focus-visible` global, `lang="fr"`.
- **Effort** : S à M.

#### A3-30 — Aucun raccourci clavier
- **Où** : seul gestionnaire clavier de l'application : `AddVideoModal.jsx:76` (Entrée).
- **Sévérité** : Moyenne.
- **Constat** : pas de raccourci pour ajouter une vidéo, lancer le pipeline, lire ou mettre en pause l'aperçu, passer au clip suivant, appliquer le rendu, télécharger.
- **Impact** : toute action répétitive passe par la souris, ce qui pèse dans un outil utilisé par lots.
- **Correctif** : `N` nouvelle vidéo, `Espace` lecture, `J`/`K` ou flèches clip précédent/suivant, `Ctrl+Entrée` appliquer et rendre, `D` télécharger, `?` aide ; base de la palette de commandes (A3-36).
- **Effort** : S à M.

#### A3-31 — Fichier `BatchClipEditor.tsx` mort, en doublon du `.jsx`
- **Où** : `pages/BatchClipEditor.tsx:15-20` (imports de `motion/react`, `../components/editor/EditorPanel`, `ColorPicker`, `RangeSlider`, `../api/http`) ; `App.jsx:9` (`import('./pages/BatchClipEditor')`).
- **Sévérité** : Basse (risque de régression).
- **Constat** : les modules importés par le `.tsx` n'existent pas (`components/` ne contient pas de dossier `editor`, `api/` ne contient pas `http`), et le paquet `motion` n'est pas dans `package.json`. Avec l'ordre de résolution par défaut de Vite, c'est le `.jsx` qui est chargé. Les deux fichiers ont des réglages par défaut différents.
- **Impact** : aucun pour l'utilisateur aujourd'hui ; un changement de configuration de résolution casserait la page de l'éditeur, et un développeur peut corriger le mauvais fichier.
- **Correctif** : supprimer le `.tsx`.
- **Effort** : S.

#### A3-32 — Détails de l'éditeur qui provoquent des erreurs de manipulation
- **Où** : `BatchClipEditor.jsx:231` (bouton actif avec 0 clip sélectionné), `:233` (« Appliquer aux 1 clip »), `:355-372` et `:384-392` (clips identifiés par « ID: 12 », sans vignette ni durée ni statut), `:65` et `:281` (titre de la vidéo incrusté par défaut sur tous les clips, `title_enabled: true` ligne 15), `:187-197` (« Erreur Critique » plein écran sans bouton pour réessayer, y compris pour une erreur d'application) ; `LivePreview.jsx:85-91` puis `:114` (`useMemo` appelé après un retour anticipé, contraire aux règles des hooks).
- **Sévérité** : Moyenne.
- **Constat** : par défaut, cliquer « Appliquer » incruste le titre de la vidéo longue, identique, sur tous les clips. Une erreur lors de l'application remplace tout l'éditeur par un écran d'erreur et fait perdre les réglages en cours. Les clips sont indiscernables dans la liste de sélection.
- **Impact** : rendus à refaire, donc minutes de CPU perdues.
- **Correctif** : titre désactivé par défaut ou pré-rempli avec le titre IA de chaque clip ; erreurs d'application en toast ; vignettes et durées dans la liste ; bouton désactivé si la sélection est vide ; déplacer le `useMemo` avant le retour anticipé.
- **Effort** : S.

#### A3-33 — Page vidéo : hiérarchie inadaptée au suivi
- **Où** : `VideoDetail.jsx:233-250` (lecteur jusqu'à 28 rem en tête), `:314-346` (progression), `:349-441` (actions et moments), `:443-471` (clips), `:473-491` (aide statique) ; `:166-175` (calcul de l'étape courante) ; `:362-369`, `:478`.
- **Sévérité** : Moyenne.
- **Constat** : le résultat attendu (les clips) est tout en bas ; la progression est sous la ligne de flottaison sur un écran de portable. L'aide est un bloc séparé, loin des champs. L'étape courante déduite est incohérente (`moments_count > 0` ⇒ index 2, alors que l'analyse est finie) et, une fois le statut à `done` (`views.py:279`), l'étape 5 reste « active » et jamais « terminée ». Les modèles Whisper sont listés dans l'ordre `tiny, small, base` et l'aide affirme que `base` est plus lent que `small`, ce qui est inexact. Sept champs de réglage sont exposés avant le bouton principal.
- **Impact** : beaucoup de défilement, repères d'étape faux, paramètres techniques imposés à un utilisateur qui veut seulement des clips.
- **Correctif** : disposition en deux colonnes (lecteur et clips à gauche, pipeline et réglages repliables à droite), barre de progression collante, aide en infobulle, réglages avancés repliés derrière un preset.
- **Effort** : M.

### 2.4 Manques par rapport à un « studio »

#### A3-34 — Pas de barre de pipeline persistante
- **Où** : `components/PipelineSteps.jsx:4-43` (composant purement visuel, utilisé seulement par `VideoDetail.jsx:345`) ; `Layout.jsx:5-17`.
- **Sévérité** : Haute.
- **Constat** : le fil d'étapes n'existe que sur la page vidéo, n'est pas cliquable et ne porte ni pourcentage ni durée. Les étapes « à relancer » sont dans une grille séparée (`VideoStepPanel.jsx`).
- **Impact** : pas de repère constant « où en est ma vidéo » en naviguant.
- **Correctif** : une barre de pipeline unique, collante, fusionnant `PipelineSteps` et `VideoStepPanel` (état, pourcentage, durée, relance par étape), reprise en version compacte dans le centre de tâches et sur les cartes de la liste des vidéos.
- **Effort** : M.

#### A3-35 — Pas de vue scindée liste + éditeur
- **Où** : `App.jsx:19-62` (cinq routes distinctes, aucune route par clip) ; `BatchClipEditor.jsx:240-407`.
- **Sévérité** : Haute.
- **Constat** : consulter, éditer et télécharger un clip se font sur trois écrans. L'éditeur est pensé « par lot » : pas de réglage individuel persistant par clip, pas de comparaison avant/après, pas d'accès au clip rendu depuis l'éditeur.
- **Impact** : c'est la cause structurelle des 4 changements de page du parcours P1.
- **Correctif** : une route studio `/videos/:id` en trois zones : liste des clips à gauche (vignette, statut, durée), aperçu au centre, inspecteur à droite (sous-titres, titre, métadonnées, export), avec `?clip=<id>` dans l'URL. Les réglages s'appliquent au clip sélectionné, avec « Appliquer à tous ».
- **Effort** : L.

#### A3-36 — Pas de palette de commandes ni de recherche
- **Où** : aucune occurrence dans `frontend/src/` ; `Navbar.jsx:15-19` (trois liens).
- **Sévérité** : Basse.
- **Constat** : aucune recherche de vidéo ou de clip, aucun accès rapide aux actions.
- **Impact** : navigation uniquement par clics successifs.
- **Correctif** : palette `Ctrl+K` (aller à une vidéo, « Nouvelle vidéo », « Lancer le pipeline », « Télécharger tous les clips »), alimentée par les mêmes actions que les raccourcis (A3-30).
- **Effort** : M.

#### A3-37 — Pas de presets par plateforme
- **Où** : `BatchClipEditor.jsx:8-30` (un seul jeu de valeurs par défaut) ; `VideoDetail.jsx:59-67` ; `Clips.jsx:43-45`.
- **Sévérité** : Moyenne.
- **Constat** : aucune notion de TikTok, Reels ou Shorts (durée maximale, zones masquées par l'interface de la plateforme, style de sous-titres), aucun preset enregistrable. L'aperçu n'affiche pas de zones de sécurité.
- **Impact** : mêmes réglages à refaire à chaque vidéo ; sous-titres susceptibles d'être masqués par les boutons de la plateforme.
- **Correctif** : presets nommés (durée, nombre de clips, mode de fond, style et position des sous-titres) avec trois presets fournis et « Enregistrer comme preset » ; calque de zones de sécurité dans l'aperçu.
- **Effort** : M.

#### A3-38 — Pas de mode « 1 clic »
- **Où** : `AddVideoModal.jsx:12-28`, `views.py:48-58`, `Dashboard.jsx:67-75`.
- **Sévérité** : Haute.
- **Constat** : aucun chemin ne permet « URL → clips sous-titrés prêts » en une action ; le rendu par défaut ne sous-titre pas (voir 1.1) et il n'existe pas d'export groupé.
- **Impact** : l'objectif « moins de clics » ne peut pas être atteint par des retouches locales.
- **Correctif** : à l'ajout, `POST /videos/` accepte `{auto: true, preset}` ; le serveur enchaîne téléchargement, transcription, analyse, découpe, rendu sous-titré selon le preset et métadonnées ; le centre de tâches suit l'ensemble ; à la fin, notification avec « Tout télécharger (ZIP) ».
- **Effort** : L (dépend de A3-02, A3-03, A3-09, A3-37).

---

## 3. Parcours actuel vs parcours cible

Hypothèse : 5 clips. Le parcours cible suppose A3-38 (mode automatique), A3-09 (centre de tâches), A3-35 (vue studio), A3-22 (export groupé).

| Parcours | Actuel | Cible | Gain |
|----------|--------|-------|------|
| **P1 — URL → clips verticaux téléchargés (sans sous-titres)** | 10 clics (5 + N), 1 rechargement manuel, 1 changement de page, 2 attentes distinctes | — (cas absorbé par la ligne suivante) | — |
| **P1 — URL → clips verticaux sous-titrés téléchargés** | **16 clics** (11 + N), 1 rechargement manuel, 4 changements de page, 3 attentes distinctes | **2 clics** : coller l'URL n'importe où puis Entrée (preset par défaut) ; 1 attente suivie depuis n'importe quelle page ; clic sur la notification de fin ; « Tout télécharger » | −14 clics, −4 changements de page, −2 attentes |
| **P2 — Retoucher titre / sous-titres d'un clip et re-rendre** | **11 clics**, 3 changements de page, texte des sous-titres non modifiable, doublon créé | **4 clics** dans la vue studio : clip dans la liste, champ à modifier, « Re-rendre » (ou Ctrl+Entrée), « Télécharger » ; 0 changement de page | −7 clics, −3 changements de page |
| **P3 — Retrouver et télécharger un clip rendu** | **4 clics**, 1 changement de page, 1 onglet parasite, vidéo d'origine à connaître | **2 clics** : « Clips » (liste globale triée par date, filtre « Prêts » mémorisé), « Télécharger » | −2 clics |
| **Suivi d'un traitement long** (≈ 21 min mesurées pour 11 min de vidéo) | visible sur 1 page à la fois, pourcentages fictifs, barre immobile pendant les ≈ 17 min de transcription, rechargement manuel pour voir le résultat | pastille globale + panneau : étape i/n, pourcentage réel, temps écoulé, « Arrêter », notification de fin | — |

Étape intermédiaire atteignable avec les seuls quick wins (section 5) : P1 sous-titré à environ **12 clics** et 3 changements de page (redirection après téléchargement, rafraîchissement automatique, lien « Habiller » sur la page vidéo, `autoFocus`), P3 à **3 clics** (vidéo mémorisée dans l'URL).

---

## 4. Tableau récapitulatif

| ID | Constat | Fichier:ligne principal | Sévérité | Effort |
|----|---------|-------------------------|----------|--------|
| A3-01 | Page vidéo non rafraîchie en fin de traitement, polling jamais arrêté | `pages/VideoDetail.jsx:69-72`, `:98-114` | Critique | S |
| A3-02 | Pourcentages codés en dur | `backend/apps/videos/views.py:66-74`, `:373` | Haute | M |
| A3-03 | « Lancer tout » : 5 % et étape 1 pendant tout le pipeline | `VideoDetail.jsx:33-41`, `:276` ; `tasks.py:1185-1205` | Critique | M |
| A3-04 | « Pipeline terminé 100 % » avant le rendu ; « Arrêter » disparaît | `views.py:276-280` ; `tasks.py:534`, `:840`, `:862` | Critique | M |
| A3-05 | Succès affiché sans vérification ; re-rendu sauté si déjà rendu | `pages/BatchClipEditor.jsx:139-140` ; `tasks.py:937-944` | Critique | M |
| A3-06 | Duplication des clips à chaque application | `BatchClipEditor.jsx:138` ; `views.py:586-602` | Haute | M |
| A3-07 | Polling de l'éditeur sans arrêt ni gestion d'échec | `BatchClipEditor.jsx:149-166` | Haute | S |
| A3-08 | Suivi de téléchargement dans une modale non restaurable | `pages/Dashboard.jsx:48`, `:192-200` | Haute | S / M |
| A3-09 | Pas de centre de tâches global | `components/Layout.jsx:5-17` | Haute | M |
| A3-10 | Erreurs invisibles ou jamais effacées | `views.py:282-285`, `:381` | Haute | S-M |
| A3-11 | Annulation lente, vidéo bloquée après annulation | `views.py:51`, `:101-108` ; `tasks.py:190-200` | Haute | M |
| A3-12 | Polling permanent des listes | `pages/Videos.jsx:33` ; `pages/Clips.jsx:52` | Moyenne | S |
| A3-13 | Sélection et réglages de la page Clips non persistés | `Clips.jsx:42-47` | Haute | S |
| A3-14 | `fetchClips` vers une route inexistante ; pas de bibliothèque globale | `api/clips.js:3` ; `urls.py:22-40` | Haute | M |
| A3-15 | Réglages d'éditeur jamais rechargés ; retours incohérents | `BatchClipEditor.jsx:45`, `:48-76`, `:204` | Haute | M |
| A3-16 | Cloche, paramètres, avatar décoratifs | `components/Navbar.jsx:68-77` | Moyenne | S |
| A3-17 | Aperçu simulé en CSS, non conforme au rendu | `components/LivePreview.jsx:162`, `:198`, `:221` | Haute | M / L |
| A3-18 | Éditeur introuvable depuis la page vidéo | `Clips.jsx:231-239` | Haute | S |
| A3-19 | Deux écrans concurrents de génération | `Clips.jsx:94-115` ; `VideoDetail.jsx:359-398` | Moyenne | M |
| A3-20 | Ajout de vidéo seulement sur le Dashboard ; pas d'`autoFocus` | `Dashboard.jsx:85-91` ; `AddVideoModal.jsx:70-77` | Moyenne | S |
| A3-21 | Rien ne s'enchaîne après l'import | `views.py:48-58` ; `tasks.py:1186-1192` | Moyenne | M |
| A3-22 | Téléchargement : un onglet par clip, pas de lot | `VideoDetail.jsx:464` ; `Clips.jsx:80-82` | Moyenne | S / M |
| A3-23 | Hashtags et description non affichés ni modifiables | `components/ClipCard.jsx:59-70` | Moyenne | S-M |
| A3-24 | Lecteurs : recadrage, pas de vignettes, moments non cliquables | `VideoDetail.jsx:236-249` ; `ClipCard.jsx:26-37` | Moyenne | M |
| A3-25 | Pagination absente | `Videos.jsx:26` ; `Clips.jsx:21`, `:26` | Moyenne | S-M |
| A3-26 | États de chargement et d'erreur absents, pas de 404 | `Videos.jsx:63` ; `Dashboard.jsx:129` ; `App.jsx:19-62` | Moyenne | S |
| A3-27 | Messages persistants et bruts, `window.confirm` | `VideoDetail.jsx:131`, `:303-311` | Basse | S |
| A3-28 | Français et anglais mélangés | `VideoDetail.jsx:165`, `:338` ; `BatchClipEditor.jsx:228`, `:259` | Basse | S |
| A3-29 | Accessibilité clavier et lisibilité | `AddVideoModal.jsx:82-88` ; `BatchClipEditor.jsx:265-283` | Moyenne | S-M |
| A3-30 | Aucun raccourci clavier | `AddVideoModal.jsx:76` (seul cas) | Moyenne | S-M |
| A3-31 | `BatchClipEditor.tsx` mort | `pages/BatchClipEditor.tsx:15-20` | Basse | S |
| A3-32 | Pièges de l'éditeur (titre par défaut, erreur plein écran, liste par ID) | `BatchClipEditor.jsx:65`, `:187-197`, `:231` | Moyenne | S |
| A3-33 | Hiérarchie de la page vidéo | `VideoDetail.jsx:233-491` | Moyenne | M |
| A3-34 | Pas de barre de pipeline persistante | `components/PipelineSteps.jsx:4-43` | Haute | M |
| A3-35 | Pas de vue scindée liste + éditeur | `App.jsx:19-62` | Haute | L |
| A3-36 | Pas de palette de commandes ni de recherche | `Navbar.jsx:15-19` | Basse | M |
| A3-37 | Pas de presets par plateforme | `BatchClipEditor.jsx:8-30` | Moyenne | M |
| A3-38 | Pas de mode « 1 clic » | `AddVideoModal.jsx:12-28` ; `views.py:48-58` | Haute | L |

Répartition : 4 Critiques, 14 Hautes, 16 Moyennes, 4 Basses.

---

## 5. Quick wins UX (effort S)

Classés par rapport gain / effort.

1. **A3-01** — Polling piloté par `/status/` et invalidation de `video`, `moments`, `clips` à chaque changement d'étape et en fin de traitement (`VideoDetail.jsx:69-114`). Supprime le rechargement manuel.
2. **A3-08** — À la fin du téléchargement, rediriger vers `/videos/:id` au lieu de fermer la modale (`Dashboard.jsx:72-75`). −1 clic et plus de recherche dans la liste.
3. **A3-18** — Bouton « Habiller / sous-titrer » dans l'en-tête « Clips générés » de la page vidéo (`VideoDetail.jsx:445-451`). −4 clics, −2 changements de page.
4. **A3-13** — `?video=<id>` sur `/clips` avec présélection de la dernière vidéo (`Clips.jsx:42`). −2 clics à chaque visite.
5. **A3-20** — `autoFocus` sur le champ URL (`AddVideoModal.jsx:70`) et bouton « + Nouvelle vidéo » dans la Navbar. −1 à −2 clics par import.
6. **A3-07** — Nettoyage de l'intervalle au démontage, arrêt sur statut `error`, bouton désactivé pendant un lot (`BatchClipEditor.jsx:149-166`, `:231`).
7. **A3-05 (partie interface)** — N'afficher « Appliqué avec succès » qu'en fin de rendu et afficher `res.data.errors` (`BatchClipEditor.jsx:139-143`).
8. **A3-16** — Retirer la cloche à pastille rouge, l'engrenage et l'avatar inactifs (`Navbar.jsx:67-78`), en attendant le centre de tâches.
9. **A3-22** — Téléchargement par lien `download` sans nouvel onglet ; bouton désactivé si le clip n'est pas rendu (`ClipCard.jsx:77-83`).
10. **A3-26** — Squelettes de chargement, bandeau « Serveur injoignable », route 404 (`Videos.jsx:63`, `Dashboard.jsx:129`, `App.jsx`).
11. **A3-10 (partie simple)** — Lire aussi les clés `<step>_exception` et `transcribe_error`, et purger les clés d'erreur à chaque lancement (`views.py:282-285`, `:339`).
12. **A3-28** — Libellés français uniques pour étapes et statuts ; distinguer « Rendu en cours » et « Rendu » (`VideoDetail.jsx:165`, `StatusBadge.jsx:37-72`).
13. **A3-32** — Titre incrusté désactivé par défaut ou pré-rempli avec le titre IA ; erreurs d'application en message non bloquant (`BatchClipEditor.jsx:15`, `:65`, `:171`).
14. **A3-29 (partie simple)** — Touche Échap sur les modales, `aria-label` sur les boutons icône, valeur affichée à côté de chaque curseur, `lang="fr"`.
15. **A3-12** — Polling des listes seulement si un élément est actif (`Videos.jsx:33`, `Clips.jsx:52`).
16. **A3-31** — Supprimer `pages/BatchClipEditor.tsx`.
17. **A3-27** — Bandeau de retour avec fermeture et disparition automatique, libellé d'étape en français (`VideoDetail.jsx:131`, `:303-311`).
18. **A3-23 (partie simple)** — Remplacer le chemin de fichier par les hashtags avec un bouton « Copier » (`ClipCard.jsx:64-70`).

## 6. Ordre de traitement recommandé

1. **Rendre le suivi véridique** : A3-01, A3-03, A3-04, A3-02, A3-10, A3-11. Sans cela, tout nouvel affichage de progression reposerait sur des données fausses.
2. **Fiabiliser l'éditeur** : A3-05, A3-06, A3-07, A3-17 (points 1 à 4).
3. **Raccourcir les parcours à moindre coût** : quick wins 2 à 5, puis A3-14, A3-22, A3-25.
4. **Structure studio** : A3-09 et A3-34 (centre de tâches et barre de pipeline), A3-37 (presets), A3-35 (vue scindée), A3-38 (mode 1 clic), A3-30 et A3-36 (raccourcis et palette).
