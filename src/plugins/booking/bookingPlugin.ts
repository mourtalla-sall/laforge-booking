import {
  APIError,
  type CollectionConfig,
  type Config,
  type Endpoint,
  type GlobalConfig,
  type PayloadRequest,
  type Plugin,
} from "payload";
import Stripe from "stripe";
import { getAllowedReturnUrl } from "./embed";
import {
  isAppointmentMode,
  validate,
  type FormValues,
} from "../../components/booking/lib/validation";
import {
  appointmentsOverlap,
  calculateAvailableSlots,
  createReservationToken,
  isValidISODate,
  isValidReservationToken,
  isWithinAvailability,
  isWithinBookingRange,
  type AvailableSlot,
} from "./slot-utils";
import {
  calculateBookingPaymentAmount,
  createBookingCheckoutSession,
  getBookingStripe,
  getBookingStripeRequestOptions,
  getBookingStripeSecretKey,
  getBookingStripeWebhookSecret,
  isBookingStripeConfigured,
} from "./payment";
import {
  createStripeConnectAuthorizationUrl,
  createStripeConnectState,
  deauthorizeStripeConnectAccount,
  exchangeStripeConnectAuthorizationCode,
  getStripeConnectClientId,
  getStripeConnectPlatformSecretKey,
  getStripeConnectRedirectUri,
  getStripeConnectWebhookSecret,
  isStripeConnectAuthorizationConfigured,
  isValidStripeConnectState,
} from "./stripe-connect";
import type {
  PayloadBookingReservation,
  PayloadBookingService,
  PayloadBookingSettings,
} from "./types";

type BookingPluginOptions = {
  enabled?: boolean;
};

const serviceSlug = "booking-services";
const availabilitySlug = "booking-availability";
const reservationSlug = "booking-reservations";
const settingsSlug = "booking-settings";
const slotTokenTTLMinutes = 30;
const emailAdapterError = "Configure un adaptateur e-mail dans Payload avant d’accepter les réservations.";

const defaultOpenWeekdays = ["1", "2", "3", "4", "5"] as const;
const defaultOpeningHours = { startTime: "09:00", endTime: "18:00" };

const adminOnly = ({ req }: { req: { user?: unknown } }) => Boolean(req.user);

function appointmentModeLabel(mode: PayloadBookingReservation["appointmentMode"]): string {
  if (mode === "salon") return "Au salon";
  if (mode === "domicile") return "À domicile";
  if (mode === "visio") return "En visio";
  return "Non précisé";
}

function appointmentAddressLine(reservation: PayloadBookingReservation): string {
  return reservation.appointmentMode === "domicile" && reservation.appointmentAddress
    ? `\nAdresse du rendez-vous : ${reservation.appointmentAddress}`
    : "";
}

export function withValidationDeadline(message: string | null | undefined): string {
  const text = message?.trim() || "Votre demande a bien été reçue et reste en attente de validation.";
  return /\b24\s*(?:h|heures?)\b/i.test(text)
    ? text
    : `${text} L’établissement vous répondra sous 24 h.`;
}

/** Lit le paiement chez Stripe, pour confirmer une réservation même si le webhook n’est pas arrivé. */
async function getPaidCheckout(
  req: PayloadRequest,
  reservation: Partial<PayloadBookingReservation>,
): Promise<{ paymentIntentId?: string }> {
  const refuse = (message: string) => new APIError(message, 409, undefined, true);
  if (!reservation.stripeCheckoutSessionId) {
    throw refuse("Aucun paiement Stripe n’est associé à cette réservation.");
  }

  let session: Stripe.Checkout.Session;
  try {
    const settings = await req.payload.findGlobal({
      slug: settingsSlug,
      overrideAccess: true,
      req,
    });
    session = await getBookingStripe(
      settings,
      reservation.stripeAccountId,
    ).checkout.sessions.retrieve(
      reservation.stripeCheckoutSessionId,
      {},
      getBookingStripeRequestOptions(settings, reservation.stripeAccountId),
    );
  } catch (error) {
    req.payload.logger.error({ err: error }, "Failed to check a booking payment with Stripe.");
    throw refuse("Impossible de vérifier le paiement auprès de Stripe. Réessaie dans un instant.");
  }

  if (session.payment_status !== "paid") {
    throw refuse("Le client n’a pas encore payé : la réservation ne peut pas être confirmée.");
  }
  if (
    session.amount_total !== reservation.paymentAmount ||
    session.currency?.toLowerCase() !== reservation.paymentCurrency?.toLowerCase()
  ) {
    throw refuse("Le montant payé chez Stripe ne correspond pas à celui de la réservation.");
  }
  return {
    paymentIntentId:
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id,
  };
}

async function isBookingEnabled(req: PayloadRequest): Promise<boolean> {
  const settings = await req.payload.findGlobal({
    slug: settingsSlug,
    overrideAccess: true,
    req,
  });
  return settings.enabled !== false;
}

const bookingServices: CollectionConfig<"booking-services"> = {
  slug: serviceSlug,
  admin: {
    useAsTitle: "title",
    defaultColumns: ["title", "durationMinutes", "price", "capacityPerSlot", "active", "actions"],
    group: "Réservations",
    description: "Une nouvelle prestation est ouverte du lundi au vendredi, de 9h à 18h. Modifie ces horaires dans Booking Availabilities.",
  },
  access: {
    read: async ({ req }) => {
      if (req.user) return true;
      return (await isBookingEnabled(req)) ? { active: { equals: true } } : false;
    },
    create: adminOnly,
    update: adminOnly,
    delete: adminOnly,
  },
  fields: [
    {
      name: "publicId",
      label: "Identifiant public",
      type: "text",
      unique: true,
      admin: { description: "Identifiant utilisé par le mode Demande, par exemple p1." },
    },
    { name: "title", label: "Nom de la prestation", type: "text", required: true },
    { name: "description", label: "Description", type: "textarea" },
    {
      name: "durationMinutes",
      label: "Durée (minutes)",
      type: "number",
      required: true,
      min: 5,
      max: 1440,
      defaultValue: 30,
      validate: (value: unknown) =>
        typeof value === "number" && Number.isInteger(value) && value >= 5
          ? true
          : "La durée doit être un nombre entier de minutes supérieur ou égal à 5.",
    },
    { name: "price", label: "Prix affiché", type: "text" },
    {
      name: "priceAmount",
      label: "Prix total pour Stripe (€)",
      type: "number",
      min: 0,
      validate: (value: unknown) =>
        value === undefined ||
        value === null ||
        (typeof value === "number" &&
          Number.isFinite(value) &&
          value >= 0 &&
          Number.isSafeInteger(Math.round(value * 100)))
          ? true
          : "Le prix doit être un montant positif avec au plus deux décimales.",
      admin: { description: "Montant numérique utilisé pour calculer le paiement. Laisser vide pour une prestation gratuite." },
    },
    {
      name: "paymentRequired",
      label: "Demander un paiement en ligne",
      type: "checkbox",
      defaultValue: false,
    },
    {
      name: "paymentMode",
      label: "Montant à encaisser",
      type: "select",
      defaultValue: "full",
      options: [
        { label: "Prix complet (100 %)", value: "full" },
        { label: "Acompte (50 %)", value: "half" },
      ],
      admin: { condition: (_, siblingData) => siblingData?.paymentRequired === true },
    },
    {
      name: "capacityPerSlot",
      label: "Places par créneau",
      type: "number",
      required: true,
      min: 1,
      max: 100,
      defaultValue: 1,
      validate: (value: unknown) =>
        typeof value === "number" && Number.isInteger(value) && value >= 1
          ? true
          : "La capacité doit être un nombre entier supérieur ou égal à 1.",
    },
    {
      name: "active",
      label: "Proposer cette prestation",
      type: "checkbox",
      defaultValue: true,
      required: true,
    },
    {
      name: "exceptions",
      label: "Jours d’exception",
      labels: { singular: "Jour d’exception", plural: "Jours d’exception" },
      type: "array",
      admin: {
        description: "Ferme une date (jour férié, congés) ou ouvre-la exceptionnellement, par exemple un samedi. Remplace les horaires habituels ce jour-là.",
      },
      fields: [
        {
          name: "date",
          label: "Date",
          type: "text",
          required: true,
          admin: { placeholder: "AAAA-MM-JJ" },
          validate: (value: unknown) =>
            typeof value === "string" && isValidISODate(value)
              ? true
              : "Utilise une date valide au format AAAA-MM-JJ.",
        },
        {
          name: "type",
          label: "Ce jour-là",
          type: "select",
          required: true,
          defaultValue: "closed",
          options: [
            { label: "Fermé", value: "closed" },
            { label: "Ouvert exceptionnellement", value: "open" },
          ],
        },
        {
          name: "startTime",
          label: "Ouverture",
          type: "text",
          defaultValue: defaultOpeningHours.startTime,
          admin: {
            placeholder: "09:00",
            condition: (_, siblingData) => siblingData?.type === "open",
          },
          validate: (value: unknown) =>
            typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
              ? true
              : "Utilise le format HH:mm, par exemple 09:00.",
        },
        {
          name: "endTime",
          label: "Fermeture",
          type: "text",
          defaultValue: defaultOpeningHours.endTime,
          admin: {
            placeholder: "18:00",
            condition: (_, siblingData) => siblingData?.type === "open",
          },
          validate: (value: unknown, { siblingData }: { siblingData: unknown }) => {
            if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
              return "Utilise le format HH:mm, par exemple 18:00.";
            }
            const start = isRecord(siblingData) ? siblingData.startTime : undefined;
            return typeof start === "string" && value <= start
              ? "L’heure de fermeture doit être après l’heure d’ouverture."
              : true;
          },
        },
      ],
    },
    {
      name: "actions",
      label: "Actions",
      type: "ui",
      admin: {
        components: { Cell: "@/plugins/booking/ServiceActionsCell#ServiceActionsCell" },
        disableListColumn: false,
      },
    },
  ],
  hooks: {
    beforeDelete: [
      async ({ id, req }) => {
        const reservations = await req.payload.count({
          collection: reservationSlug,
          where: { service: { equals: id } },
          overrideAccess: true,
          req,
        });
        if (reservations.totalDocs > 0) {
          throw new APIError(
            "Cette prestation a des réservations, elle ne peut pas être supprimée. Pour la retirer du site, décoche « Proposer cette prestation ».",
            409,
            undefined,
            true,
          );
        }
        // La base refuse de supprimer une prestation encore liée à des horaires.
        await req.payload.delete({
          collection: availabilitySlug,
          where: { service: { equals: id } },
          overrideAccess: true,
          req,
        });
      },
    ],
    afterChange: [
      async ({ doc, operation, req }) => {
        if (operation !== "create") return doc;
        for (const weekday of defaultOpenWeekdays) {
          await req.payload.create({
            collection: availabilitySlug,
            data: { service: doc.id, weekday, ...defaultOpeningHours },
            overrideAccess: true,
            req,
          });
        }
        return doc;
      },
    ],
  },
};

