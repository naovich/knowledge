# E1-US08 : prévisualiser le retrait de la bibliothèque active

La fonction pure `previewLibraryArchive(snapshot, target)` calcule, sans rien écrire,
la cible exacte `(type, UUID)`, ses descendants réels dans l'ordre de la bibliothèque,
les chemins et les totaux par type (cible comprise). Elle requiert un arbre actif
complet du même périmètre et une projection exhaustive, contrôlée par le serveur,
des liens simples, affectations de tags et rattachements de sources visibles.
Les extrémités de ces liens doivent déjà avoir été résolues dans cet arbre par
l'adaptateur ; une projection incomplète ou incohérente est refusée.

Les impacts listent les associations à rendre invisibles. Leurs tags et sources
d'origine ne sont pas supprimés, comme tous les autres tags/sources et le compte.
La notion reliée située hors de la branche et les ancêtres qui deviennent vides
ne sont pas retirés. Ce mécanisme n'est pas une procédure RGPD.

Sans transaction, l'état reste seulement `confirmation_required`. L'empreinte
SHA-256 déterministe couvre la cible, la structure et les identités des références
projetées ; elle ne vaut ni autorisation ni preuve d'une confirmation et ne couvre
pas la modification d'un contenu hors des champs projetés. La publication réelle
nécessite un modèle d'archivage, une collecte transactionnelle de l'instantané
et de ses révisions (dont tous les autres lecteurs/relations concernés), une
confirmation explicite liée à la session et à la portée, la revérification avant
écriture atomique, et des tests de visibilité immédiate dans les vues E1.
Les relations typées, notes, avis et autres références éventuelles ne sont pas
inventoriés par cette prévisualisation : leurs règles d'accès doivent être
arrêtées et vérifiées avant d'activer une mutation. Aucun endpoint, stockage ou
suppression réelle n'est ajouté ici.
