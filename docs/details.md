# Détails techniques

Complément du [README](../README.md) : e-mails, paiements, configuration du composant et format des demandes.

## Envoi des e-mails de réservation avec Gmail

L'adaptateur SMTP Gmail utilise l'adresse de `SMTP_USER` comme expéditeur et `Colcom` comme nom affiché. Il s'active lorsque `SMTP_USER` et `SMTP_PASS` sont renseignés. Pour l'utiliser, crée un mot de passe d'application Google (la validation en deux étapes doit être activée), puis ajoute-le dans `SMTP_PASS`. N'utilise pas le mot de passe normal du compte.

Ajoute ces variables dans `.env` en local et dans les variables secrètes de l'hébergeur en production :

```dotenv
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=<adresse-gmail>
SMTP_PASS=<mot-de-passe-d-application-google>
SMTP_FROM_NAME=Colcom
```

Ne partage pas et ne committe jamais le mot de passe d'application. L'utilisation d'une adresse Gmail personnelle ne garantit pas la réception en boîte principale ; pour une meilleure délivrabilité et une identité d'expéditeur liée à Colcom, utilise une adresse du domaine de l'entreprise avec SPF, DKIM et DMARC configurés.

### Éviter les spams en production

Les serveurs d'écoles et d'entreprises filtrent souvent les messages automatiques envoyés depuis un Gmail. Pour la mise en ligne :

1. Crée un compte chez un service d'envoi (Brevo, Resend, Mailjet…) et ajoute-y le domaine du site.
2. Copie dans le DNS du domaine les enregistrements SPF, DKIM et DMARC qu'il fournit, puis attends que le domaine soit validé.
3. Remplace les variables SMTP par celles du service :

```dotenv
SMTP_HOST=<serveur-smtp-du-service>
SMTP_PORT=587
SMTP_USER=<identifiant-smtp-du-service>
SMTP_PASS=<cle-smtp-du-service>
SMTP_FROM_NAME=<nom-de-l-etablissement>
SMTP_FROM_ADDRESS=reservation@<ton-domaine>
```

`SMTP_FROM_ADDRESS` doit appartenir au domaine validé. Laisse-la vide avec Gmail : l'adresse de `SMTP_USER` est alors utilisée.

## Paiements Stripe

Le paiement est facultatif par prestation. Dans **Réservations → Réservation**, l’admin peut saisir l’identifiant client, la clé secrète de la plateforme Stripe Connect et le secret du webhook, puis cliquer sur **Connecter mon compte Stripe**. Les clés API du compte commerçant ne sont pas demandées. Les identifiants de plateforme sont enregistrés dans Payload, visibles uniquement aux admins, mais ne sont pas chiffrés applicativement. On peut aussi les fournir côté serveur; les valeurs Payload ont priorité et l’environnement sert de repli.

Pour créer la connexion, l’application doit être enregistrée comme plateforme Stripe Connect et OAuth Connect doit être activé. Stripe recommande son flux d’onboarding Connect pour les nouvelles plateformes; vérifie l’éligibilité de ton compte avant la mise en production. Configure l’origine publique du site dans `.env` et dans les secrets de l'hébergeur :

```dotenv
BOOKING_PUBLIC_URL=http://localhost:3000
```

Dans les réglages OAuth Connect Stripe, déclare exactement l’URI de redirection `BOOKING_PUBLIC_URL/api/booking/stripe-connect/callback`. Utilise le client ID et la clé plateforme du même mode (test ou production). Les clés renseignées dans Payload sont visibles aux administrateurs et stockées sans chiffrement applicatif; ne saisis jamais les clés du compte commerçant dans ces champs.

Configure dans Stripe un webhook Connect vers `BOOKING_PUBLIC_URL/api/booking/stripe-webhook`, avec les événements `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` et `account.application.deauthorized`, en activant les événements des comptes connectés. Enregistre le secret de signature de cet endpoint dans `STRIPE_CONNECT_WEBHOOK_SECRET`.