const bookingAvailability: CollectionConfig<"booking-availability"> = {
  slug: availabilitySlug,
  admin: {
    useAsTitle: "startTime",
    defaultColumns: ["service", "weekday", "startTime", "endTime"],
    group: "Réservations",
    description: "Horaires habituels : une ligne par jour et par plage. Pour une date précise, utilise plutôt les jours d’exception de la prestation.",
  },
  access: {
    read: async ({ req }) => req.user ? true : isBookingEnabled(req),
    create: adminOnly,
    update: adminOnly,
    delete: adminOnly,
  },
  hooks: {
    beforeValidate: [
      ({ data }) => {
        if (data?.startTime && data.endTime && data.endTime <= data.startTime) {
          throw new Error("L’heure de fermeture doit être après l’heure d’ouverture.");
        }
        return data;
      },
    ],
    beforeChange: [
      async ({ data, originalDoc, req }) => {
        if (!data) return data;
        const serviceId =
          typeof data.service === "number"
            ? data.service
            : typeof data.service === "object" && data.service
              ? data.service.id
              : undefined;
        if (!serviceId || !data.weekday || !data.startTime || !data.endTime) return data;

        const existing = await req.payload.find({
          collection: availabilitySlug,
          where: {
            and: [
              { service: { equals: serviceId } },
              { weekday: { equals: data.weekday } },
            ],
          },
          depth: 0,
          limit: 500,
          overrideAccess: true,
          req,
        });
        const start = Number(data.startTime.slice(0, 2)) * 60 + Number(data.startTime.slice(3));
        const end = Number(data.endTime.slice(0, 2)) * 60 + Number(data.endTime.slice(3));
        const overlap = existing.docs.some((item) => {
          if (item.id === originalDoc?.id) return false;
          const itemStart = Number(item.startTime.slice(0, 2)) * 60 + Number(item.startTime.slice(3));
          const itemEnd = Number(item.endTime.slice(0, 2)) * 60 + Number(item.endTime.slice(3));
          return start < itemEnd && end > itemStart;
        });
        if (overlap) throw new Error("Cette plage horaire chevauche déjà une autre plage de la prestation.");
        return data;
      },
    ],
  },
  fields: [
    {
      name: "service",
      label: "Prestation",
      type: "relationship",
      relationTo: serviceSlug,
      required: true,
    },
    {
      name: "weekday",
      label: "Jour de la semaine",
      type: "select",
      required: true,
      options: [
        { label: "Dimanche", value: "0" },
        { label: "Lundi", value: "1" },
        { label: "Mardi", value: "2" },
        { label: "Mercredi", value: "3" },
        { label: "Jeudi", value: "4" },
        { label: "Vendredi", value: "5" },
        { label: "Samedi", value: "6" },
      ],
    },
    {
      name: "startTime",
      label: "Ouverture",
      type: "text",
      required: true,
      admin: { placeholder: "09:00" },
      validate: (value: unknown) =>
        typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
          ? true
          : "Utilise le format HH:mm, par exemple 09:00.",
    },
    {
      name: "endTime",
      label: "Fermeture",
      type: "text",
      required: true,
      admin: { placeholder: "17:00" },
      validate: (value: unknown) =>
        typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
          ? true
          : "Utilise le format HH:mm, par exemple 17:00.",
    },
    {
      name: "closedDates",
      label: "Fermetures exceptionnelles",
      type: "array",
      fields: [
        {
          name: "date",
          label: "Date fermée",
          type: "text",
          required: true,
          admin: { placeholder: "AAAA-MM-JJ" },
          validate: (value: unknown) =>
            typeof value === "string" && isValidISODate(value)
              ? true
              : "Utilise une date valide au format AAAA-MM-JJ.",
        },
      ],
    },
  ],
};

