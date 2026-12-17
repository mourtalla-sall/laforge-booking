import { getPayload } from "payload";
import type { BookingService as FormService } from "@/components/booking/types";
import type { BookingSetting } from "@/payload-types";
import payloadConfig from "@/payload.config";
import type { PayloadBookingAvailability, PayloadBookingService } from "./types";

export type BookingFormToggle = "demoRequestEnabled" | "calcomDemoEnabled";

export function isBookingFormEnabled(
  settings: Pick<BookingSetting, "enabled" | BookingFormToggle>,
  form: BookingFormToggle,
): boolean {
  return settings.enabled !== false && settings[form] !== false;
}

function displayedPrice(service: PayloadBookingService): string {
  const text = service.price?.trim();
  if (text) return /^\d+(?:[.,]\d+)?$/.test(text) ? `${text} €` : text;
  if (!service.priceAmount) return "Gratuit";
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: Number.isInteger(service.priceAmount) ? 0 : 2,
  }).format(service.priceAmount);
}

/** Le mode Demande désigne une prestation par son identifiant public : sans lui, elle n’est pas réservable. */
export function toRequestFormServices(
  services: PayloadBookingService[],
  availability: PayloadBookingAvailability[],
): FormService[] {
  return services.flatMap((service) => {
    const id = service.publicId?.trim();
    if (!id) return [];
    const hours = availability.filter(
      (item) => (typeof item.service === "object" ? item.service.id : item.service) === service.id,
    );
    return [
      {
        id,
        label: service.title,
        description: service.description ?? undefined,
        duration: service.durationMinutes,
        price: displayedPrice(service),
        paymentRequired: service.paymentRequired === true,
        schedule: {
          openDays: [...new Set(hours.map((item) => Number(item.weekday)))],
          // Comme pour le calcul des créneaux, une fermeture ne vaut que pour le jour de sa plage.
          closedDates: hours.flatMap((item) =>
            (item.closedDates ?? [])
              .map((closed) => closed.date)
              .filter((date) => String(new Date(`${date}T00:00:00.000Z`).getUTCDay()) === item.weekday),
          ),
        },
      },
    ];
  });
}

/** Tout ce que le formulaire Demande doit refléter de l’administration. */
export async function getRequestFormSettings() {
  const payload = await getPayload({ config: await payloadConfig });
  const [settings, services, availability] = await Promise.all([
    payload.findGlobal({ slug: "booking-settings", overrideAccess: true }),
    payload.find({
      collection: "booking-services",
      where: { active: { equals: true } },
      sort: "createdAt",
      depth: 0,
      pagination: false,
      overrideAccess: true,
    }),
    payload.find({
      collection: "booking-availability",
      depth: 0,
      pagination: false,
      overrideAccess: true,
    }),
  ]);
  return {
    enabled: isBookingFormEnabled(settings, "demoRequestEnabled"),
    services: toRequestFormServices(services.docs, availability.docs),
    minDelayDays: settings.minDelayDays ?? 0,
    maxDelayDays: settings.maxAdvanceDays ?? 90,
  };
}

export async function getBookingFormEnabled(form: BookingFormToggle): Promise<boolean> {
  const payload = await getPayload({ config: await payloadConfig });
  const settings = await payload.findGlobal({
    slug: "booking-settings",
    overrideAccess: true,
  });
  return isBookingFormEnabled(settings, form);
}