Les anciennes variables `STRIPE_SECRET_KEY` et `STRIPE_WEBHOOK_SECRET` restent disponibles comme mode direct de compatibilité, mais ne sont pas nécessaires pour la connexion Connect. Ne les renseigne pas avec des clés de compte commerçant si tu utilises Connect.

Dans Payload, active **Paiements Stripe activés**, puis configure le prix numérique, **Demander un paiement en ligne** et le montant (100 % ou acompte de 50 %) sur chaque prestation. Le prix numérique est la source de vérité pour Stripe; le prix affiché est seulement informatif. Pour le provider **Demande**, configure aussi **Webhook des demandes Request** : le serveur appelle cette URL pour les demandes gratuites ou après confirmation du paiement pour les demandes payantes. Crée une prestation Payload active dont l'identifiant public correspond à l'identifiant de service du formulaire, par exemple `p1`. La propriété `paymentRequired` de la configuration du formulaire Request contrôle uniquement le libellé du bouton; Payload reste la source de vérité du paiement.

Les liens Checkout expirent après 30 minutes. Une réservation Payload payée reste en attente de validation manuelle par défaut; l'annulation d'une réservation payée déclenche un remboursement automatique. Si ce remboursement échoue, la réservation affiche **Échec** avec le détail de l'erreur : enregistre-la à nouveau pour le relancer. Annuler une réservation en attente de paiement désactive son lien Stripe ; un paiement reçu malgré tout est remboursé. Les paiements Cal.com restent configurés dans Cal.com, événement par événement, et ne passent pas par le Checkout Stripe de ce module.

## Utilisation du composant

```tsx
import Booking from "@/components/booking/Booking";

export default function BookingSection() {
  return (
    <Booking
      config={{
        provider: "request",
        title: "Prendre rendez-vous",
        privacyUrl: "/confidentialite",
        services: [
          { id: "consultation", label: "Consultation découverte", duration: 30 },
        ],
        request: {
          endpoint: "https://example.com/webhook/booking",
          slots: ["09:00", "10:00", "14:00", "15:00"],
          closedDays: [0],
          minDelayDays: 1,
          maxDelayDays: 60,
        },
        theme: {
          primary: "#1f4e4a",
          radius: "12px",
        },
      }}
    />
  );
}
```

`privacyUrl` est obligatoire. Pour masquer le composant sur un site, configure `enabled: false`. Les modes Demande, Cal.com et Payload sont disponibles.

Dans l’administration Payload, le global **Réservation** permet aussi de gérer les formulaires intégrés : **Formulaire de démonstration activé** contrôle `/` et `/demo`, et **Formulaire Cal.com activé** contrôle `/demo/calcom`. Ces deux cases sont indépendantes ; le commutateur général **Module de réservation activé** désactive les deux ainsi que les routes Payload. Désactiver l’intégration Cal.com sur le site ne désactive pas l’événement Cal.com lui-même.

En développement, Payload synchronise le schéma au démarrage. La migration enregistrée est utilisée en production via `prodMigrations`.

Les demandes Payload restent en attente jusqu’à validation manuelle. L’admin reçoit un e-mail lui demandant de traiter la demande sous 24 h ; le client reçoit le délai annoncé, puis un e-mail de confirmation lorsque l’admin choisit le statut **Confirmée**. Le délai de 24 h est un engagement de traitement, sans rappel ni annulation automatique.

## Exemples de configuration client

### Restaurant — demande de réservation

```ts
const restaurantBooking = {
  provider: "request",
  title: "Réserver une table",
  privacyUrl: "/politique-de-confidentialite",
  services: [{ id: "table", label: "Réservation de table" }],
  request: {
    endpoint: "https://example.com/webhook/reservation-restaurant",
    slots: ["12:00", "12:30", "19:00", "19:30"],
    closedDays: [1],
    minDelayDays: 0,
    maxDelayDays: 30,
  },
};
```

