# Identité stable et portée canonique de la bibliothèque

Prérequis de lecture pour E1-US07 (déplacer) et E1-US08 (retirer de la
bibliothèque active). Cette étape ne déplace ni ne supprime rien et ne change
ni les routes ni les fichiers existants.

## Résolveur du pilote

`makeCanonicalIdentityResolver` consulte les quatre magasins déjà existants.
Il n’utilise que le couple **type + UUID**, jamais le libellé ou une ancienne
URL. Il renvoie le contexte canonique courant : domaine, cours, module,
chapitre, section et parent applicable. Un homonyme n’entre pas en conflit
avec le résultat. Deux occurrences d’une même identité dans les branches
visitées sont au contraire une incohérence.

Un résultat `not_found` exige une traversée complète et lisible des niveaux
pertinents. `unreliable` signifie que la limite de lecture a été atteinte, qu’un
magasin n’a pas répondu, ou que la hiérarchie observée se contredit. Même une
correspondance déjà lue n’autorise pas à conclure après une lecture incomplète.
La profondeur est bornée par le modèle, les collections interrogées par 600
et les lignes parcourues par 10 000. Les magasins existants lisent leurs
fichiers complets ; ces plafonds ne sont pas un contrôle de taille disque.

Les fichiers de plusieurs magasins ne constituent pas encore une transaction de
lecture commune. Un résultat est un état observé, pas un jeton de confirmation
ni une preuve que la portée ne peut plus changer. L’absence de mouvement et de
suppression dans ce lot limite ce risque ; la transaction de mutation devra
revalider la portée et les révisions sous le même verrou que la validation.

## Contraintes pour le déplacement et le retrait

- Les cours sont stockés sous le domaine, la structure sous domaine et cours,
  les notions sous domaine, cours et section ; les notes d’étude prennent une
  empreinte de la portée complète. Renommer ces fichiers les uns après les
  autres ne permet ni un déplacement atomique ni une reprise fiable.
- Les tags ont déjà une association par type et UUID. Les liens de notions et
  les rattachements de sources utilisent aujourd’hui des clés avec anciennes
  portées ; il faut dissocier l’identité de la relation et le contexte affiché,
  ou publier les réécritures ensemble avec l’arbre. Les lectures explicites ont
  une identité stable mais gardent le contexte de leur événement ; le tableau
  de bord et les liens historiques doivent résoudre le contexte actuel ou
  montrer honnêtement l’absence. Le lecteur, les liens directs et les cartes
  ne doivent pas considérer l’ancien chemin comme une nouvelle identité.
- Une mutation doit publier l’arbre sous un seul point de validation durable.
  Le format de stockage du pilote fournira ce point de validation ; ce document
  ne choisit pas de base ni d’architecture de production. Les lecteurs doivent
  observer une version cohérente, et les créations, écritures automatiques,
  modifications d’ordre et relations concurrentes doivent être sérialisées ou
  rejetées sur révision périmée. Une succession de renommages indépendants ne
  suffit pas.
- La confirmation vérifie les enfants et la destination tels qu’affichés, refuse
  une prévisualisation périmée et le parent incompatible, et demande un nom
  distinct en cas d’homonyme au nouvel emplacement. Les enfants gardent leur
  UUID, et la bibliothèque conserve les relations et le contenu du sous-arbre.
- Le retrait de la bibliothèque active peut masquer une branche et tous ses
  descendants sans effacer les fichiers d’origine. L’ordre projeté, les vues
  par tag, les cartes, l’historique et les associations visibles doivent
  n’offrir que des éléments actifs. Ce n’est ni une suppression de compte ni
  un effacement réglementaire. Les zones de stockage de sources d’origine
  restent hors du périmètre.

La future validation du point atomique doit tuer puis relancer le serveur
avant et après publication, vérifier qu’aucun lecteur ne voit un mélange,
rejouer une confirmation après une réponse perdue, et couvrir déplacements,
retraits et écritures concurrentes en contrôlant les UUID, descendants,
relations et octets de sources avant/après.
