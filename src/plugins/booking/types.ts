export type PayloadBookingService = {
  id: number;
  title: string;
  description?: string | null;
  durationMinutes: number;
  price?: string | null;
  capacityPerSlot: number;
  active: boolean;
};

export type PayloadBookingAvailability = {
  id: number;
  service: number | PayloadBookingService;
  weekday: string;
  startTime: string;
  endTime: string;
  closedDates?: { date: string; id?: string | null }[] | null;
};

export type PayloadBookingReservation = {
  id: number;
  service: number | PayloadBookingService;
  serviceName: string;
  date: string;
  startTime: string;
  seatNumber?: number | null;
  name: string;
  email: string;
  phone: string;
  message?: string | null;
  consent: boolean;
  status: "pending" | "confirmed" | "cancelled";
};

export type PayloadBookingSettings = {
  enabled?: boolean | null;
  title?: string | null;
  privacyUrl?: string | null;
  autoConfirm?: boolean | null;
  successMessage?: string | null;
  pendingMessage?: string | null;
  notificationEmail?: string | null;
  minDelayDays?: number | null;
  maxAdvanceDays?: number | null;
  timeZone?: string | null;
  theme?: {
    primary?: string | null;
    onPrimary?: string | null;
    background?: string | null;
    text?: string | null;
    radius?: string | null;
    font?: string | null;
  } | null;
};