### Coach — agenda Cal.com

```ts
const coachBooking = {
  provider: "calcom",
  title: "Réserver une séance",
  privacyUrl: "/confidentialite",
  calcom: {
    calLink: "coach/exemple",
    display: "inline", // ou "popup"
    buttonLabel: "Choisir un créneau",
    // origin: "https://cal.example.com", // facultatif, pour une instance personnalisée
  },
};
```

Remplace `coach/exemple` par le lien public de ton événement Cal.com. Le mode `inline` affiche le calendrier dans le composant ; le mode `popup` ne charge le script Cal.com qu’au clic. L’option `origin` est facultative et sert aux instances Cal.com personnalisées. `onEvent` peut recevoir les événements `open`, `success` et `error`.

Avec `collectAppointmentDetails: true`, un formulaire demande le mode (salon, domicile ou visio) avant d’afficher le calendrier, et l’adresse uniquement pour le domicile. Ces informations sont transmises à Cal.com dans les notes et les métadonnées de la réservation ; l’adresse est aussi préremplie comme lieu du rendez-vous.

### Artisan — réservation native Payload

```ts
const artisanBooking = {
  provider: "payload",
  title: "Demander une intervention",
  privacyUrl: "/confidentialite",
  payload: {
    apiBase: "/api/booking",
  },
};
```

En mode Payload, gère les prestations, horaires, capacités et disponibilités dans l’administration Payload. Une réservation payante n'est confirmée qu'après le webhook Stripe et reste soumise à validation manuelle par défaut.

## Contrat JSON du mode Demande

Le provider `request` envoie un `POST` JSON vers `request.paymentEndpoint` si cette option est configurée, sinon vers `request.endpoint`. Le succès du navigateur dépend d’une réponse HTTP `2xx`. Pour le flux Stripe intégré, `paymentEndpoint` doit viser `/api/booking/request-checkout`; cette route valide la demande, crée la réservation dans Payload et transmet au webhook d'établissement après paiement.

```json
{
  "requestToken": "22bea6f1-50e7-4e16-bc46-d314f994b851",
  "site": "restaurant-exemple.fr",
  "service": "table",
  "date": "2027-01-14",
  "slot": "19:00",
  "name": "Marie Martin",
  "email": "marie@example.com",
  "phone": "0600000000",
  "message": "",
  "appointmentMode": "domicile",
  "appointmentAddress": "10 rue des Fleurs, 75001 Paris",
  "extra": {},
  "consent": true,
  "submittedAt": "2027-01-10T09:12:00.000Z"
}
```

`appointmentMode` vaut `salon`, `domicile` ou `visio`. `appointmentAddress` est obligatoire uniquement pour `domicile` et doit rester vide pour les autres modes.

Avec un endpoint externe direct (`request.endpoint`), ce mode ne persiste pas la demande dans Payload et le webhook distant doit effectuer ses propres contrôles. Avec l'endpoint intégré `/api/booking/request-checkout`, la demande est enregistrée dans Payload, le créneau est bloqué et, si la prestation est payante, le webhook distant n'est appelé qu'après confirmation du paiement Stripe. La réservation reste en attente de validation manuelle par défaut.

L'endpoint intégré refuse (HTTP `409`) tout créneau hors des horaires de la prestation : ajoute donc ses plages dans **Réservations → Booking Availabilities**. Avec `slotsEndpoint: "/api/booking/slots"`, comme sur `/demo`, le formulaire ne propose que les heures libres ; sinon, garde `request.slots` et `closedDays` cohérents avec ces plages. Le rendez-vous doit tenir en entier dans une plage et ne pas chevaucher une autre réservation au-delà de la capacité.

## Documentation de référence

Le périmètre fonctionnel et les critères de recette sont définis dans le document « Spec : module de réservation pour les sites vitrines La Forge ».
