import type { BookingSchedule } from "../types";


export const startOfDay = (d: Date) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate());

export const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return startOfDay(x);
};

export const toISODate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function isOpenDay(day: Date, schedule: BookingSchedule): boolean {
  const iso = toISODate(day);
  if (schedule.closedDates.includes(iso)) return false;
  return schedule.openDates.includes(iso) || schedule.openDays.includes(day.getDay());
}

export const formatLong = (d: Date) =>
  d.toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });