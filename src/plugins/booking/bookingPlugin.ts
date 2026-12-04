import type { CollectionConfig, Config, Endpoint, GlobalConfig, PayloadRequest, Plugin } from "payload";
import { validate, type FormValues } from "../../components/booking/lib/validation";
import {
  calculateAvailableSlots,
  createReservationToken,
  isValidISODate,
  isValidReservationToken,
  isWithinBookingRange,
  type AvailableSlot,
} from "./slot-utils";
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

const adminOnly = ({ req }: { req: { user?: unknown } }) => Boolean(req.user);

export function withValidationDeadline(message: string | null | undefined): string {
  const text = message?.trim() || "Votre demande a bien été reçue et reste en attente de validation.";
  return /\b24\s*(?:h|heures?)\b/i.test(text)
    ? text
    : `${text} L’établissement vous répondra sous 24 h.`;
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
    defaultColumns: ["title", "durationMinutes", "price", "capacityPerSlot", "active"],
    group: "Réservations",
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
  ],
};

const bookingAvailability: CollectionConfig<"booking-availability"> = {
  slug: availabilitySlug,
  admin: {
    useAsTitle: "startTime",
    defaultColumns: ["service", "weekday", "startTime", "endTime"],
    group: "Réservations",
    description: "Ajoute une ligne par plage horaire. Les fermetures indiquées bloquent toute la journée.",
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
    defaultColumns: ["name", "serviceName", "date", "startTime", "status"],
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
    { name: "message", label: "Message", type: "textarea" },
    { name: "consent", label: "Consentement RGPD", type: "checkbox", required: true },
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
        { label: "En attente", value: "pending" },
        { label: "Confirmée", value: "confirmed" },
        { label: "Annulée", value: "cancelled" },
      ],
    },
  ],
  hooks: {
    beforeChange: [
      ({ data, operation, originalDoc }) => {
        if (
          operation === "update" &&
          originalDoc?.status === "cancelled" &&
          data.status !== "cancelled"
        ) {
          throw new Error("Une réservation annulée ne peut pas être réactivée. Crée une nouvelle réservation.");
        }
        if (data.status === "cancelled") data.seatNumber = null;
        return data;
      },
    ],
    afterChange: [
      async ({ doc, operation, previousDoc, req }) => {
        const statusChanged = operation === "update" && previousDoc.status !== doc.status;
        if (operation !== "create" && !statusChanged) return doc;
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
              ? "Votre réservation a été annulée."
              : withValidationDeadline(settings.pendingMessage);
        const emails: Promise<unknown>[] = [];
        if (operation === "create" || (statusChanged && doc.status !== "pending")) {
          emails.push(req.payload.sendEmail({
            to: doc.email,
            subject:
              doc.status === "confirmed"
                ? "Réservation confirmée"
                : doc.status === "cancelled"
                  ? "Réservation annulée"
                  : "Demande de réservation reçue",
            text: `${doc.name},\n\n${customerMessage}\n\n${doc.serviceName} · ${doc.date} à ${doc.startTime}`,
          }));
        }

        if (operation === "create" && settings.notificationEmail) {
          emails.push(
            req.payload.sendEmail({
              to: settings.notificationEmail,
              subject: `Nouvelle réservation à traiter sous 24 h : ${doc.serviceName}`,
              text: `Nouvelle demande de réservation à traiter sous 24 h.\n\n${doc.name}\n${doc.email}\n${doc.phone}\n${doc.serviceName}\n${doc.date} à ${doc.startTime}\n${doc.message ?? ""}`,
            }),
          );
        } else if (operation === "create") {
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
      reservations,
      timeZone,
    }),
  };
}

export const getSlotsEndpoint: Endpoint = {
  path: "/booking/slots",
  method: "get",
  handler: async (req) => {
    const url = new URL(req.url ?? "http://localhost");
    const serviceId = Number(url.searchParams.get("service"));
    const date = url.searchParams.get("date") ?? "";
    if (!Number.isSafeInteger(serviceId) || serviceId < 1 || !isValidISODate(date)) {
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
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const message = typeof body.message === "string" ? body.message.trim() : "";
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
      consent: body.consent === true,
      extra: {},
    };
    const errors = validate(formValues);
    if (
      !Number.isSafeInteger(serviceId) ||
      serviceId < 1 ||
      !isValidISODate(date) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) ||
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
      if (!initial.slots.some((slot) => slot.startTime === startTime)) {
        return Response.json(
          { error: "Ce créneau vient d’être pris. Choisis-en un autre." },
          { status: 409 },
        );
      }

      const currentReservations = await getReservations(req, serviceId, date);
      const occupiedSeats = new Set(
        currentReservations
          .filter(
            (reservation) =>
              reservation.status !== "cancelled" &&
              reservation.startTime === startTime &&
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
              service: serviceId,
              serviceName: initial.service.title,
              date,
              startTime,
              seatNumber,
              name,
              email,
              phone,
              message,
              consent: true,
              status: "pending",
            },
          });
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
      endpoints: [...(config.endpoints ?? []), getSlotsEndpoint, createBookingEndpoint],
    };
  };
  plugin.slug = "booking";
  plugin.options = options;
  return plugin;
}
