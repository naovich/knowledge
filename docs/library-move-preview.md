# Prévisualisation structurelle d'un déplacement dans Knowledge

Prérequis de **E1-US07**, sans route, application du plan ni choix de stockage. Le module `planLibraryMove` travaille sur un instantané complet en mémoire, fourni par l'appelant, où chaque entrée donne son type, son UUID, son nom, son parent canonique et sa position parmi ses frères. Il ne consulte et ne modifie aucun fichier ni magasin. Le drapeau `complete: true` est une exigence de l'appelant, pas une preuve de complétude déduite par le code.

- Un transfert déplace un cours sous un domaine, un module sous un cours, un chapitre sous un module, une section sous un chapitre ou une notion sous une section. Un domaine ne reçoit jamais de parent ; seul son ordre à la racine peut être prévisualisé. La destination est le **nouveau parent**, ou `null` pour la racine.
- L'identité est le couple **type + UUID**, jamais le libellé ni le chemin passé. L'instantané est refusé si des occurrences partagent le même couple, si un parent manque ou contredit la hiérarchie, ou si des positions ne sont pas denses à partir de zéro. Un transfert vers soi-même ou un descendant est refusé. Une même chaîne UUID dans deux types ne suffit pas à confondre deux objets.
- L'indice demandé est la position finale, après retrait éventuel de l'élément dans la même liste. Sans indice, un transfert ajoute en fin de destination ; choisir le même parent sans changer l'ordre produit explicitement `no_op`. Les anciennes et nouvelles listes ordonnées sont fournies, y compris les décalages nécessaires chez les frères.
- Un transfert conserve son nom exact, sauf collision dans le parent de destination. La comparaison normalise NFC, la casse française et les espaces ; elle ne confond pas deux identités. En cas de collision, `rename_required` donne les frères concernés et le chemin de destination. Seul un nom non conflictuel proposé explicitement permet de poursuivre ; un renommage sans collision relève de l'édition.
- Le plan prévisualise le chemin canonique complet avant/après pour l'élément transféré et tous ses descendants, dans l'ordre. Seul le parent direct de la racine déplacée change, ainsi que son contexte d'affichage et éventuellement son nom. Les descendants conservent leurs UUID, leur parent direct, leur ordre relatif et leur nom. Un simple réordonnancement n'affecte pas les chemins des descendants.

## Avant d'autoriser une mutation réelle

Il faut construire et valider cet instantané depuis un point transactionnel fiable, puis vérifier au moment de la confirmation que les chemins, positions, noms, descendants et relations concernés n'ont pas changé. Ni la prévisualisation ni le résolveur de lecture canonique ne sont un jeton de confirmation. Une future publication atomique doit coordonner l'arbre et les relations arrimées à l'ancienne portée (liens simples, tags, pièces et sources, notes, historique pertinent) ; elle ne doit pas renommer les fichiers des magasins un à un. Les originaux et leurs octets doivent rester intacts.

Vérifier réexécution après réponse perdue, accès concurrents, reprise après panne et lectures cohérentes selon [les contraintes d'identité canonique](../ARCHI/backend/identite-canonique-bibliotheque.md). Aucun transfert effectif, écran de confirmation, conservation relationnelle durable ni réparation de chemins n'est livré ici. E1-US07 reste ouvert.

## Adaptateur de l'arbre actif (toujours sans mutation)

`previewLibraryMove({ before, after, tree }, choice)` convertit les groupes dans
l'ordre réel du serveur, avec une limite de 500 éléments. Il attend exclusivement
la réponse **complète** non tronquée de l'arbre depuis sa racine
(`parentScope: null`). Les identifiants sont vérifiés par type et les champs
de contexte doivent correspondre à leurs vrais ancêtres.

L'appelant doit observer une génération inactive **avant et après** la collecte
complète : `null` signifie qu'une écriture locale est en cours ; les valeurs
différentes indiquent un changement concurrent. Ces situations ne produisent
pas de plan. La génération n'est pas calculée à partir d'une requête client.
Le SHA-256 compare uniquement la structure (types, identifiants, parents,
noms et positions), stable pour un même arbre à des générations différentes.
Une empreinte et un plan `advisory` ne sont pas un verrou, une preuve de
confirmation, ni un ticket d'autorisation.

L'adaptateur ne collecte aucun fichier et n'installe ni route ni horloge. Avant
exposition, l'appelant doit brancher les observations de l'horloge sur les vraies
écritures, refuser les collectes illisibles et vérifier les limites des lectures
des fichiers sous-jacents (la limite de 500 borne seulement la projection).
L'application réelle du déplacement, les références multi-fichiers (tags,
liens, sources), l'isolation inter-processus et la confirmation restent
hors périmètre.