const bookingReservations: CollectionConfig<"booking-reservations"> = {
  slug: reservationSlug,
  admin: {
    useAsTitle: "name",
    defaultColumns: ["name", "serviceName", "date", "startTime", "status", "actions"],
    group: "Réservations",
    description: "Les réservations en attente occupent aussi une place.",
  },
  access: {
    read: adminOnly,
    create: () => false,
    update: adminOnly,
    delete: adminOnly,
  },
  indexes: [
    {
      fields: ["service", "date", "startTime", "seatNumber"],
      unique: true,
    },
  ],
  fields: [
    {
      name: "service",
      label: "Prestation",
      type: "relationship",
      relationTo: serviceSlug,
      required: true,
    },
    { name: "serviceName", label: "Prestation (au moment de la réservation)", type: "text", required: true },
    {
      name: "date",
      label: "Date",
      type: "text",
      required: true,
      admin: { placeholder: "AAAA-MM-JJ" },
      validate: (value: unknown) =>
        typeof value === "string" && isValidISODate(value)
          ? true
          : "Utilise une date valide au format AAAA-MM-JJ.",
    },
    { name: "startTime", label: "Heure de début", type: "text", required: true },
    {
      name: "seatNumber",
      label: "Place réservée",
      type: "number",
      admin: { readOnly: true },
    },
    { name: "name", label: "Nom", type: "text", required: true },
    { name: "email", label: "E-mail", type: "email", required: true },
    { name: "phone", label: "Téléphone", type: "text", required: true },
    {
      name: "appointmentMode",
      label: "Mode de rendez-vous",
      type: "select",
      options: [
        { label: "Au salon", value: "salon" },
        { label: "À domicile", value: "domicile" },
        { label: "En visio", value: "visio" },
      ],
      admin: { readOnly: true },
    },
    {
      name: "appointmentAddress",
      label: "Adresse du rendez-vous",
      type: "textarea",
      admin: {
        readOnly: true,
        condition: (_, siblingData) => siblingData?.appointmentMode === "domicile",
      },
    },
    { name: "message", label: "Message", type: "textarea" },
    { name: "consent", label: "Consentement RGPD", type: "checkbox", required: true },
    {
    name: "provider",
    label: "Mode de réservation",
    type: "select",
    defaultValue: "payload",
    options: [
      { label: "Payload", value: "payload" },
      { label: "Demande", value: "request" },
    ],
    admin: { readOnly: true },
    },
    { name: "site", label: "Site d’origine", type: "text", admin: { readOnly: true } },
    { name: "externalServiceId", label: "Identifiant externe de prestation", type: "text", admin: { readOnly: true } },
    { name: "extra", label: "Champs complémentaires", type: "json", admin: { readOnly: true } },
    { name: "submittedAt", label: "Demande envoyée le", type: "date", admin: { readOnly: true } },
    {
    name: "requestToken",
    label: "Jeton de déduplication",
    type: "text",
    unique: true,
    admin: { hidden: true },
    },
    {
      name: "status",
      label: "Statut",
      type: "select",
      required: true,
      defaultValue: "pending",
      admin: {
        description: "À traiter sous 24 h. Le client reçoit automatiquement un e-mail quand le statut passe à Confirmée ou Annulée.",
      },
      options: [
        { label: "En attente de paiement", value: "pending_payment" },
        { label: "En attente", value: "pending" },
        { label: "Confirmée", value: "confirmed" },
        { label: "Annulée", value: "cancelled" },
      ],
    },
    {
      name: "paymentStatus",
      label: "Statut du paiement",
      type: "select",
      defaultValue: "not_required",
      options: [
        { label: "Non requis", value: "not_required" },
        { label: "En attente", value: "pending" },
        { label: "Payé", value: "paid" },
        { label: "Expiré", value: "expired" },
        { label: "Remboursé", value: "refunded" },
        { label: "Échec", value: "failed" },
      ],
      admin: { readOnly: true },
    },
    { name: "paymentAmount", label: "Montant encaissé (centimes)", type: "number", admin: { readOnly: true } },
    { name: "paymentCurrency", label: "Devise", type: "text", defaultValue: "eur", admin: { readOnly: true } },
    { name: "stripeCheckoutSessionId", label: "Session Stripe", type: "text", unique: true, admin: { readOnly: true } },
    { name: "stripePaymentIntentId", label: "Paiement Stripe", type: "text", unique: true, admin: { readOnly: true } },
    {
      name: "stripeAccountId",
      label: "Compte Stripe de la réservation",
      type: "text",
      access: { read: adminOnly },
      admin: { hidden: true, readOnly: true },
    },
    {
      name: "refundStatus",
      label: "Statut du remboursement",
      type: "select",
      defaultValue: "not_required",
      options: [
        { label: "Non requis", value: "not_required" },
        { label: "En cours", value: "pending" },
        { label: "Effectué", value: "succeeded" },
        { label: "Échec", value: "failed" },
      ],
      admin: {
        readOnly: true,
        description: "En cas d’échec, enregistre à nouveau la réservation annulée pour relancer le remboursement.",
      },
    },
    { name: "refundError", label: "Erreur de remboursement", type: "textarea", admin: { readOnly: true } },
    { name: "requestWebhookSentAt", label: "Webhook transmis le", type: "date", admin: { readOnly: true } },
    {
      name: "actions",
      label: "Actions",
      type: "ui",
      admin: {
        components: { Cell: "@/plugins/booking/ReservationActionsCell#ReservationActionsCell" },
        disableListColumn: false,
      },
    },
  ],
  hooks: {
    beforeChange: [
      async ({ data, operation, originalDoc, req }) => {
        const nextStatus = data.status ?? originalDoc?.status;
        const nextPaymentStatus = data.paymentStatus ?? originalDoc?.paymentStatus;
        if (
          operation === "update" &&
          originalDoc?.status === "cancelled" &&
          nextStatus !== "cancelled"
        ) {
          throw new Error("Une réservation annulée ne peut pas être réactivée. Crée une nouvelle réservation.");
        }
        if (nextStatus === "confirmed" && nextPaymentStatus === "pending") {
          const { paymentIntentId } = await getPaidCheckout(req, { ...originalDoc, ...data });
          data.paymentStatus = "paid";
          data.stripePaymentIntentId = paymentIntentId;
        }
        // Uniquement à l’entrée dans l’état « annulée et payée », ou pour relancer un échec :
        // sinon l’enregistrement du résultat du remboursement serait lui-même écrasé.
        if (
          nextStatus === "cancelled" &&
          nextPaymentStatus === "paid" &&
          (originalDoc?.status !== "cancelled" ||
            originalDoc?.paymentStatus !== "paid" ||
            originalDoc?.refundStatus === "failed")
        ) {
          data.refundStatus = "pending";
        }
        if (data.status === "cancelled") data.seatNumber = null;
        return data;
      },
    ],
    afterChange: [
      async ({ doc: changedDoc, operation, previousDoc, req }) => {
        let doc = changedDoc;
        const statusChanged = operation === "update" && previousDoc.status !== doc.status;
        const paymentCompleted =
          operation === "update" &&
          previousDoc.paymentStatus !== "paid" &&
          doc.paymentStatus === "paid";

        if (
          operation === "update" &&
          doc.status === "cancelled" &&
          doc.refundStatus === "pending" &&
          previousDoc.refundStatus !== "pending"
        ) {
          try {
            if (!doc.stripePaymentIntentId) {
              throw new Error("Aucun paiement Stripe n’est associé à cette réservation.");
            }
            const settings = await req.payload.findGlobal({
              slug: settingsSlug,
              overrideAccess: true,
              req,
            });
            const stripe = getBookingStripe(settings, doc.stripeAccountId);
            try {
              await stripe.refunds.create(
                { payment_intent: doc.stripePaymentIntentId },
                {
                  ...getBookingStripeRequestOptions(settings, doc.stripeAccountId),
                  // Stripe rejoue aussi les erreurs d’une même clé : chaque relance doit avoir la sienne.
                  idempotencyKey: `booking-refund-${doc.id}-${previousDoc.updatedAt}`,
                },
              );
            } catch (error) {
              // Déjà remboursée, par exemple depuis le tableau de bord Stripe.
              if (!isRecord(error) || error.code !== "charge_already_refunded") throw error;
            }
            doc = await req.payload.update({
              collection: reservationSlug,
              id: doc.id,
              data: { paymentStatus: "refunded", refundStatus: "succeeded", refundError: null },
              overrideAccess: true,
              req,
            });
          } catch (error) {
            req.payload.logger.error({ err: error, reservationId: doc.id }, "Automatic booking refund failed.");
            doc = await req.payload.update({
              collection: reservationSlug,
              id: doc.id,
              data: {
                refundStatus: "failed",
                refundError: error instanceof Error ? error.message : "Erreur inconnue de remboursement.",
              },
              overrideAccess: true,
              req,
            });
          }
        }

        if (operation !== "create" && !statusChanged && !paymentCompleted) return doc;
        if (doc.status === "pending_payment" && !paymentCompleted) return doc;
        if (req.payload.email.name === "console") {
          req.payload.logger.error(emailAdapterError);
          return doc;
        }

        const settings = await req.payload.findGlobal({
          slug: settingsSlug,
          overrideAccess: true,
          req,
        });
        const customerMessage =
          doc.status === "confirmed"
            ? settings.successMessage || "Votre réservation est confirmée."
            : doc.status === "cancelled"
              ? doc.paymentStatus === "expired"
                ? "Le délai de paiement a expiré. Votre réservation a été annulée et le créneau libéré."
                : doc.refundStatus === "succeeded"
                  ? "Votre réservation a été annulée et votre paiement remboursé."
                  : "Votre réservation a été annulée."
              : withValidationDeadline(settings.pendingMessage);
        const appointmentMode = `Mode de rendez-vous : ${appointmentModeLabel(doc.appointmentMode)}`;
        const emails: Promise<unknown>[] = [];
        if (
          (operation === "create" && doc.status !== "pending_payment") ||
          paymentCompleted ||
          (statusChanged && doc.status !== "pending_payment")
        ) {
          emails.push(req.payload.sendEmail({
            to: doc.email,
            subject:
              doc.status === "confirmed"
                ? "Réservation confirmée"
                : doc.status === "cancelled"
                  ? "Réservation annulée"
                  : "Demande de réservation reçue",
            text: `${doc.name},\n\n${customerMessage}\n\n${doc.serviceName} · ${doc.date} à ${doc.startTime}\n${appointmentMode}`,
          }));
        }

        const needsOwnerAction =
          doc.status !== "cancelled" &&
          // Confirmée à la main : l’établissement vient de la traiter, inutile de la lui signaler.
          ((operation === "create" && doc.status !== "pending_payment") ||
            (paymentCompleted && !req.user));
        if (needsOwnerAction && settings.notificationEmail) {
          emails.push(
            req.payload.sendEmail({
              to: settings.notificationEmail,
              replyTo: { name: doc.name, address: doc.email },
              subject: `Nouvelle réservation à traiter sous 24 h : ${doc.serviceName}`,
              text: `Nouvelle demande de réservation à traiter sous 24 h.\n\n${doc.name}\n${doc.email}\n${doc.phone}\n${doc.serviceName}\n${doc.date} à ${doc.startTime}\n${appointmentMode}${appointmentAddressLine(doc)}\n${doc.message ?? ""}`,
            }),
          );
        } else if (needsOwnerAction) {
          req.payload.logger.error(
            "Booking email not sent to the site owner: set notificationEmail in the booking settings global.",
          );
        }

        const results = await Promise.allSettled(emails);
        for (const result of results) {
          if (result.status === "rejected") {
            req.payload.logger.error({ err: result.reason }, "A booking notification email failed.");
          }
        }
        return doc;
      },
      // Paiement constaté en confirmant à la main : le webhook Stripe, qui transmet d’habitude
      // la demande, peut ne jamais arriver.
      async ({ doc, operation, previousDoc, req }) => {
        if (
          operation !== "update" ||
          !req.user ||
          previousDoc.paymentStatus !== "pending" ||
          doc.paymentStatus !== "paid" ||
          doc.provider !== "request" ||
          doc.requestWebhookSentAt
        ) {
          return doc;
        }
        try {
          const settings = await req.payload.findGlobal({
            slug: settingsSlug,
            overrideAccess: true,
            req,
          });
          if (settings.requestWebhookUrl) {
            await forwardRequestToWebhook(req, doc, settings.requestWebhookUrl);
          }
        } catch (error) {
          req.payload.logger.error(
            { err: error, reservationId: doc.id },
            "Failed to forward a manually confirmed booking.",
          );
        }
        return doc;
      },
      // Après les e-mails : Stripe notifie l’expiration aussitôt, la transaction doit se terminer vite.
      async ({ doc, operation, previousDoc, req }) => {
        if (
          operation !== "update" ||
          previousDoc.status === "cancelled" ||
          doc.status !== "cancelled" ||
          doc.paymentStatus !== "pending" ||
          !doc.stripeCheckoutSessionId
        ) {
          return doc;
        }
        try {
          const settings = await req.payload.findGlobal({
            slug: settingsSlug,
            overrideAccess: true,
            req,
          });
          await getBookingStripe(settings, doc.stripeAccountId).checkout.sessions.expire(
            doc.stripeCheckoutSessionId,
            {},
            getBookingStripeRequestOptions(settings, doc.stripeAccountId),
          );
        } catch (error) {
          // Sans gravité pour le client : un paiement reçu malgré tout est remboursé par le webhook.
          req.payload.logger.error(
            { err: error, reservationId: doc.id },
            "Failed to expire the checkout session of a cancelled booking.",
          );
        }
        return doc;
      },
    ],
  },
};

