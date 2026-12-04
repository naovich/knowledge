# Prototype de publication atomique pour le pilote

Prérequis de test pour E1-US07 et E1-US08. Le prototype n’est raccordé à
aucune route ni à aucun magasin existant et ne migre pas les données.

Le fichier privé contient une enveloppe JSON versionnée : génération et charge
utile validée par le décodeur du futur consommateur. Une lecture vérifie la
portée privée, refuse liens symboliques/fichiers spéciaux et charge au maximum
la limite configurée (+1 octet pour détecter un dépassement). Un fichier
absent a une génération virtuelle de zéro sans l’écrire ; un fichier présent
mais invalide n’est jamais traité comme un fichier manquant. Les écrivains du
même processus et du même chemin sont sérialisés. Un conflit rend la vraie
génération actuelle sans remplacer les octets. L’appelant lit puis actualise
ses modifications avant de réessayer.

Après validation, le prototype ouvre un fichier temporaire privé et exclusif
sur le même système de fichiers, écrit puis synchronise ses octets, et le
renomme atomiquement sur la destination. Le répertoire est ensuite synchronisé
si la plateforme le permet. Le statut de cette synchronisation distingue
synced, unsupported et failed : après le renommage, la nouvelle génération
est visible même si le dernier fsync ne peut pas garantir la persistance après
une coupure d’alimentation. Ne jamais annoncer dans ce cas que l’ancienne
génération est forcément restée en place. Le statut après fsync non disponible
ou en échec demande un contrôle avant une nouvelle opération. Une réponse
perdue après publication se traite par relecture de la génération. Si un
processus meurt avant le renommage, son fichier temporaire ne fait pas partie
de l’état visible ; il peut rester privé jusqu’au nettoyage explicite, serveur
arrêté. Ne jamais lancer un nettoyage avec d’autres écrivains potentiels.

C’est un prototype POSIX pour un seul processus écrivain sur le stockage local
privé de confiance, pas un verrou entre processus ni un mécanisme pour systèmes
de fichiers réseau. Les tests de terminaison de processus démontrent la
cohérence de visibilité, pas une simulation de coupure électrique. Une
utilisation exige également que le répertoire de stockage et sa propre entrée
dans le parent aient été durablement provisionnés. Le dernier fsync porte
sur le répertoire contenant le snapshot, pas sur la création de toute
l’arborescence.

## Frontière d’une future migration

Les magasins actuels ne partagent pas le même point de publication : les
cours sont indexés par domaine, la structure par domaine/cours, les notions
par domaine/cours/section, les notes par une empreinte de la portée. Les
liens simples et rattachements comprennent aussi des chemins historiques.
Choisir un nom de destination sans déplacer ensemble ces références peut faire
disparaître ou dupliquer temporairement le contenu ; des renommages
séquentiels ne sont pas un remplacement pour une transaction.

Le futur format du pilote devra préparer et vérifier le nouvel ensemble :
identités immuables, arbre, rattachements, liens et notes, puis faire lire
toutes les vues et opérations concurrentes à travers une génération commune.
Prévoir sauvegarde, mode lecture seule pour la migration et retour contrôlé
avant accès aux écritures. Les sources originales indépendantes restent
intactes : seuls leurs liens aux éléments de la structure sont concernés.
La suppression produit retire un élément de la bibliothèque active sans
confondre cette action avec un effacement d’origine ou de compte.

Ce prototype démontre un point de publication possible ; le choix d’un
format unifié pour le pilote et le choix d’un stockage de production restent
ouverts. La taille bornée du snapshot et le contrat mono-processus doivent
être évalués avant toute adoption, notamment si les notions, notes et
relations agrégées deviennent volumineuses.
