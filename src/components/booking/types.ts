export type BookingEvent = {
  type: "open" | "submit" | "success" | "error";
  provider: string;
};

export type BookingService = {
  id: string;
  label: string;
  description?: string;
  duration?: number; // minutes
  price?: string; // "70 €", "Gratuit"
};

export type ExtraField = {
  name: string;
  label: string;
  type: "text" | "number" | "textarea";
  required?: boolean;
};

export type RequestConfig = {
  endpoint: string;
  slots: string[];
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
};

export type PayloadConfig = {
  apiBase?: string;
  autoConfirm?: boolean;
  successMessage?: string;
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
  fallback?: { phone?: string; email?: string };
};

export type BookingPayload = {
  site: string;
  service: string;
  date: string;
  slot: string;
  name: string;
  email: string;
  phone: string;
  message: string;
  extra: Record<string, string | number>;
  consent: boolean;
  submittedAt: string;
};

export type ProviderProps = { config: BookingConfig };