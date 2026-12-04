# La Forge — module de réservation

Guide rapide pour installer le projet sur un nouvel ordinateur.

## Prérequis

- Node.js `22.23.5+`, `24.22.3+` ou `26.13.1+`.
- pnpm version `9`, `10` ou `11`.
- Docker Desktop démarré.

## Installation

Dans un terminal :

```powershell
git clone <URL_DU_DEPOT>
cd <DOSSIER_DU_PROJET>
pnpm install
docker compose -f docker-compose.dev.yml up -d
Copy-Item .env.example .env
```

Ouvre ensuite `.env` et vérifie ces variables :

```dotenv
DATABASE_URL=postgres://postgres:<mot-de-passe-postgres>@localhost:5434/bookingLaforge
PAYLOAD_SECRET=<secret-aleatoire>
```

Remplace les valeurs entre chevrons. Le mot de passe doit être le même que dans `docker-compose.dev.yml`. Le code attend `DATABASE_URL` (et non `DATABASE_URI`). Ne partage pas ton fichier `.env`.

### Envoi des e-mails de réservation avec Gmail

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

Démarre le site :

```powershell
pnpm dev
```

- Site : [http://localhost:3000](http://localhost:3000)
- Démonstration du module : [http://localhost:3000/demo](http://localhost:3000/demo)
- Administration Payload : [http://localhost:3000/admin](http://localhost:3000/admin)

La démo configure le provider `request`, mais son endpoint est volontairement un exemple : configure un webhook accessible avant de tester un envoi réel.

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

`privacyUrl` est obligatoire. Pour masquer le composant sur un site, configure `enabled: false`. Les modes Demande et Cal.com sont disponibles ; le mode Payload reste à développer.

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

### Artisan — réservation native Payload

```ts
const artisanBooking = {
  provider: "payload",
  title: "Demander une intervention",
  privacyUrl: "/confidentialite",
  payload: {
    apiBase: "/api/booking",
    autoConfirm: false,
  },
};
```

En mode Payload, les prestations, horaires et capacités devront être gérés dans l’administration Payload. Le plugin étant à développer, ce mode ne doit pas encore être activé sur un site réel.

## Scripts disponibles

```powershell
docker compose -f docker-compose.dev.yml down
```

## Commandes utiles

```powershell
pnpm exec playwright install chromium
```

## Contrat JSON du mode Demande

Le provider `request` envoie un `POST` JSON vers `request.endpoint`. Le succès du navigateur dépend d’une réponse HTTP `2xx`.

```json
{
  "site": "restaurant-exemple.fr",
  "service": "table",
  "date": "2027-01-14",
  "slot": "19:00",
  "name": "Marie Martin",
  "email": "marie@example.com",
  "phone": "0600000000",
  "message": "",
  "extra": {},
  "consent": true,
  "submittedAt": "2027-01-10T09:12:00.000Z"
}
```

Ce mode crée une **demande**, pas une réservation confirmée : le créneau n’est pas bloqué et le client doit confirmer manuellement. Le webhook doit effectuer ses propres contrôles et appliquer l’anti-spam côté serveur.

## Documentation de référence

Le périmètre fonctionnel et les critères de recette sont définis dans le document « Spec : module de réservation pour les sites vitrines La Forge ».
