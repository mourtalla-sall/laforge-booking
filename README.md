# La Forge — module de réservation

Un module de prise de rendez-vous pour les sites vitrines, avec une administration Payload.

## Démarrer

Il te faut Node.js 22.23.5 ou plus (24 à partir de 24.22.3, 26 à partir de 26.13.1), pnpm (9, 10 ou 11) et Docker Desktop démarré.

```powershell
git clone https://github.com/mourtalla-sall/laforge-booking.git
cd laforge-booking
pnpm install
docker compose -f docker-compose.dev.yml up -d
Copy-Item .env.example .env
```

Dans `.env`, remplis ces variables :

| Variable | Valeur |
|---|---|
| `DATABASE_URL` | Remplace `<mot-de-passe-postgres>` par celui de `docker-compose.dev.yml` |
| `PAYLOAD_SECRET` | Une longue chaîne aléatoire |
| `SMTP_USER` | L'adresse Gmail qui envoie les e-mails |
| `SMTP_PASS` | Un [mot de passe d'application Google](https://myaccount.google.com/apppasswords), pas le mot de passe du compte |
| `BOOKING_EMBED_ORIGINS` | Facultatif : sites autorisés à afficher le module ([voir plus bas](#ajouter-le-module-à-un-site-nextjs-ou-astro-existant)) |

**L'e-mail est obligatoire :** sans `SMTP_USER` et `SMTP_PASS`, le site s'ouvre mais refuse toutes les réservations.

Puis lance le site :

```powershell
pnpm dev
```

- Site : http://localhost:3000
- Administration : http://localhost:3000/admin (crée ton compte à la première visite)
- Démos : [/demo](http://localhost:3000/demo), [/demo/calcom](http://localhost:3000/demo/calcom), [/demo/payload](http://localhost:3000/demo/payload)

Ne committe jamais `.env`.

## Configurer les réservations

Dans l'administration, groupe **Réservations** :

1. **Booking Services** : crée une prestation. Pour qu'elle apparaisse sur `/demo`, donne-lui un identifiant public, par exemple `p1`.
   Elle est ouverte d'office du lundi au vendredi, de 9h à 18h. Pour un jour férié, des congés ou un samedi exceptionnel, ajoute un **Jour d'exception** dans la prestation.
2. **Booking Availabilities** : modifie ses horaires habituels, **une ligne par jour ouvert**. Un jour sans horaire n'est pas réservable.
3. **Réservation** : renseigne l'e-mail de l'établissement et le lien de confidentialité. Pour `/demo`, ajoute aussi l'URL du **Webhook des demandes Request** (en local : `http://localhost:3000/test-webhook`).

Chaque demande arrive dans **Booking Reservations**. Utilise les boutons **Confirmer** ou **Annuler** de la liste : le client est prévenu par e-mail.

## Les trois modes

| Mode | À utiliser pour |
|---|---|
| `request` | Recevoir des demandes, à confirmer par l'établissement |
| `payload` | Gérer l'agenda et les places dans Payload |
| `calcom` | Afficher un agenda Cal.com existant |

Exemple minimal :

```tsx
import Booking from "@/components/booking/Booking";

<Booking config={{ provider: "payload", privacyUrl: "/confidentialite" }} />
```

## Ajouter le module à un site Next.js ou Astro existant

Ce serveur garde l'administration, les e-mails et Stripe. Le site du client n'affiche qu'un bloc, avec deux lignes de code, sans rien installer.

1. Dans le `.env` de ce serveur, autorise l'adresse du site client (plusieurs adresses séparées par des virgules), puis redémarre :

   ```env
   BOOKING_EMBED_ORIGINS=https://site-du-client.fr,http://localhost:4321
   ```

2. Dans le site client, à l'endroit voulu (remplace `https://reservation.exemple.fr` par l'adresse de ce serveur) :

   **Next.js** (`app/reserver/page.tsx` par exemple)

   ```tsx
   import Script from "next/script";

   export default function Page() {
     return (
       <>
         <div data-laforge-booking data-primary="#1F4E4A" />
         <Script src="https://reservation.exemple.fr/embed.js" strategy="afterInteractive" />
       </>
     );
   }
   ```

   **Astro** (`src/pages/reserver.astro` par exemple)

   ```astro
   <div data-laforge-booking data-primary="#1F4E4A"></div>
   <script is:inline src="https://reservation.exemple.fr/embed.js" async></script>
   ```

Options facultatives sur le bloc : `data-primary` (couleur, ex. `#1F4E4A`), `data-radius` (arrondi, ex. `12px`), `data-title` (titre). Sans elles, les réglages de l'administration s'appliquent.

Le bloc prend la hauteur de son contenu. Pour payer, le client passe sur Stripe, puis un lien « Retour au site » le ramène sur la page de départ. Un site absent de `BOOKING_EMBED_ORIGINS` ne peut pas afficher le module.

## Paiement (facultatif)

Le paiement passe par Stripe, au prix complet ou avec un acompte de 50 %. Il s'active dans **Réservation**, puis sur chaque prestation. Annuler une réservation payée rembourse le client automatiquement.

Pour tester en local, avec un compte Stripe en mode test et [Stripe CLI](https://docs.stripe.com/stripe-cli) :

1. Mets ta clé `sk_test_...` dans `STRIPE_SECRET_KEY`, dans `.env`.
2. Connecte-toi avec `stripe login`, puis lance cette commande et laisse le terminal ouvert :
   ```powershell
   stripe listen --forward-to localhost:3000/api/booking/stripe-webhook
   ```
3. Copie le `whsec_...` affiché dans `STRIPE_WEBHOOK_SECRET`, puis relance `pnpm dev`.
4. Coche **Paiements Stripe activés** dans **Réservation**, et **Demander un paiement en ligne** sur la prestation, avec son prix.
5. Paie avec la carte `4242 4242 4242 4242`, une date future et n'importe quel CVC.

Pour la mise en ligne ou pour encaisser sur le compte Stripe d'un client, suis la [configuration Stripe complète](docs/details.md#paiements-stripe).

## En cas de problème

| Symptôme | À vérifier |
|---|---|
| Une prestation n'apparaît pas sur `/demo` | Elle est active et a un identifiant public |
| Un jour n'est pas cliquable | Il a un horaire dans **Booking Availabilities** |
| La réservation reste « En attente de paiement » | `stripe listen` est lancé et `STRIPE_WEBHOOK_SECRET` est le bon. Sinon, le bouton **Confirmer** vérifie le paiement chez Stripe |
| Message « Configure un adaptateur e-mail » | `SMTP_USER` et `SMTP_PASS` sont remplis dans `.env` |
| Aucun e-mail ne part | `SMTP_PASS` est un mot de passe d'application de 16 caractères |
| `cannot connect to Postgres` | Docker Desktop est démarré |

## Commandes utiles

| Commande | Effet |
|---|---|
| `pnpm dev` | Lance le site en développement |
| `pnpm build` | Prépare la version de production |
| `pnpm lint` | Vérifie le code |
| `pnpm test:int` | Lance les tests d'intégration |
| `pnpm test:e2e` | Lance les tests dans un navigateur (la première fois : `pnpm exec playwright install chromium`) |
| `docker compose -f docker-compose.dev.yml down` | Arrête la base de données |

## Lancer la version de production avec Docker

Avec un `.env` rempli :

```powershell
docker compose up -d --build
```

Le site démarre sur http://localhost:3000, avec sa propre base, vide au départ. Pour une vraie mise en ligne, définis aussi `POSTGRES_PASSWORD` et mets l'adresse publique en `https` dans `BOOKING_PUBLIC_URL`.

## En savoir plus

[docs/details.md](docs/details.md) : e-mails, Stripe, options du composant, exemples par métier et format JSON des demandes.
