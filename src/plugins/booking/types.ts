export type PayloadBookingService = {
  id: number;
  publicId?: string | null;
  title: string;
  description?: string | null;
  durationMinutes: number;
  price?: string | null;
  priceAmount?: number | null;
  paymentRequired?: boolean | null;
  paymentMode?: "full" | "half" | null;
  capacityPerSlot: number;
  active: boolean;
  exceptions?: PayloadBookingException[] | null;
};

export type PayloadBookingException = {
  date: string;
  type: "closed" | "open";
  startTime?: string | null;
  endTime?: string | null;
  id?: string | null;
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
  appointmentMode?: "salon" | "domicile" | "visio" | null;
  appointmentAddress?: string | null;
  consent: boolean;
  provider?: "payload" | "request" | null;
  site?: string | null;
  externalServiceId?: string | null;
  extra?: unknown;
  submittedAt?: string | null;
  requestToken?: string | null;
  status: "pending_payment" | "pending" | "confirmed" | "cancelled";
  paymentStatus?: "not_required" | "pending" | "paid" | "expired" | "refunded" | "failed" | null;
  paymentAmount?: number | null;
  paymentCurrency?: string | null;
  stripeCheckoutSessionId?: string | null;
  stripePaymentIntentId?: string | null;
  stripeAccountId?: string | null;
  refundStatus?: "not_required" | "pending" | "succeeded" | "failed" | null;
  requestWebhookSentAt?: string | null;
};

export type PayloadBookingSettings = {
  enabled?: boolean | null;
  paymentsEnabled?: boolean | null;
  stripeSecretKey?: string | null;
  stripeWebhookSecret?: string | null;
  stripeConnectAccountId?: string | null;
  stripeConnectLiveMode?: boolean | null;
  stripeConnectClientId?: string | null;
  stripeConnectPlatformSecretKey?: string | null;
  stripeConnectWebhookSecret?: string | null;
  requestWebhookUrl?: string | null;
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
