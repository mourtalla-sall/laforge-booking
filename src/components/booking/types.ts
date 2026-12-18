export type BookingEvent = {
  type: "open" | "submit" | "success" | "error";
  provider: string;
};

/** 0 = dimanche, dates AAAA-MM-JJ. Les dates listées font exception aux jours habituels. */
export type BookingSchedule = {
  openDays: number[];
  closedDates: string[];
  openDates: string[];
};

export type BookingService = {
  id: string;
  label: string;
  description?: string;
  duration?: number; // minutes
  price?: string; // "70 €", "Gratuit"
  paymentRequired?: boolean;
  /** Jours réellement ouverts. Absent : seuls closedDays et les délais limitent le calendrier. */
  schedule?: BookingSchedule;
};

export type ExtraField = {
  name: string;
  label: string;
  type: "text" | "number" | "textarea";
  required?: boolean;
};

export type RequestConfig = {
  endpoint: string;
  paymentEndpoint?: string;
  slots: string[];
  /** Route renvoyant les créneaux libres d'une prestation et d'une date ; remplace alors `slots`. */
  slotsEndpoint?: string;
  closedDays?: number[]; // 0 = dimanche
  minDelayDays?: number;
  maxDelayDays?: number;
  extraFields?: ExtraField[];
  successMessage?: string;
};

export type CalcomConfig = {
  calLink: string;
  origin?: string;
  display: "inline" | "popup";
  buttonLabel?: string;
  namespace?: string;
  forwardQueryParams?: boolean;
  layout?: "month_view" | "week_view" | "column_view";
  hideEventTypeDetails?: boolean;
  useSlotsViewOnSmallScreen?: boolean;
  collectAppointmentDetails?: boolean;
};

export type PayloadConfig = {
  apiBase?: string;
};

/** AJOUT : mise en page. "split" = photo + carte, "card" = carte seule. */
export type BookingLayout = {
  variant?: "card" | "split";
  image?: string; // URL ; sans image, le mode "split" est ignoré
  imageAlt?: string; // vide = image décorative
  imageSide?: "left" | "right";
  imageFocus?: string; // cadrage CSS, ex. "center 65%"
  overlayTitle?: string;
  overlayText?: string;
};

export type BookingTheme = {
  primary?: string;
  onPrimary?: string; // couleur du texte sur --booking-primary
  background?: string;
  text?: string;
  radius?: string;
  font?: string;
  /** AJOUT : surcharge de n'importe quelle variable --booking-* */
  vars?: Record<string, string>;
};

export type BookingConfig = {
  provider: "request" | "calcom" | "payload";
  enabled?: boolean; // AJOUT : false = module masqué (défaut : true)
  title?: string;
  services?: BookingService[];
  request?: RequestConfig;
  calcom?: CalcomConfig;
  payload?: PayloadConfig;
  privacyUrl: string;
  theme?: BookingTheme;
  layout?: BookingLayout; // AJOUT
  footnote?: string; // AJOUT : ex. "Confirmation sous 24 h"
  className?: string; // AJOUT : classe pour surcharger le CSS depuis le site
  onEvent?: (e: BookingEvent) => void;
  /** Intégration iframe : page du site client où revenir après le paiement. */
  returnUrl?: string;
  /** Remplace la redirection vers Stripe (ex. l’iframe demande au site parent de l’ouvrir). */
  onCheckout?: (url: string) => void;
  fallback?: { phone?: string; email?: string };
};

export type BookingPayload = {
  requestToken?: string;
  site: string;
  service: string;
  date: string;
  slot: string;
  name: string;
  email: string;
  phone: string;
  message: string;
  appointmentMode: "salon" | "domicile" | "visio";
  appointmentAddress: string;
  extra: Record<string, string | number>;
  consent: boolean;
  submittedAt: string;
};

export type ProviderProps = { config: BookingConfig };