const bookingSettings: GlobalConfig<"booking-settings"> = {
  slug: settingsSlug,
  label: "Réservation",
  admin: { group: "Réservations" },
  access: {
    read: () => true,
    update: adminOnly,
  },
  fields: [
    {
      name: "enabled",
      label: "Module de réservation activé",
      type: "checkbox",
      defaultValue: true,
      admin: {
        description: "Désactive le formulaire public et les routes de réservation, sans supprimer les prestations ni l’historique.",
      },
    },
    {
      name: "paymentsEnabled",
      label: "Paiements Stripe activés",
      type: "checkbox",
      defaultValue: false,
      admin: {
        description: "Active le paiement pour les prestations qui le demandent. Connecte le compte Stripe et configure BOOKING_PUBLIC_URL côté serveur.",
      },
    },
    {
      name: "stripeConnectClientId",
      label: "Identifiant client de la plateforme Stripe Connect",
      type: "text",
      access: { read: adminOnly },
      validate: (value: unknown) =>
        value === undefined ||
        value === null ||
        value === "" ||
        (typeof value === "string" && value.trim().startsWith("ca_"))
          ? true
          : "L’identifiant client Stripe Connect doit commencer par ca_.",
      admin: {
        description: "Identifiant de l’application Connect de la plateforme Stripe (pas celui du compte commerçant).",
        placeholder: "ca_...",
      },
    },
    {
      name: "stripeConnectPlatformSecretKey",
      label: "Clé secrète de la plateforme Stripe Connect",
      type: "text",
      access: { read: adminOnly },
      validate: (value: unknown) =>
        value === undefined ||
        value === null ||
        value === "" ||
        (typeof value === "string" && /^sk_(test|live)_/.test(value.trim()))
          ? true
          : "La clé de plateforme doit commencer par sk_test_ ou sk_live_.",
      admin: {
        description: "Clé de la plateforme Connect, conservée dans Payload et visible uniquement aux administrateurs. Elle n’est pas chiffrée applicativement.",
        placeholder: "sk_test_...",
      },
    },
    {
      name: "stripeConnectWebhookSecret",
      label: "Secret du webhook Stripe Connect",
      type: "text",
      access: { read: adminOnly },
      validate: (value: unknown) =>
        value === undefined ||
        value === null ||
        value === "" ||
        (typeof value === "string" && value.trim().startsWith("whsec_"))
          ? true
          : "Le secret de webhook doit commencer par whsec_.",
      admin: {
        description: "Secret de signature du webhook de la plateforme Connect, visible uniquement aux administrateurs.",
        placeholder: "whsec_...",
      },
    },
    {
      name: "stripeConnectControls",
      type: "ui",
      admin: {
        components: {
          Field: "@/plugins/booking/StripeConnectField#StripeConnectField",
        },
      },
    },
    {
      name: "stripeConnectAccountId",
      label: "Compte Stripe connecté",
      type: "text",
      access: { read: adminOnly },
      admin: { hidden: true, readOnly: true },
    },
    {
      name: "stripeConnectLiveMode",
      label: "Compte Stripe en production",
      type: "checkbox",
      access: { read: adminOnly },
      admin: { hidden: true, readOnly: true },
    },
    {
      name: "stripeSecretKey",
      label: "Clé secrète Stripe",
      type: "text",
      access: { read: adminOnly },
      validate: (value: unknown) =>
        value === undefined ||
        value === null ||
        value === "" ||
        (typeof value === "string" && /^sk_(test|live)_/.test(value.trim()))
          ? true
          : "La clé Stripe doit commencer par sk_test_ ou sk_live_.",
      admin: {
        hidden: true,
        description: "Ancienne configuration directe conservée pour compatibilité. Utilise la connexion Stripe Connect.",
        placeholder: "sk_test_...",
      },
    },
    {
      name: "stripeWebhookSecret",
      label: "Secret de signature du webhook Stripe",
      type: "text",
      access: { read: adminOnly },
      validate: (value: unknown) =>
        value === undefined ||
        value === null ||
        value === "" ||
        (typeof value === "string" && value.trim().startsWith("whsec_"))
          ? true
          : "Le secret de webhook doit commencer par whsec_.",
      admin: {
        hidden: true,
        description: "Ancien secret de webhook direct conservé pour compatibilité. Utilise la connexion Stripe Connect.",
        placeholder: "whsec_...",
      },
    },
    {
      name: "requestWebhookUrl",
      label: "Webhook des demandes Request",
      type: "text",
      access: { read: adminOnly },
      admin: {
        description: "URL appelée pour les demandes gratuites ou après paiement réussi d’une demande payante.",
        placeholder: "https://exemple.fr/webhook/reservation",
      },
    },
    {
      name: "demoRequestEnabled",
      label: "Formulaire de démonstration activé",
      type: "checkbox",
      defaultValue: true,
      admin: {
        description: "Contrôle le formulaire de réservation Request sur l’accueil et la page /demo.",
      },
    },
    {
      name: "calcomDemoEnabled",
      label: "Formulaire Cal.com activé",
      type: "checkbox",
      defaultValue: true,
      admin: {
        description: "Contrôle le calendrier intégré sur la page /demo/calcom.",
      },
    },
    { name: "title", label: "Titre du module", type: "text", defaultValue: "Prendre rendez-vous" },
    {
      name: "privacyUrl",
      label: "Lien vers la politique de confidentialité",
      type: "text",
      required: true,
      admin: { placeholder: "/confidentialite" },
    },
    {
      name: "notificationEmail",
      label: "E-mail de l’établissement",
      type: "email",
      required: true,
      access: { read: adminOnly },
      admin: { description: "Reçoit une notification à chaque nouvelle réservation." },
    },
    {
      name: "autoConfirm",
      label: "Confirmer automatiquement",
      type: "checkbox",
      defaultValue: false,
      admin: { hidden: true },
    },
    {
      name: "successMessage",
      label: "Message après confirmation",
      type: "textarea",
      defaultValue: "Votre réservation est confirmée.",
    },
    {
      name: "pendingMessage",
      label: "Message après demande en attente",
      type: "textarea",
      defaultValue: "Votre demande a bien été reçue et sera confirmée par l’établissement.",
      admin: {
        description: "Une indication de réponse sous 24 h est ajoutée automatiquement.",
      },
    },
    {
      name: "minDelayDays",
      label: "Délai minimum (jours)",
      type: "number",
      min: 0,
      defaultValue: 0,
      validate: (value: unknown) =>
        typeof value === "number" && Number.isInteger(value) && value >= 0
          ? true
          : "Le délai minimum doit être un nombre entier positif ou nul.",
    },
    {
      name: "maxAdvanceDays",
      label: "Réservation jusqu’à (jours)",
      type: "number",
      min: 1,
      defaultValue: 90,
      validate: (value: unknown) =>
        typeof value === "number" && Number.isInteger(value) && value >= 1
          ? true
          : "L’horizon doit être un nombre entier supérieur ou égal à 1.",
    },
    {
      name: "timeZone",
      label: "Fuseau horaire IANA",
      type: "text",
      required: true,
      defaultValue: "Europe/Paris",
      admin: { description: "Exemple : Europe/Paris." },
      validate: (value: unknown) => {
        if (typeof value !== "string") return "Saisis un fuseau horaire IANA.";
        try {
          new Intl.DateTimeFormat("en", { timeZone: value }).format();
          return true;
        } catch {
          return "Fuseau horaire IANA invalide.";
        }
      },
    },
    {
      name: "theme",
      label: "Thème du module",
      type: "group",
      fields: [
        { name: "primary", label: "Couleur principale", type: "text", admin: { placeholder: "#1f4e4a" } },
        { name: "onPrimary", label: "Texte sur la couleur principale", type: "text", admin: { placeholder: "#ffffff" } },
        { name: "background", label: "Arrière-plan", type: "text", admin: { placeholder: "#ffffff" } },
        { name: "text", label: "Texte", type: "text", admin: { placeholder: "#1a1a1a" } },
        { name: "radius", label: "Arrondi (CSS)", type: "text", admin: { placeholder: "14px" } },
        { name: "font", label: "Police CSS", type: "text", admin: { placeholder: "inherit" } },
      ],
    },
  ],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUniqueConstraintError(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5 && isRecord(current); depth += 1) {
    if (current.code === "23505") return true;
    current = current.cause ?? current.originalError ?? current.original;
  }
  return false;
}

function settingsForBooking(settings: PayloadBookingSettings) {
  const timeZone = settings.timeZone || "Europe/Paris";
  try {
    new Intl.DateTimeFormat("en", { timeZone }).format();
  } catch {
    return undefined;
  }
  return {
    timeZone,
    minDelayDays: Math.max(0, settings.minDelayDays ?? 0),
    maxAdvanceDays: Math.max(1, settings.maxAdvanceDays ?? 90),
  };
}

async function getService(req: Parameters<Endpoint["handler"]>[0], serviceId: number) {
  const result = await req.payload.find({
    collection: serviceSlug,
    where: {
      and: [
        { id: { equals: serviceId } },
        { active: { equals: true } },
      ],
    },
    depth: 0,
    limit: 1,
    overrideAccess: true,
    req,
  });
  return result.docs[0];
}

async function getServiceByPublicId(
  req: Parameters<Endpoint["handler"]>[0],
  publicId: string,
) {
  const result = await req.payload.find({
    collection: serviceSlug,
    where: {
      and: [
        { publicId: { equals: publicId } },
        { active: { equals: true } },
      ],
    },
    depth: 0,
    limit: 1,
    overrideAccess: true,
    req,
  });
  return result.docs[0];
}

async function createCheckoutForReservation(
  req: Parameters<Endpoint["handler"]>[0],
  reservationId: number,
  requestToken: string,
  service: PayloadBookingService,
  email: string,
  settings: PayloadBookingSettings,
  returnUrl?: string,
) {
  const paymentMode = service.paymentMode === "half" ? "half" : "full";
  const amountCents = calculateBookingPaymentAmount(service.priceAmount ?? 0, paymentMode);
  const stripeAccountId = settings.stripeConnectAccountId ?? undefined;
  const checkout = await createBookingCheckoutSession(
    getBookingStripe(settings),
    getBookingStripeRequestOptions(settings),
    {
      reservationId,
      requestToken,
      customerEmail: email,
      serviceName: service.title,
      amountCents,
      currency: "eur",
      paymentMode,
      returnUrl,
    },
  );

  if (!checkout.url) {
    throw new Error("Stripe n’a pas retourné de lien de paiement.");
  }

  await req.payload.update({
    collection: reservationSlug,
    id: reservationId,
    data: {
      paymentAmount: amountCents,
      paymentCurrency: "eur",
      stripeCheckoutSessionId: checkout.id,
      stripeAccountId,
    },
    overrideAccess: true,
    req,
  });

  return { checkoutUrl: checkout.url, amountCents };
}

