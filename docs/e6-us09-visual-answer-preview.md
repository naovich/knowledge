# Aperçu local d’une copie dans une question ouverte

Une question ouverte permet d’afficher une photo choisie sur l’appareil
ou prise depuis le sélecteur caméra du navigateur. Les formats acceptés
sont JPEG et PNG. La taille et les dimensions sont contrôlées avant
l’affichage. La copie reste en mémoire dans le navigateur, peut être
retirée et n’est pas récupérée après un changement de question, une pause
ou un rechargement.

Cette étape n’envoie ni le fichier ni son nom, et n’exécute ni OCR,
ni correction d’image. Le champ texte reste indépendant et seule sa
valeur est transmise par la soumission existante. Le navigateur
n’attribue aucun score visuel. L’intégration S1/S3 et la confirmation
des symboles incertains restent à mettre en œuvre.

## Relais de transcription locale, isolé

L’API de test peut être construite avec `revisionPhotoOcrEnabled: true`.
Le lanceur normal le laisse désactivé et l’aperçu du navigateur n’appelle
pas ce relais. Un POST sur la transcription exige la confirmation explicite
d’un envoi au service local S1 ainsi que l’identifiant et la révision
de la question ouverte active. Une question changée ou mise en pause
pendant le traitement invalide le résultat.

Le relais vérifie les limites du fichier avant de transmettre les octets
au S1 natif sur la boucle locale, sans nom d’origine ni identifiants de
séance. S1 peut créer un fichier temporaire pour son moteur OCR ; Knowledge
ne conserve pas la photo ni la transcription et ne soumet aucune réponse.
Le brouillon est toujours à contrôler. Même sans avertissement OCR, un signe
ou un caractère peut être mal lu. Aucun service externe et aucune note ne
sont utilisés par ce relais.

Lorsque la capacité locale est annoncée, un bouton distinct explique et
déclenche l’envoi à S1. Le texte lu apparaît dans un champ à part et doit
être relu, modifié si nécessaire, puis confirmé avant d’être copié dans
la réponse. Une modification du texte invalide la confirmation.
Le remplacement d’un texte déjà saisi est explicite et ne valide jamais
l’exercice. Retirer ou remplacer la copie annule l’attente et efface
le brouillon. Le lanceur normal ne rend toujours pas ce pilote accessible.
