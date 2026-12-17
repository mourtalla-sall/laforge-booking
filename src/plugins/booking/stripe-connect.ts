import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

type StripeConnectStatePayload = {
  issuedAt: number;
  nonce: string;
  userId: string;
};

export type StripeConnectAccount = {
  id: string;
  livemode: boolean;
};

export type StripeConnectConfig = {
  stripeConnectClientId?: string | null;
  stripeConnectPlatformSecretKey?: string | null;
  stripeConnectWebhookSecret?: string | null;
};

const stripeConnectAuthorizeUrl = "https://connect.stripe.com/oauth/authorize";
const stripeConnectTokenUrl = "https://connect.stripe.com/oauth/token";
const stripeConnectDeauthorizeUrl = "https://connect.stripe.com/oauth/deauthorize";
const stateLifetimeMs = 10 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function getStripeConnectClientId(config?: StripeConnectConfig): string | undefined {
  return config?.stripeConnectClientId?.trim() || process.env.STRIPE_CONNECT_CLIENT_ID;
}

export function getStripeConnectPlatformSecretKey(
  config?: StripeConnectConfig,
): string | undefined {
  return (
    config?.stripeConnectPlatformSecretKey?.trim() ||
    process.env.STRIPE_CONNECT_PLATFORM_SECRET_KEY
  );
}

export function getStripeConnectWebhookSecret(
  config?: StripeConnectConfig,
): string | undefined {
  return config?.stripeConnectWebhookSecret?.trim() || process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
}

export function isStripeConnectAuthorizationConfigured(
  config?: StripeConnectConfig,
): boolean {
  const clientId = getStripeConnectClientId(config);
  const platformSecretKey = getStripeConnectPlatformSecretKey(config);
  if (
    !clientId?.startsWith("ca_") ||
    !platformSecretKey ||
    !/^sk_(test|live)_/.test(platformSecretKey) ||
    !process.env.BOOKING_PUBLIC_URL
  ) {
    return false;
  }

  try {
    getStripeConnectRedirectUri();
  } catch {
    return false;
  }

  return true;
}

export function getStripeConnectRedirectUri(): string {
  const configuredUrl = process.env.BOOKING_PUBLIC_URL;
  if (!configuredUrl) {
    throw new Error("Configure BOOKING_PUBLIC_URL pour connecter Stripe.");
  }

  const url = new URL(configuredUrl);
  const isLocalhost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(isLocalhost && url.protocol === "http:")) {
    throw new Error("BOOKING_PUBLIC_URL doit utiliser HTTPS, sauf en développement local.");
  }

  return `${url.origin}/api/booking/stripe-connect/callback`;
}

export function createStripeConnectState(
  userId: string | number,
  payloadSecret: string,
  now = Date.now(),
): string {
  const payload: StripeConnectStatePayload = {
    issuedAt: now,
    nonce: randomBytes(24).toString("base64url"),
    userId: String(userId),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", payloadSecret)
    .update(encodedPayload)
    .digest("base64url");

  return `${encodedPayload}.${signature}`;
}

export function isValidStripeConnectState(
  state: string,
  userId: string | number,
  payloadSecret: string,
  now = Date.now(),
): boolean {
  const [encodedPayload, providedSignature, ...extraParts] = state.split(".");
  if (!encodedPayload || !providedSignature || extraParts.length > 0) return false;

  const expectedSignature = createHmac("sha256", payloadSecret)
    .update(encodedPayload)
    .digest();
  let actualSignature: Buffer;
  try {
    actualSignature = Buffer.from(providedSignature, "base64url");
  } catch {
    return false;
  }
  if (
    actualSignature.length !== expectedSignature.length ||
    !timingSafeEqual(actualSignature, expectedSignature)
  ) {
    return false;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as Partial<StripeConnectStatePayload>;
    return (
      typeof payload.userId === "string" &&
      payload.userId === String(userId) &&
      typeof payload.issuedAt === "number" &&
      Number.isFinite(payload.issuedAt) &&
      payload.issuedAt <= now &&
      now - payload.issuedAt <= stateLifetimeMs &&
      typeof payload.nonce === "string" &&
      payload.nonce.length >= 32
    );
  } catch {
    return false;
  }
}

export function createStripeConnectAuthorizationUrl(
  clientId: string,
  redirectUri: string,
  state: string,
): string {
  const url = new URL(stripeConnectAuthorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("scope", "read_write");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

export async function exchangeStripeConnectAuthorizationCode(
  code: string,
  platformSecretKey: string,
): Promise<StripeConnectAccount> {
  if (!/^sk_(test|live)_/.test(platformSecretKey)) {
    throw new Error("La clé secrète de la plateforme Stripe Connect est invalide.");
  }

  const body = new URLSearchParams({
    code,
    grant_type: "authorization_code",
  });
  const response = await fetch(stripeConnectTokenUrl, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${platformSecretKey}:`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
    cache: "no-store",
  });

  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error("Stripe a retourné une réponse de connexion illisible.");
  }
  if (!isRecord(result)) {
    throw new Error("Stripe a retourné une réponse de connexion invalide.");
  }

  if (!response.ok) {
    const errorCode = typeof result.error === "string" ? result.error : "unknown_error";
    throw new Error(`Stripe a refusé la connexion du compte (${errorCode}).`);
  }
  if (
    typeof result.stripe_user_id !== "string" ||
    !/^acct_[A-Za-z0-9]+$/.test(result.stripe_user_id) ||
    typeof result.livemode !== "boolean" ||
    result.scope !== "read_write"
  ) {
    throw new Error("La réponse de connexion Stripe ne contient pas les informations attendues.");
  }

  const platformLiveMode = platformSecretKey.startsWith("sk_live_");
  if (result.livemode !== platformLiveMode) {
    throw new Error("Le mode du compte Stripe connecté ne correspond pas à la clé de plateforme.");
  }

  return { id: result.stripe_user_id, livemode: result.livemode };
}

export async function deauthorizeStripeConnectAccount(
  accountId: string,
  clientId: string,
  platformSecretKey: string,
): Promise<void> {
  if (!/^acct_[A-Za-z0-9]+$/.test(accountId)) {
    throw new Error("L’identifiant du compte Stripe à déconnecter est invalide.");
  }
  if (!/^sk_(test|live)_/.test(platformSecretKey)) {
    throw new Error("La clé secrète de la plateforme Stripe Connect est invalide.");
  }

  const response = await fetch(stripeConnectDeauthorizeUrl, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${platformSecretKey}:`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      client_id: clientId,
      stripe_user_id: accountId,
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Stripe a refusé la déconnexion du compte (HTTP ${response.status}).`);
  }
}
