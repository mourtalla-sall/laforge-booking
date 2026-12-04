import { getPayload } from "payload";
import type { BookingSetting } from "@/payload-types";
import payloadConfig from "@/payload.config";

export type BookingFormToggle = "demoRequestEnabled" | "calcomDemoEnabled";

export function isBookingFormEnabled(
  settings: Pick<BookingSetting, "enabled" | BookingFormToggle>,
  form: BookingFormToggle,
): boolean {
  return settings.enabled !== false && settings[form] !== false;
}

export async function getBookingFormEnabled(form: BookingFormToggle): Promise<boolean> {
  const payload = await getPayload({ config: await payloadConfig });
  const settings = await payload.findGlobal({
    slug: "booking-settings",
    overrideAccess: true,
  });
  return isBookingFormEnabled(settings, form);
}