function requestPayloadFromReservation(reservation: PayloadBookingReservation) {
  const extra: Record<string, string | number> = {};
  if (isRecord(reservation.extra)) {
    for (const [key, value] of Object.entries(reservation.extra)) {
      if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) {
        extra[key] = value;
      }
    }
  }

  return {
    site: reservation.site ?? "",
    service: reservation.externalServiceId ?? "",
    date: reservation.date,
    slot: reservation.startTime,
    name: reservation.name,
    email: reservation.email,
    phone: reservation.phone,
    message: reservation.message ?? "",
    appointmentMode: reservation.appointmentMode ?? "",
    appointmentAddress:
      reservation.appointmentMode === "domicile" ? reservation.appointmentAddress ?? "" : "",
    extra,
    consent: reservation.consent,
    submittedAt: reservation.submittedAt ?? new Date().toISOString(),
  };
}

async function forwardRequestToWebhook(
  req: Parameters<Endpoint["handler"]>[0],
  reservation: PayloadBookingReservation,
  webhookUrl: string,
) {
  const target = new URL(webhookUrl);
  const isLocalhost = target.hostname === "localhost" || target.hostname === "127.0.0.1";
  if (target.protocol !== "https:" && !(isLocalhost && target.protocol === "http:")) {
    throw new Error("L’URL du webhook doit utiliser HTTPS, sauf en développement local.");
  }

  const response = await fetch(target, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": reservation.requestToken ?? String(reservation.id),
    },
    body: JSON.stringify(requestPayloadFromReservation(reservation)),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new Error(`Le webhook de réservation a répondu avec HTTP ${response.status}.`);
  }

  await req.payload.update({
    collection: reservationSlug,
    id: reservation.id,
    data: { requestWebhookSentAt: new Date().toISOString() },
    overrideAccess: true,
    req,
  });
}

export const stripeWebhookEndpoint: Endpoint = {
  path: "/booking/stripe-webhook",
  method: "post",
  handler: async (req) => {
    const signature = req.headers.get("stripe-signature");
    if (!signature || typeof req.text !== "function") {
      return Response.json({ error: "Webhook Stripe non configuré." }, { status: 503 });
    }

    let settings: PayloadBookingSettings;
    try {
      settings = await req.payload.findGlobal({
        slug: settingsSlug,
        overrideAccess: true,
        req,
      });
    } catch (error) {
      req.payload.logger.error({ err: error }, "Failed to load Stripe booking settings.");
      return Response.json({ error: "Configuration Stripe indisponible." }, { status: 500 });
    }

    const secretKey = getBookingStripeSecretKey(settings);
    const webhookSecret = getBookingStripeWebhookSecret(settings);
    if (!secretKey || !webhookSecret) {
      return Response.json({ error: "Webhook Stripe non configuré." }, { status: 503 });
    }

    let event: Stripe.Event;
    try {
      const rawBody = await req.text();
      event = getBookingStripe({ stripeSecretKey: secretKey }).webhooks.constructEvent(
        rawBody,
        signature,
        webhookSecret,
      );
    } catch (error) {
      req.payload.logger.error({ err: error }, "Stripe webhook signature verification failed.");
      return Response.json({ error: "Signature Stripe invalide." }, { status: 400 });
    }

    if (event.type === "account.application.deauthorized") {
      if (settings.stripeConnectAccountId && event.account === settings.stripeConnectAccountId) {
        await req.payload.updateGlobal({
          slug: settingsSlug,
          data: {
            stripeConnectAccountId: null,
            stripeConnectLiveMode: false,
            paymentsEnabled: false,
          },
          overrideAccess: true,
          req,
        });
      }
      return Response.json({ received: true });
    }

    if (
      event.type !== "checkout.session.completed" &&
      event.type !== "checkout.session.expired" &&
      event.type !== "checkout.session.async_payment_succeeded" &&
      event.type !== "checkout.session.async_payment_failed"
    ) {
      return Response.json({ received: true });
    }

    const session = event.data.object as Stripe.Checkout.Session;
    const reservationId = Number(session.metadata?.bookingReservationId);
    if (!Number.isSafeInteger(reservationId) || reservationId < 1) {
      req.payload.logger.error({ eventId: event.id }, "Stripe checkout session has no valid booking reservation ID.");
      return Response.json({ received: true });
    }

    try {
      const reservationResult = await req.payload.find({
        collection: reservationSlug,
        where: { id: { equals: reservationId } },
        depth: 0,
        limit: 1,
        overrideAccess: true,
        req,
      });
      const reservation = reservationResult.docs[0];
      if (!reservation || reservation.stripeCheckoutSessionId !== session.id) {
        req.payload.logger.error(
          { eventId: event.id, reservationId, sessionId: session.id },
          "Stripe webhook does not match a booking checkout session.",
        );
        return Response.json({ received: true });
      }
      if ((event.account ?? null) !== (reservation.stripeAccountId ?? null)) {
        req.payload.logger.error(
          { eventId: event.id, reservationId, connectedAccountId: event.account },
          "Stripe webhook account does not match the booking checkout account.",
        );
        return Response.json({ received: true });
      }

      if (
        event.type === "checkout.session.expired" ||
        event.type === "checkout.session.async_payment_failed"
      ) {
        if (reservation.paymentStatus === "pending") {
          await req.payload.update({
            collection: reservationSlug,
            id: reservation.id,
            data: {
              status: "cancelled",
              paymentStatus:
                event.type === "checkout.session.expired" ? "expired" : "failed",
              seatNumber: null,
            },
            overrideAccess: true,
            req,
          });
        }
        return Response.json({ received: true });
      }

      if (
        (event.type === "checkout.session.completed" ||
          event.type === "checkout.session.async_payment_succeeded") &&
        session.payment_status !== "paid"
      ) {
        return Response.json({ received: true });
      }
      if (
        session.amount_total !== reservation.paymentAmount ||
        session.currency?.toLowerCase() !== reservation.paymentCurrency?.toLowerCase()
      ) {
        req.payload.logger.error(
          { eventId: event.id, reservationId, amountTotal: session.amount_total },
          "Stripe checkout amount does not match the booking reservation.",
        );
        return Response.json({ error: "Montant du paiement inattendu." }, { status: 400 });
      }
      if (
        reservation.paymentStatus === "refunded" ||
        (reservation.paymentStatus === "paid" &&
          (reservation.provider !== "request" || reservation.requestWebhookSentAt))
      ) {
        return Response.json({ received: true });
      }

      const paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id;
      const updatedReservation = await req.payload.update({
        collection: reservationSlug,
        id: reservation.id,
        data: {
          paymentStatus: "paid",
          stripePaymentIntentId: paymentIntentId,
          status:
            reservation.status === "cancelled"
              ? "cancelled"
              : settings.autoConfirm || reservation.status === "confirmed"
                ? "confirmed"
                : "pending",
        },
        overrideAccess: true,
        req,
      });

      if (
        updatedReservation.provider === "request" &&
        updatedReservation.status !== "cancelled" &&
        !updatedReservation.requestWebhookSentAt
      ) {
        if (!settings.requestWebhookUrl) {
          throw new Error("Configure l’URL du webhook de demandes dans les réglages Payload.");
        }
        await forwardRequestToWebhook(req, updatedReservation, settings.requestWebhookUrl);
      }

      return Response.json({ received: true });
    } catch (error) {
      req.payload.logger.error(
        { err: error, eventId: event.id, reservationId },
        "Failed to process Stripe booking webhook.",
      );
      return Response.json({ error: "Traitement du paiement impossible." }, { status: 500 });
    }
  },
};

async function getAvailability(
  req: Parameters<Endpoint["handler"]>[0],
  serviceId: number,
  weekday: number,
) {
  const result = await req.payload.find({
    collection: availabilitySlug,
    where: {
      and: [
        { service: { equals: serviceId } },
        { weekday: { equals: String(weekday) } },
      ],
    },
    depth: 0,
    limit: 500,
    overrideAccess: true,
    req,
  });
  return result.docs;
}

async function getReservations(
  req: Parameters<Endpoint["handler"]>[0],
  serviceId: number,
  date: string,
) {
  const reservations: PayloadBookingReservation[] = [];
  let page = 1;
  let hasNextPage = true;
  while (hasNextPage) {
    const result = await req.payload.find({
      collection: reservationSlug,
      where: {
        and: [
          { service: { equals: serviceId } },
          { date: { equals: date } },
        ],
      },
      depth: 0,
      limit: 500,
      page,
      overrideAccess: true,
      req,
    });
    reservations.push(...result.docs);
    hasNextPage = result.hasNextPage;
    page += 1;
  }
  return reservations;
}

async function loadSlots(
  req: Parameters<Endpoint["handler"]>[0],
  serviceId: number,
  date: string,
  timeZone: string,
): Promise<{ service: PayloadBookingService; slots: AvailableSlot[] } | undefined> {
  const service = await getService(req, serviceId);
  if (!service) return undefined;
  const [availability, reservations] = await Promise.all([
    getAvailability(req, serviceId, new Date(`${date}T00:00:00.000Z`).getUTCDay()),
    getReservations(req, serviceId, date),
  ]);
  return {
    service,
    slots: calculateAvailableSlots({
      date,
      durationMinutes: service.durationMinutes,
      capacityPerSlot: service.capacityPerSlot,
      availability,
      exceptions: service.exceptions,
      reservations,
      timeZone,
    }),
  };
}

function stripeConnectStatus(settings: PayloadBookingSettings) {
  return {
    available: isStripeConnectAuthorizationConfigured(settings),
    connected: Boolean(settings.stripeConnectAccountId),
    accountId: settings.stripeConnectAccountId ?? null,
    livemode: settings.stripeConnectLiveMode ?? null,
    paymentsReady: isBookingStripeConfigured(settings),
    webhookConfigured: Boolean(getStripeConnectWebhookSecret(settings)?.startsWith("whsec_")),
  };
}

