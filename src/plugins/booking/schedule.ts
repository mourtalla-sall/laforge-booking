import type { BookingSchedule } from "@/components/booking/types";
import type { PayloadBookingAvailability, PayloadBookingException } from "./types";

type Hours = { startTime: string; endTime: string };

function weekdayOf(date: string): string {
  return String(new Date(`${date}T00:00:00.000Z`).getUTCDay());
}

/** Plages ouvertes à une date : une exception remplace les horaires habituels, et une fermeture l’emporte. */
export function openingsForDate(
  date: string,
  availability: PayloadBookingAvailability[],
  exceptions: PayloadBookingException[] | null | undefined,
): Hours[] {
  const ofTheDay = (exceptions ?? []).filter((item) => item.date === date);
  if (ofTheDay.some((item) => item.type === "closed")) return [];
  if (ofTheDay.length > 0) {
    return ofTheDay.flatMap(({ startTime, endTime }) =>
      startTime && endTime ? [{ startTime, endTime }] : [],
    );
  }

  const weekday = weekdayOf(date);
  const usual = availability.filter((item) => item.weekday === weekday);
  return usual.some((item) => item.closedDates?.some((closed) => closed.date === date))
    ? []
    : usual;
}

/** Résumé des jours ouverts pour griser le calendrier du formulaire. */
export function toBookingSchedule(
  availability: PayloadBookingAvailability[],
  exceptions: PayloadBookingException[] | null | undefined,
): BookingSchedule {
  const dates = new Set([
    ...(exceptions ?? []).map((item) => item.date),
    ...availability.flatMap((item) => (item.closedDates ?? []).map((closed) => closed.date)),
  ]);
  const openDays = [...new Set(availability.map((item) => Number(item.weekday)))];
  const closedDates: string[] = [];
  const openDates: string[] = [];
  for (const date of dates) {
    const isOpen = openingsForDate(date, availability, exceptions).length > 0;
    if (isOpen === openDays.includes(Number(weekdayOf(date)))) continue;
    (isOpen ? openDates : closedDates).push(date);
  }
  return { openDays, closedDates, openDates };
}
