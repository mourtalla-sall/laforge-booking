import Stripe from "stripe";
import {
  getStripeConnectPlatformSecretKey,
  getStripeConnectWebhookSecret,
} from "./stripe-connect";

export const bookingCheckoutExpirationSeconds = 30 * 60;

export type BookingPaymentMode = "full" | "half";
export type BookingStripeConfig = {
  stripeSecretKey?: string | null;
  stripeWebhookSecret?: string | null;
  stripeConnectAccountId?: string | null;
  stripeConnectLiveMode?: boolean | null;
  stripeConnectClientId?: string | null;
  stripeConnectPlatformSecretKey?: string | null;
  stripeConnectWebhookSecret?: string | null;
};

export function calculateBookingPaymentAmount(
  priceEuros: number,
  mode: BookingPaymentMode,
): number {
  if (!Number.isFinite(priceEuros) || priceEuros <= 0) {
    throw new Error("Le prix de la prestation doit être supérieur à zéro.");
  }

  const totalCents = Math.round(priceEuros * 100);
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
    throw new Error("Le prix de la prestation est invalide.");
  }

  return mode === "half" ? Math.round(totalCents / 2) : totalCents;
}

export function getBookingStripeSecretKey(
  config?: BookingStripeConfig,
  connectedAccountId?: string | null,
): string | undefined {
  if (connectedAccountId || config?.stripeConnectAccountId) {
    return getStripeConnectPlatformSecretKey(config);
  }
  return config?.stripeSecretKey?.trim() || process.env.STRIPE_SECRET_KEY;
}

export function getBookingStripe(
  config?: BookingStripeConfig,
  connectedAccountId?: string | null,
): Stripe {
  const secretKey = getBookingStripeSecretKey(config, connectedAccountId);
  if (!secretKey) {
    throw new Error(
      connectedAccountId || config?.stripeConnectAccountId
        ? "Configure STRIPE_CONNECT_PLATFORM_SECRET_KEY pour utiliser le compte Stripe connecté."
        : "Connecte un compte Stripe dans Payload ou configure STRIPE_SECRET_KEY.",
    );
  }

  return new Stripe(secretKey);
}

export function getBookingStripeRequestOptions(
  config?: BookingStripeConfig,
  connectedAccountId?: string | null,
): Stripe.RequestOptions | undefined {
  const accountId = connectedAccountId || config?.stripeConnectAccountId;
  return accountId ? { stripeAccount: accountId } : undefined;
}

export function getBookingStripeWebhookSecret(
  config?: BookingStripeConfig,
  connectedAccountId?: string | null,
): string | undefined {
  if (connectedAccountId || config?.stripeConnectAccountId) {
    return getStripeConnectWebhookSecret(config);
  }
  return config?.stripeWebhookSecret?.trim() || process.env.STRIPE_WEBHOOK_SECRET;
}

export function isBookingStripeConfigured(config?: BookingStripeConfig): boolean {
  const secretKey = getBookingStripeSecretKey(config, config?.stripeConnectAccountId);
  const webhookSecret = getBookingStripeWebhookSecret(config, config?.stripeConnectAccountId);
  if (
    !secretKey ||
    !/^sk_(test|live)_/.test(secretKey) ||
    !webhookSecret?.startsWith("whsec_") ||
    !process.env.BOOKING_PUBLIC_URL
  ) {
    return false;
  }
  if (config?.stripeConnectAccountId) {
    return config.stripeConnectLiveMode === secretKey.startsWith("sk_live_");
  }
  return true;
}

export function getBookingPublicUrl(): string {
  const configuredUrl = process.env.BOOKING_PUBLIC_URL;
  if (!configuredUrl) {
    throw new Error("Configure BOOKING_PUBLIC_URL pour créer les liens de paiement.");
  }

  const url = new URL(configuredUrl);
  const isLocalhost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(isLocalhost && url.protocol === "http:")) {
    throw new Error("BOOKING_PUBLIC_URL doit utiliser HTTPS, sauf en développement local.");
  }

  return url.origin;
}

export async function createBookingCheckoutSession(
  stripe: Stripe,
  requestOptions: Stripe.RequestOptions | undefined,
  args: {
    reservationId: number;
    requestToken: string;
    customerEmail: string;
    serviceName: string;
    amountCents: number;
    currency: string;
    paymentMode: BookingPaymentMode;
    /** Page du site client où revenir après le paiement (déjà validée). */
    returnUrl?: string;
  },
): Promise<Stripe.Checkout.Session> {
  if (!Number.isSafeInteger(args.amountCents) || args.amountCents <= 0) {
    throw new Error("Le montant du paiement est invalide.");
  }

  const publicUrl = getBookingPublicUrl();
  const reservationId = String(args.reservationId);
  const returnParam = args.returnUrl ? `&return=${encodeURIComponent(args.returnUrl)}` : "";
  const description =
    args.paymentMode === "half" ? "Acompte de 50 %" : "Paiement complet";

  return stripe.checkout.sessions.create(
    {
      mode: "payment",
      customer_email: args.customerEmail,
      expires_at: Math.floor(Date.now() / 1000) + bookingCheckoutExpirationSeconds,
      line_items: [
        {
          price_data: {
            currency: args.currency.toLowerCase(),
            unit_amount: args.amountCents,
            product_data: { name: `${description} — ${args.serviceName}` },
          },
          quantity: 1,
        },
      ],
      metadata: { bookingReservationId: reservationId },
      payment_intent_data: {
        metadata: { bookingReservationId: reservationId },
      },
      success_url: `${publicUrl}/booking/payment/success?session_id={CHECKOUT_SESSION_ID}${returnParam}`,
      cancel_url: `${publicUrl}/booking/payment/cancelled?reservation_id=${encodeURIComponent(reservationId)}${returnParam}`,
    },
    {
      ...requestOptions,
      // Le numéro seul peut resservir (base réinitialisée, autre environnement) : Stripe refuserait alors la session.
      idempotencyKey: `booking-checkout-${reservationId}-${args.requestToken}`,
    },
  );
}