function stripeConnectSettingsRedirect(
  result: "connected" | "denied" | "error",
  requestUrl: string,
): Response {
  const url = new URL(
    "/admin/globals/booking-settings",
    process.env.BOOKING_PUBLIC_URL ?? new URL(requestUrl).origin,
  );
  url.searchParams.set("stripeConnect", result);
  return Response.redirect(url, 303);
}

export const stripeConnectStatusEndpoint: Endpoint = {
  path: "/booking/stripe-connect/status",
  method: "get",
  handler: async (req) => {
    if (!req.user) {
      return Response.json({ error: "Authentification administrateur requise." }, { status: 401 });
    }

    try {
      const settings = await req.payload.findGlobal({
        slug: settingsSlug,
        overrideAccess: true,
        req,
      });
      return Response.json(stripeConnectStatus(settings), {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (error) {
      req.payload.logger.error({ err: error }, "Failed to load Stripe Connect status.");
      return Response.json({ error: "Impossible de charger l’état Stripe." }, { status: 500 });
    }
  },
};

export const stripeConnectStartEndpoint: Endpoint = {
  path: "/booking/stripe-connect/start",
  method: "get",
  handler: async (req) => {
    if (!req.user) {
      return Response.json({ error: "Authentification administrateur requise." }, { status: 401 });
    }

    try {
      const settings = await req.payload.findGlobal({
        slug: settingsSlug,
        overrideAccess: true,
        req,
      });
      const clientId = getStripeConnectClientId(settings);
      if (!isStripeConnectAuthorizationConfigured(settings) || !clientId || !req.payload.secret) {
        return Response.json(
          { error: "Renseigne les identifiants de plateforme Stripe Connect dans les réglages Payload." },
          { status: 503 },
        );
      }

      const state = createStripeConnectState(req.user.id, req.payload.secret);
      const authorizationUrl = createStripeConnectAuthorizationUrl(
        clientId,
        getStripeConnectRedirectUri(),
        state,
      );
      return Response.redirect(authorizationUrl, 302);
    } catch (error) {
      req.payload.logger.error({ err: error }, "Failed to start Stripe Connect authorization.");
      return Response.json({ error: "Impossible de démarrer la connexion Stripe." }, { status: 500 });
    }
  },
};

export const stripeConnectCallbackEndpoint: Endpoint = {
  path: "/booking/stripe-connect/callback",
  method: "get",
  handler: async (req) => {
    const url = new URL(req.url ?? "http://localhost");
    const state = url.searchParams.get("state");
    if (!req.user || !req.payload.secret || !state) {
      return Response.json({ error: "Réponse de connexion Stripe invalide." }, { status: 400 });
    }
    if (!isValidStripeConnectState(state, req.user.id, req.payload.secret)) {
      return stripeConnectSettingsRedirect("error", url.toString());
    }
    if (url.searchParams.get("error") === "access_denied") {
      return stripeConnectSettingsRedirect("denied", url.toString());
    }

    try {
      const code = url.searchParams.get("code");
      const settings = await req.payload.findGlobal({
        slug: settingsSlug,
        overrideAccess: true,
        req,
      });
      const platformSecretKey = getStripeConnectPlatformSecretKey(settings);
      if (!code || !platformSecretKey) {
        return stripeConnectSettingsRedirect("error", url.toString());
      }

      const account = await exchangeStripeConnectAuthorizationCode(code, platformSecretKey);
      if (
        settings.stripeConnectAccountId &&
        settings.stripeConnectAccountId !== account.id
      ) {
        throw new Error("Déconnecte le compte Stripe actuel avant d’en connecter un autre.");
      }

      await req.payload.updateGlobal({
        slug: settingsSlug,
        data: {
          stripeConnectAccountId: account.id,
          stripeConnectLiveMode: account.livemode,
        },
        overrideAccess: true,
        req,
      });
      return stripeConnectSettingsRedirect("connected", url.toString());
    } catch (error) {
      req.payload.logger.error({ err: error }, "Stripe Connect authorization failed.");
      return stripeConnectSettingsRedirect("error", url.toString());
    }
  },
};

export const stripeConnectDisconnectEndpoint: Endpoint = {
  path: "/booking/stripe-connect/disconnect",
  method: "post",
  handler: async (req) => {
    if (!req.user) {
      return Response.json({ error: "Authentification administrateur requise." }, { status: 401 });
    }
    const origin = req.headers.get("origin");
    if (!origin || origin !== new URL(req.url ?? "http://localhost").origin) {
      return Response.json({ error: "Origine de requête invalide." }, { status: 403 });
    }

    try {
      const settings = await req.payload.findGlobal({
        slug: settingsSlug,
        overrideAccess: true,
        req,
      });
      const accountId = settings.stripeConnectAccountId;
      if (!accountId) {
        return Response.json(stripeConnectStatus(settings));
      }

      const activePayments = await req.payload.find({
        collection: reservationSlug,
        where: {
          and: [
            { stripeAccountId: { equals: accountId } },
            { paymentStatus: { in: ["pending", "paid"] } },
          ],
        },
        depth: 0,
        limit: 1,
        overrideAccess: true,
        req,
      });
      if (activePayments.docs.length > 0) {
        return Response.json(
          {
            error: "Termine ou rembourse les réservations en cours avant de déconnecter Stripe.",
          },
          { status: 409 },
        );
      }

      const clientId = getStripeConnectClientId(settings);
      const platformSecretKey = getStripeConnectPlatformSecretKey(settings);
      if (!clientId || !platformSecretKey) {
        return Response.json(
          { error: "La configuration serveur de Stripe Connect est incomplète." },
          { status: 503 },
        );
      }

      await deauthorizeStripeConnectAccount(accountId, clientId, platformSecretKey);
      await req.payload.updateGlobal({
        slug: settingsSlug,
        data: {
          stripeConnectAccountId: null,
          stripeConnectLiveMode: false,
          paymentsEnabled: false,
        },
        overrideAccess: true,
        req,
      });
      return Response.json({
        available: isStripeConnectAuthorizationConfigured({
          stripeConnectClientId: settings.stripeConnectClientId,
          stripeConnectPlatformSecretKey: settings.stripeConnectPlatformSecretKey,
        }),
        connected: false,
        accountId: null,
        livemode: null,
        paymentsReady: isBookingStripeConfigured({
          stripeSecretKey: settings.stripeSecretKey,
          stripeWebhookSecret: settings.stripeWebhookSecret,
        }),
        webhookConfigured: Boolean(getStripeConnectWebhookSecret(settings)?.startsWith("whsec_")),
      });
    } catch (error) {
      req.payload.logger.error({ err: error }, "Stripe Connect disconnection failed.");
      return Response.json({ error: "Impossible de déconnecter le compte Stripe." }, { status: 500 });
    }
  },
};

export const getSlotsEndpoint: Endpoint = {
  path: "/booking/slots",
  method: "get",
  handler: async (req) => {
    const url = new URL(req.url ?? "http://localhost");
    // Le mode Demande ne connaît que l’identifiant public de la prestation.
    const publicServiceId = url.searchParams.get("publicService");
    let serviceId = Number(url.searchParams.get("service"));
    const hasValidService =
      publicServiceId === null
        ? Number.isSafeInteger(serviceId) && serviceId >= 1
        : /^[a-zA-Z0-9_-]{1,80}$/.test(publicServiceId);
    const date = url.searchParams.get("date") ?? "";
    if (!hasValidService || !isValidISODate(date)) {
      return Response.json({ error: "Prestation ou date invalide." }, { status: 400 });
    }

    try {
      const settings = await req.payload.findGlobal({
        slug: settingsSlug,
        overrideAccess: true,
        req,
      });
      if (settings.enabled === false) {
        return Response.json({ error: "Le module de réservation est désactivé dans Payload." }, { status: 503 });
      }
      const bookingSettings = settingsForBooking(settings);
      if (!bookingSettings || !isWithinBookingRange({ date, ...bookingSettings })) {
        return Response.json({ error: "Cette date est hors de la période de réservation." }, { status: 400 });
      }
      if (req.payload.email.name === "console") {
        return Response.json({ error: emailAdapterError }, { status: 503 });
      }

      if (publicServiceId !== null) {
        const service = await getServiceByPublicId(req, publicServiceId);
        if (!service) return Response.json({ error: "Prestation indisponible." }, { status: 404 });
        serviceId = service.id;
      }
      const result = await loadSlots(req, serviceId, date, bookingSettings.timeZone);
      if (!result) return Response.json({ error: "Prestation indisponible." }, { status: 404 });
      if (!req.payload.secret) {
        return Response.json(
          { error: "Le secret Payload doit être configuré pour sécuriser les réservations." },
          { status: 503 },
        );
      }

      const issuedAt = Date.now();
      const token = createReservationToken(serviceId, date, issuedAt, req.payload.secret);
      return Response.json(
        { slots: result.slots, reservationToken: token, tokenExpiresInMinutes: slotTokenTTLMinutes },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      req.payload.logger.error({ err: error }, "Failed to calculate booking slots.");
      return Response.json({ error: "Impossible de charger les créneaux." }, { status: 500 });
    }
  },
};

export const createRequestCheckoutEndpoint: Endpoint = {
  path: "/booking/request-checkout",
  method: "post",
  handler: async (req) => {
    let body: unknown;
    try {
      if (typeof req.json !== "function") {
        return Response.json({ error: "Requête JSON invalide." }, { status: 400 });
      }
      body = await req.json();
    } catch {
      return Response.json({ error: "Requête JSON invalide." }, { status: 400 });
    }
    if (!isRecord(body)) return Response.json({ error: "Données invalides." }, { status: 400 });

    const requestToken = typeof body.requestToken === "string" ? body.requestToken : "";
    const publicServiceId = typeof body.service === "string" ? body.service.trim() : "";
    const site = typeof body.site === "string" ? body.site.trim() : "";
    const date = typeof body.date === "string" ? body.date : "";
    const startTime = typeof body.slot === "string" ? body.slot.trim() : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const message = typeof body.message === "string" ? body.message.trim() : "";
    const appointmentMode = isAppointmentMode(body.appointmentMode) ? body.appointmentMode : "";
    const appointmentAddress =
      typeof body.appointmentAddress === "string" ? body.appointmentAddress.trim() : "";
    const submittedAt = typeof body.submittedAt === "string" ? body.submittedAt : "";
    const extra = isRecord(body.extra) ? body.extra : {};
    const extraValues = Object.fromEntries(
      Object.entries(extra).map(([key, value]) => [key, String(value)]),
    );
    const formValues: FormValues = {
      name,
      email,
      phone,
      message,
      appointmentMode,
      appointmentAddress,
      consent: body.consent === true,
      extra: extraValues,
    };
    const errors = validate(formValues);

    if (
      !/^[a-zA-Z0-9_-]{1,80}$/.test(publicServiceId) ||
      !/^[a-zA-Z0-9-]{16,80}$/.test(requestToken) ||
      !site ||
      !isValidISODate(date) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) ||
      Object.values(extra).some(
        (value) => typeof value !== "string" && (typeof value !== "number" || !Number.isFinite(value)),
      ) ||
      Number.isNaN(Date.parse(submittedAt)) ||
      !isAppointmentMode(appointmentMode) ||
      Object.keys(errors).length > 0
    ) {
      return Response.json({ error: "Vérifie les informations du formulaire." }, { status: 400 });
    }

    try {
      const settings = await req.payload.findGlobal({
        slug: settingsSlug,
        overrideAccess: true,
        req,
      });
      if (settings.enabled === false) {
        return Response.json({ error: "Le module de réservation est désactivé dans Payload." }, { status: 503 });
      }
      if (req.payload.email.name === "console") {
        return Response.json({ error: emailAdapterError }, { status: 503 });
      }
      if (!settings.notificationEmail) {
        return Response.json(
          { error: "L’adresse e-mail de l’établissement doit être configurée dans Payload." },
          { status: 503 },
        );
      }
      if (!settings.requestWebhookUrl) {
        return Response.json(
          { error: "Configure l’URL du webhook de demandes dans les réglages Payload." },
          { status: 503 },
        );
      }
      const bookingSettings = settingsForBooking(settings);
      if (!bookingSettings || !isWithinBookingRange({ date, ...bookingSettings })) {
        return Response.json({ error: "Cette date est hors de la période de réservation." }, { status: 400 });
      }

      const service = await getServiceByPublicId(req, publicServiceId);
      if (!service) return Response.json({ error: "Prestation indisponible." }, { status: 404 });
      const existingResult = await req.payload.find({
        collection: reservationSlug,
        where: { requestToken: { equals: requestToken } },
        depth: 0,
        limit: 1,
        overrideAccess: true,
        req,
      });
      const existing = existingResult.docs[0];
      if (existing) {
        if (existing.paymentStatus === "expired" || existing.paymentStatus === "failed") {
          return Response.json(
            { error: "Le paiement a expiré ou échoué. Recommence ta demande." },
            { status: 410 },
          );
        }
        if (existing.paymentStatus === "pending") {
          if (existing.stripeCheckoutSessionId) {
            const checkout = await getBookingStripe(
              settings,
              existing.stripeAccountId,
            ).checkout.sessions.retrieve(
              existing.stripeCheckoutSessionId,
              {},
              getBookingStripeRequestOptions(settings, existing.stripeAccountId),
            );
            if (checkout.status === "open" && checkout.url) {
              return Response.json({ checkoutUrl: checkout.url }, { status: 200 });
            }
            if (checkout.status === "complete") {
              return Response.json(
                { message: withValidationDeadline(settings.pendingMessage), status: existing.status },
                { status: 200 },
              );
            }
            return Response.json(
              { error: "Le délai de paiement a expiré. Recommence ta demande." },
              { status: 410 },
            );
          }
          if (
            service.paymentRequired &&
            settings.paymentsEnabled &&
            isBookingStripeConfigured(settings)
          ) {
            const { checkoutUrl } = await createCheckoutForReservation(
              req,
              existing.id,
              requestToken,
              service,
              existing.email,
              settings,
              getAllowedReturnUrl(body.returnUrl),
            );
            return Response.json({ checkoutUrl }, { status: 200 });
          }
          return Response.json(
            { error: "Le paiement de cette demande doit être réinitialisé par l’établissement." },
            { status: 503 },
          );
        }
        if (
          existing.provider === "request" &&
          (existing.paymentStatus === "paid" || existing.paymentStatus === "not_required") &&
          !existing.requestWebhookSentAt
        ) {
          await forwardRequestToWebhook(req, existing, settings.requestWebhookUrl);
        }
        return Response.json(
          { message: "Cette demande a déjà été reçue.", status: existing.status },
          { status: 200 },
        );
      }

      const paymentRequired = service.paymentRequired === true;
      if (paymentRequired && !settings.paymentsEnabled) {
        return Response.json(
          { error: "Le paiement est requis mais n’est pas activé dans Payload." },
          { status: 503 },
        );
      }
      if (paymentRequired && !isBookingStripeConfigured(settings)) {
        return Response.json(
          { error: "Configure Stripe en mode test avant d’accepter les paiements." },
          { status: 503 },
        );
      }

      const availability = await getAvailability(
        req,
        service.id,
        new Date(`${date}T00:00:00.000Z`).getUTCDay(),
      );
      if (
        !isWithinAvailability({
          date,
          startTime,
          durationMinutes: service.durationMinutes,
          availability,
          exceptions: service.exceptions,
          timeZone: bookingSettings.timeZone,
        })
      ) {
        return Response.json(
          { error: "Ce créneau n’est pas proposé pour cette prestation. Choisis-en un autre." },
          { status: 409 },
        );
      }

      const currentReservations = await getReservations(req, service.id, date);
      const occupiedSeats = new Set(
        currentReservations
          .filter(
            (reservation) =>
              reservation.status !== "cancelled" &&
              appointmentsOverlap(reservation.startTime, startTime, service.durationMinutes) &&
              reservation.seatNumber != null,
          )
          .map((reservation) => reservation.seatNumber as number),
      );
      let reservation: PayloadBookingReservation | undefined;
      for (let seatNumber = 1; seatNumber <= service.capacityPerSlot; seatNumber += 1) {
        if (occupiedSeats.has(seatNumber)) continue;
        try {
          reservation = await req.payload.create({
            collection: reservationSlug,
            overrideAccess: true,
            req,
            data: {
              provider: "request",
              service: service.id,
              serviceName: service.title,
              externalServiceId: publicServiceId,
              site,
              date,
              startTime,
              seatNumber,
              name,
              email,
              phone,
              message,
              appointmentMode,
              appointmentAddress: appointmentMode === "domicile" ? appointmentAddress : "",
              extra,
              submittedAt: new Date().toISOString(),
              requestToken,
              consent: true,
              status: paymentRequired ? "pending_payment" : "pending",
              paymentStatus: paymentRequired ? "pending" : "not_required",
            },
          });
          break;
        } catch (error) {
          if (!isUniqueConstraintError(error)) throw error;
          const latest = await getReservations(req, service.id, date);
          const seatWasTaken = latest.some(
            (item) =>
              item.status !== "cancelled" &&
              item.startTime === startTime &&
              item.seatNumber === seatNumber,
          );
          if (!seatWasTaken) throw error;
        }
      }

      if (!reservation) {
        return Response.json(
          { error: "Ce créneau vient d’être pris. Choisis-en un autre." },
          { status: 409 },
        );
      }

      if (paymentRequired) {
        try {
          const { checkoutUrl } = await createCheckoutForReservation(
            req,
            reservation.id,
            requestToken,
            service,
            email,
            settings,
            getAllowedReturnUrl(body.returnUrl),
          );
          return Response.json(
            { checkoutUrl, status: "pending_payment" },
            { status: 201 },
          );
        } catch (error) {
          await req.payload.update({
            collection: reservationSlug,
            id: reservation.id,
            data: { status: "cancelled", paymentStatus: "failed" },
            overrideAccess: true,
            req,
          });
          req.payload.logger.error({ err: error, reservationId: reservation.id }, "Failed to start booking checkout.");
          return Response.json(
            { error: "Impossible de démarrer le paiement. Réessaie ou contacte l’établissement." },
            { status: 503 },
          );
        }
      }

      await forwardRequestToWebhook(
        req,
        reservation,
        settings.requestWebhookUrl,
      );
      return Response.json(
        { message: "Votre demande a bien été transmise à l’établissement." },
        { status: 201 },
      );
    } catch (error) {
      req.payload.logger.error({ err: error }, "Failed to process a request-provider booking.");
      return Response.json(
        { error: "La demande n’a pas pu être enregistrée ou transmise." },
        { status: 500 },
      );
    }
  },
};

export const createBookingEndpoint: Endpoint = {
  path: "/booking",
  method: "post",
  handler: async (req) => {
    let body: unknown;
    try {
      if (typeof req.json !== "function") {
        return Response.json({ error: "Requête JSON invalide." }, { status: 400 });
      }
      body = await req.json();
    } catch {
      return Response.json({ error: "Requête JSON invalide." }, { status: 400 });
    }
    if (!isRecord(body)) return Response.json({ error: "Données invalides." }, { status: 400 });

    const serviceId = Number(body.service);
    const date = typeof body.date === "string" ? body.date : "";
    const startTime = typeof body.startTime === "string" ? body.startTime : "";
    const requestToken = typeof body.requestToken === "string" ? body.requestToken : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const message = typeof body.message === "string" ? body.message.trim() : "";
    const appointmentMode = isAppointmentMode(body.appointmentMode) ? body.appointmentMode : "";
    const appointmentAddress =
      typeof body.appointmentAddress === "string" ? body.appointmentAddress.trim() : "";
    const token = typeof body.reservationToken === "string" ? body.reservationToken : "";

    if (
      (typeof body.honeypot === "string" && body.honeypot.trim()) ||
      (body.honeypot !== undefined && typeof body.honeypot !== "string")
    ) {
      return Response.json({ error: "Demande invalide." }, { status: 400 });
    }
    const formValues: FormValues = {
      name,
      email,
      phone,
      message,
      appointmentMode,
      appointmentAddress,
      consent: body.consent === true,
      extra: {},
    };
    const errors = validate(formValues);
    if (
      !Number.isSafeInteger(serviceId) ||
      serviceId < 1 ||
      !isValidISODate(date) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) ||
      !/^[a-zA-Z0-9-]{16,80}$/.test(requestToken) ||
      !isAppointmentMode(appointmentMode) ||
      Object.keys(errors).length > 0
    ) {
      return Response.json({ error: "Vérifie les informations du formulaire." }, { status: 400 });
    }

    try {
      const settings = await req.payload.findGlobal({
        slug: settingsSlug,
        overrideAccess: true,
        req,
      });
      if (settings.enabled === false) {
        return Response.json({ error: "Le module de réservation est désactivé dans Payload." }, { status: 503 });
      }
      if (req.payload.email.name === "console") {
        return Response.json({ error: emailAdapterError }, { status: 503 });
      }
      const bookingSettings = settingsForBooking(settings);
      if (!bookingSettings || !isWithinBookingRange({ date, ...bookingSettings })) {
        return Response.json({ error: "Cette date est hors de la période de réservation." }, { status: 400 });
      }
      if (!settings.notificationEmail) {
        return Response.json(
          { error: "L’adresse e-mail de l’établissement doit être configurée dans Payload." },
          { status: 503 },
        );
      }
      if (
        !isValidReservationToken({
          token,
          serviceId,
          date,
          secret: req.payload.secret,
        })
      ) {
        return Response.json(
          {
            code: "BOOKING_TOKEN_INVALID",
            error: "Le formulaire a expiré ou a été envoyé trop vite. Choisis à nouveau un créneau et réessaie.",
          },
          { status: 400 },
        );
      }

      const initial = await loadSlots(req, serviceId, date, bookingSettings.timeZone);
      if (!initial) return Response.json({ error: "Prestation indisponible." }, { status: 404 });
      const existingResult = await req.payload.find({
        collection: reservationSlug,
        where: { requestToken: { equals: requestToken } },
        depth: 0,
        limit: 1,
        overrideAccess: true,
        req,
      });
      const existing = existingResult.docs[0];
      if (existing) {
        if (existing.status === "cancelled") {
          return Response.json(
            { error: "Cette réservation a été annulée. Choisis un nouveau créneau." },
            { status: 410 },
          );
        }
        if (existing.paymentStatus === "pending") {
          if (existing.stripeCheckoutSessionId) {
            const checkout = await getBookingStripe(
              settings,
              existing.stripeAccountId,
            ).checkout.sessions.retrieve(
              existing.stripeCheckoutSessionId,
              {},
              getBookingStripeRequestOptions(settings, existing.stripeAccountId),
            );
            if (checkout.status === "open" && checkout.url) {
              return Response.json({ checkoutUrl: checkout.url }, { status: 200 });
            }
            if (checkout.status === "complete") {
              return Response.json(
                {
                  id: existing.id,
                  status: existing.status,
                  message: withValidationDeadline(settings.pendingMessage),
                },
                { status: 200 },
              );
            }
            return Response.json(
              { error: "Le délai de paiement a expiré. Choisis à nouveau un créneau." },
              { status: 410 },
            );
          }
          if (
            initial.service.paymentRequired &&
            settings.paymentsEnabled &&
            isBookingStripeConfigured(settings) &&
            (initial.service.priceAmount ?? 0) > 0
          ) {
            const { checkoutUrl } = await createCheckoutForReservation(
              req,
              existing.id,
              requestToken,
              initial.service,
              existing.email,
              settings,
              getAllowedReturnUrl(body.returnUrl),
            );
            return Response.json({ checkoutUrl }, { status: 200 });
          }
          return Response.json(
            { error: "Le paiement de cette réservation doit être réinitialisé par l’établissement." },
            { status: 503 },
          );
        }
        return Response.json(
          {
            id: existing.id,
            status: existing.status,
            message:
              existing.status === "confirmed"
                ? settings.successMessage || "Votre réservation est confirmée."
                : withValidationDeadline(settings.pendingMessage),
          },
          { status: 200 },
        );
      }

      if (!initial.slots.some((slot) => slot.startTime === startTime)) {
        return Response.json(
          { error: "Ce créneau vient d’être pris. Choisis-en un autre." },
          { status: 409 },
        );
      }

      const paymentRequired = initial.service.paymentRequired === true;
      if (paymentRequired && !settings.paymentsEnabled) {
        return Response.json(
          { error: "Le paiement est requis mais n’est pas activé dans Payload." },
          { status: 503 },
        );
      }
      if (paymentRequired && !isBookingStripeConfigured(settings)) {
        return Response.json(
          { error: "Configure Stripe en mode test avant d’accepter les paiements." },
          { status: 503 },
        );
      }
      if (
        paymentRequired &&
        (!Number.isFinite(initial.service.priceAmount) || (initial.service.priceAmount ?? 0) <= 0)
      ) {
        return Response.json(
          { error: "Configure un prix numérique supérieur à zéro pour cette prestation." },
          { status: 503 },
        );
      }

      const currentReservations = await getReservations(req, serviceId, date);
      const occupiedSeats = new Set(
        currentReservations
          .filter(
            (reservation) =>
              reservation.status !== "cancelled" &&
              appointmentsOverlap(
                reservation.startTime,
                startTime,
                initial.service.durationMinutes,
              ) &&
              reservation.seatNumber != null,
          )
          .map((reservation) => reservation.seatNumber as number),
      );

      for (let seatNumber = 1; seatNumber <= initial.service.capacityPerSlot; seatNumber += 1) {
        if (occupiedSeats.has(seatNumber)) continue;
        try {
          const reservation = await req.payload.create({
            collection: reservationSlug,
            overrideAccess: true,
            req,
            data: {
              provider: "payload",
              service: serviceId,
              serviceName: initial.service.title,
              date,
              startTime,
              seatNumber,
              name,
              email,
              phone,
              message,
              appointmentMode,
              appointmentAddress: appointmentMode === "domicile" ? appointmentAddress : "",
              requestToken,
              consent: true,
              status: paymentRequired ? "pending_payment" : "pending",
              paymentStatus: paymentRequired ? "pending" : "not_required",
            },
          });
          if (paymentRequired) {
            try {
              const { checkoutUrl } = await createCheckoutForReservation(
                req,
                reservation.id,
                requestToken,
                initial.service,
                email,
                settings,
                getAllowedReturnUrl(body.returnUrl),
              );
              return Response.json(
                { checkoutUrl, status: "pending_payment" },
                { status: 201 },
              );
            } catch (error) {
              await req.payload.update({
                collection: reservationSlug,
                id: reservation.id,
                data: { status: "cancelled", paymentStatus: "failed" },
                overrideAccess: true,
                req,
              });
              req.payload.logger.error(
                { err: error, reservationId: reservation.id },
                "Failed to start booking checkout.",
              );
              return Response.json(
                { error: "Impossible de démarrer le paiement. Réessaie ou contacte l’établissement." },
                { status: 503 },
              );
            }
          }
          return Response.json(
            {
              id: reservation.id,
              status: reservation.status,
              message:
                reservation.status === "confirmed"
                  ? settings.successMessage || "Votre réservation est confirmée."
                  : withValidationDeadline(settings.pendingMessage),
            },
            { status: 201 },
          );
        } catch (error) {
          if (!isUniqueConstraintError(error)) throw error;
          const latest = await getReservations(req, serviceId, date);
          const seatWasTaken = latest.some(
            (reservation) =>
              reservation.status !== "cancelled" &&
              reservation.startTime === startTime &&
              reservation.seatNumber === seatNumber,
          );
          if (!seatWasTaken) throw error;
        }
      }

      const refreshed = await loadSlots(req, serviceId, date, bookingSettings.timeZone);
      return Response.json(
        {
          error: "Ce créneau vient d’être pris. Choisis-en un autre.",
          slots: refreshed?.slots ?? [],
        },
        { status: 409 },
      );
    } catch (error) {
      req.payload.logger.error({ err: error }, "Failed to create booking.");
      return Response.json({ error: "La réservation n’a pas pu être enregistrée." }, { status: 500 });
    }
  },
};

export function bookingPlugin(options: BookingPluginOptions = {}): Plugin {
  const enabled = options.enabled ?? false;
  const plugin: Plugin = (config: Config) => {
    if (!enabled) return config;
    return {
      ...config,
      collections: [
        ...(config.collections ?? []),
        bookingServices,
        bookingAvailability,
        bookingReservations,
      ],
      globals: [...(config.globals ?? []), bookingSettings],
      endpoints: [
        ...(config.endpoints ?? []),
        getSlotsEndpoint,
        createBookingEndpoint,
        createRequestCheckoutEndpoint,
        stripeWebhookEndpoint,
        stripeConnectStatusEndpoint,
        stripeConnectStartEndpoint,
        stripeConnectCallbackEndpoint,
        stripeConnectDisconnectEndpoint,
      ],
    };
  };
  plugin.slug = "booking";
  plugin.options = options;
  return plugin;
}
