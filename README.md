# RappelChat

Site de discussion privé, prêt pour Netlify (HTML + une fonction serverless + Netlify Blobs pour stocker les messages).

## Déploiement

1. Mets ce dossier sur GitHub puis "Add new site > Import from Git" sur Netlify
   (ou glisse le dossier via la CLI : `npm i -g netlify-cli && netlify deploy --prod`).
   Le glisser-déposer simple sur app.netlify.com ne marche PAS : il faut déployer les fonctions.
2. Site configuration > Environment variables : crée ces variables
   - `ADMIN_COMPTE` : code de l'admin
   - `1_COMPTE`, `2_COMPTE`, `3_COMPTE`, `4_COMPTE` : codes des 4 autres comptes
3. Redéploie (Deploys > Trigger deploy).

## Format des variables

- `monCode123` : le pseudo affiché est "Admin" / "Compte 1" / ...
- `Marie|monCode123` : pseudo "Marie", code de connexion `monCode123`

Chaque code doit être différent. On se connecte en tapant uniquement son code.

## Conversations privées

- Au départ, personne n'a de conversation.
- Pour en créer une, on écrit le pseudo de la personne (champ "Pseudo à inviter") : elle reçoit une demande.
- Elle peut Accepter ou Refuser. Tant qu'elle n'a pas accepté, aucun message ne peut être envoyé.
- Chaque conversation est à deux, privée : personne d'autre (admin compris) ne la voit.
- On peut supprimer ses propres messages, ou supprimer toute la conversation (pour les deux).
- Les pseudos viennent des variables : `Marie|code` donne le pseudo "Marie". Sans pseudo, ce sont "Admin", "Compte 1"... Les pseudos doivent être différents.

Optionnel : `SESSION_SECRET` (chaîne aléatoire) pour signer les sessions ; sinon elle est dérivée des codes.
Changer un code déconnecte automatiquement ce compte.
