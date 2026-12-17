import { describe, expect, it, vi } from "vitest";
import type { Config, PayloadRequest } from "payload";
import {
  bookingPlugin,
  createBookingEndpoint,
  createRequestCheckoutEndpoint,
  getSlotsEndpoint,
  stripeWebhookEndpoint,
  withValidationDeadline,
} from "../../src/plugins/booking/bookingPlugin";
import {
  bookingCheckoutExpirationSeconds,
  calculateBookingPaymentAmount,
  createBookingCheckoutSession,
  getBookingStripeRequestOptions,
  getBookingStripeSecretKey,
  getBookingStripeWebhookSecret,
  isBookingStripeConfigured,
} from "../../src/plugins/booking/payment";
import {
  createStripeConnectAuthorizationUrl,
  createStripeConnectState,
  exchangeStripeConnectAuthorizationCode,
  getStripeConnectClientId,
  getStripeConnectPlatformSecretKey,
  getStripeConnectWebhookSecret,
  isStripeConnectAuthorizationConfigured,
  isValidStripeConnectState,
} from "../../src/plugins/booking/stripe-connect";
import type Stripe from "stripe";
import {
  calculateAvailableSlots,
  createReservationToken,
  isValidReservationToken,
} from "../../src/plugins/booking/slot-utils";
import { isBookingFormEnabled, toRequestFormServices } from "../../src/plugins/booking/formSettings";
import { toBookingSchedule } from "../../src/plugins/booking/schedule";
import { isOpenDay } from "../../src/components/booking/lib/dates";
import { validate, type FormValues } from "../../src/components/booking/lib/validation";
import type {
  PayloadBookingAvailability,
  PayloadBookingReservation,
  PayloadBookingService,
  PayloadBookingSettings,
} from "../../src/plugins/booking/types";

function futureDate() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate()))
    .toISOString()
    .slice(0, 10);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isReadAccess(value: unknown): value is (args: { req: PayloadRequest }) => unknown {
  return typeof value === "function";
}

function scheduleFor(date: string): PayloadBookingAvailability[] {
  return [{
    id: 1,
    service: 1,
    weekday: String(new Date(`${date}T00:00:00.000Z`).getUTCDay()),
    startTime: "09:00",
    endTime: "10:00",
  }];
}

describe("Payload booking plugin", () => {
  it("adds no collections, global, or endpoints unless enabled", async () => {
    const config = { collections: [], globals: [], endpoints: [] } as unknown as Config;
    expect(await bookingPlugin()(config)).toBe(config);

    const enabled = await bookingPlugin({ enabled: true })(config);
    expect(enabled.collections).toHaveLength(3);
    expect(enabled.globals).toHaveLength(1);
    expect(enabled.endpoints?.map((endpoint) => endpoint.path)).toEqual([
      "/booking/slots",
      "/booking",
      "/booking/request-checkout",
      "/booking/stripe-webhook",
      "/booking/stripe-connect/status",
      "/booking/stripe-connect/start",
      "/booking/stripe-connect/callback",
      "/booking/stripe-connect/disconnect",
    ]);
  });

  it("rejects malformed Request checkout submissions before accessing Payload", async () => {
    const response = await createRequestCheckoutEndpoint.handler({
      json: async () => ({}),
    } as unknown as PayloadRequest);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Vérifie les informations du formulaire.",
    });
  });

  it("requires a home address only for home appointments", () => {
    const form: FormValues = {
      name: "Client",
      email: "client@example.com",
      phone: "06 12 34 56 78",
      message: "",
      consent: true,
      extra: {},
      appointmentMode: "salon",
      appointmentAddress: "",
    };

    expect(validate(form)).toEqual({});
    expect(validate({ ...form, appointmentMode: "visio" })).toEqual({});
    expect(validate({ ...form, appointmentMode: "domicile" })).toHaveProperty(
      "appointmentAddress",
    );
    expect(
      validate({
        ...form,
        appointmentMode: "domicile",
        appointmentAddress: "10 rue des Fleurs, 75001 Paris",
      }),
    ).toEqual({});
    expect(validate({ ...form, appointmentMode: "" })).toHaveProperty("appointmentMode");
  });

  it("rejects Request checkout when a home appointment has no address", async () => {
    const payload = { findGlobal: vi.fn() };
    const response = await createRequestCheckoutEndpoint.handler({
      json: async () => ({
        requestToken: "test-request-token-0001",
        service: "p1",
        site: "example.com",
        date: futureDate(),
        slot: "09:00",
        name: "Client",
        email: "client@example.com",
        phone: "06 12 34 56 78",
        message: "",
        appointmentMode: "domicile",
        appointmentAddress: "",
        extra: {},
        consent: true,
        submittedAt: new Date().toISOString(),
      }),
      payload,
    } as unknown as PayloadRequest);

    expect(response.status).toBe(400);
    expect(payload.findGlobal).not.toHaveBeenCalled();
  });

  it("exposes a Stripe webhook endpoint and calculates full or half payments in cents", () => {
    expect(stripeWebhookEndpoint.path).toBe("/booking/stripe-webhook");
    expect(bookingCheckoutExpirationSeconds).toBe(30 * 60);
    expect(calculateBookingPaymentAmount(70, "full")).toBe(7000);
    expect(calculateBookingPaymentAmount(70, "half")).toBe(3500);
    expect(calculateBookingPaymentAmount(10.01, "half")).toBe(501);
    expect(() => calculateBookingPaymentAmount(0, "full")).toThrow(
      "Le prix de la prestation doit être supérieur à zéro.",
    );
  });

  it("creates an idempotent Checkout session with the configured expiry and return URLs", async () => {
    const checkoutSession = {
      id: "cs_test_booking",
      url: "https://checkout.stripe.com/c/pay/cs_test_booking",
    };
    const create = vi.fn().mockResolvedValue(checkoutSession);
    const stripe = {
      checkout: { sessions: { create } },
    } as unknown as Stripe;
    vi.stubEnv("BOOKING_PUBLIC_URL", "http://localhost:3000");
    const before = Math.floor(Date.now() / 1000);

    try {
      await expect(
        createBookingCheckoutSession(stripe, { stripeAccount: "acct_test_booking" }, {
          reservationId: 42,
          requestToken: "test-request-token-0042",
          customerEmail: "client@example.com",
          serviceName: "Consultation",
          amountCents: 3500,
          currency: "eur",
          paymentMode: "half",
        }),
      ).resolves.toBe(checkoutSession);

      expect(create).toHaveBeenCalledTimes(1);
      const [params, options] = create.mock.calls[0] as unknown as [
        Stripe.Checkout.SessionCreateParams,
        Stripe.RequestOptions,
      ];
      expect(params.expires_at).toBeGreaterThanOrEqual(before + bookingCheckoutExpirationSeconds);
      expect(params.expires_at).toBeLessThanOrEqual(
        Math.floor(Date.now() / 1000) + bookingCheckoutExpirationSeconds,
      );
      expect(params.line_items?.[0]?.price_data).toMatchObject({
        currency: "eur",
        unit_amount: 3500,
        product_data: { name: "Acompte de 50 % — Consultation" },
      });
      expect(params.success_url).toBe(
        "http://localhost:3000/booking/payment/success?session_id={CHECKOUT_SESSION_ID}",
      );
      expect(params.cancel_url).toBe(
        "http://localhost:3000/booking/payment/cancelled?reservation_id=42",
      );
      expect(options.idempotencyKey).toBe("booking-checkout-42-test-request-token-0042");
      expect(options.stripeAccount).toBe("acct_test_booking");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("prefers Stripe credentials configured in Payload over environment fallbacks", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_from_environment");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_from_environment");
    vi.stubEnv("BOOKING_PUBLIC_URL", "http://localhost:3000");

    try {
      const payloadConfig = {
        stripeSecretKey: "sk_test_from_payload",
        stripeWebhookSecret: "whsec_from_payload",
      };
      expect(getBookingStripeSecretKey(payloadConfig)).toBe("sk_test_from_payload");
      expect(getBookingStripeWebhookSecret(payloadConfig)).toBe("whsec_from_payload");
      expect(isBookingStripeConfigured(payloadConfig)).toBe(true);
      expect(getBookingStripeSecretKey({ stripeSecretKey: "" })).toBe("sk_test_from_environment");
      expect(getBookingStripeWebhookSecret({ stripeWebhookSecret: "" })).toBe(
        "whsec_from_environment",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("uses the platform key and Connect webhook secret for a connected Stripe account", () => {
    vi.stubEnv("STRIPE_CONNECT_CLIENT_ID", "ca_environment");
    vi.stubEnv("STRIPE_CONNECT_PLATFORM_SECRET_KEY", "sk_test_environment");
    vi.stubEnv("STRIPE_CONNECT_WEBHOOK_SECRET", "whsec_environment");
    vi.stubEnv("BOOKING_PUBLIC_URL", "http://localhost:3000");

    try {
      const connectedSettings = {
        stripeConnectAccountId: "acct_connected",
        stripeConnectLiveMode: false,
        stripeConnectClientId: "ca_payload",
        stripeConnectPlatformSecretKey: "sk_test_platform",
        stripeConnectWebhookSecret: "whsec_connect",
      };
      expect(getStripeConnectClientId(connectedSettings)).toBe("ca_payload");
      expect(getStripeConnectPlatformSecretKey(connectedSettings)).toBe("sk_test_platform");
      expect(getStripeConnectWebhookSecret(connectedSettings)).toBe("whsec_connect");
      expect(isStripeConnectAuthorizationConfigured(connectedSettings)).toBe(true);
      expect(getBookingStripeSecretKey(connectedSettings)).toBe("sk_test_platform");
      expect(getBookingStripeWebhookSecret(connectedSettings)).toBe("whsec_connect");
      expect(getBookingStripeRequestOptions(connectedSettings)).toEqual({
        stripeAccount: "acct_connected",
      });
      expect(isBookingStripeConfigured(connectedSettings)).toBe(true);
      expect(
        isBookingStripeConfigured({
          ...connectedSettings,
          stripeConnectLiveMode: true,
        }),
      ).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("signs and validates Stripe Connect state for the authenticated admin", () => {
    const now = 1_800_000_000_000;
    const state = createStripeConnectState(42, "payload-secret", now);

    expect(isValidStripeConnectState(state, 42, "payload-secret", now + 1000)).toBe(true);
    expect(isValidStripeConnectState(state, 43, "payload-secret", now + 1000)).toBe(false);
    expect(isValidStripeConnectState(state, 42, "wrong-secret", now + 1000)).toBe(false);
    expect(isValidStripeConnectState(state, 42, "payload-secret", now + 11 * 60 * 1000)).toBe(false);
  });

  it("creates an explicit Stripe Connect OAuth URL with a CSRF state", () => {
    const url = new URL(
      createStripeConnectAuthorizationUrl(
        "ca_test_platform",
        "https://booking.example/api/booking/stripe-connect/callback",
        "signed-state",
      ),
    );

    expect(url.origin).toBe("https://connect.stripe.com");
    expect(url.pathname).toBe("/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("ca_test_platform");
    expect(url.searchParams.get("scope")).toBe("read_write");
    expect(url.searchParams.get("state")).toBe("signed-state");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://booking.example/api/booking/stripe-connect/callback",
    );
  });

  it("exchanges the OAuth code without persisting the returned access token", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
        JSON.stringify({
          access_token: "sk_test_oauth_token",
          livemode: false,
          scope: "read_write",
          stripe_user_id: "acct_connected",
        }),
        { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      await expect(
        exchangeStripeConnectAuthorizationCode("one-time-code", "sk_test_platform"),
      ).resolves.toEqual({ id: "acct_connected", livemode: false });

      const [requestUrl, requestInit] = fetchMock.mock.calls[0];
      expect(requestUrl).toBe("https://connect.stripe.com/oauth/token");
      expect(new Headers(requestInit?.headers).get("Authorization")).toBe(
        `Basic ${Buffer.from("sk_test_platform:").toString("base64")}`,
      );
      expect(requestInit?.body).toEqual(
        new URLSearchParams({ code: "one-time-code", grant_type: "authorization_code" }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the establishment notification email private from public API reads", async () => {
    const config = { collections: [], globals: [], endpoints: [] } as unknown as Config;
    const enabled = await bookingPlugin({ enabled: true })(config);
    const settings = enabled.globals?.find((global) => global.slug === "booking-settings");
    const fields = settings?.fields
      .map((field): Record<string, unknown> | undefined =>
        isRecord(field) ? field : undefined,
      );
    const emailField = fields?.find((field) => field?.name === "notificationEmail");
    const stripeKeyField = fields?.find((field) => field?.name === "stripeSecretKey");
    const stripeWebhookField = fields?.find((field) => field?.name === "stripeWebhookSecret");
    const connectClientIdField = fields?.find((field) => field?.name === "stripeConnectClientId");
    const connectPlatformKeyField = fields?.find((field) => field?.name === "stripeConnectPlatformSecretKey");
    const connectWebhookField = fields?.find((field) => field?.name === "stripeConnectWebhookSecret");
    const enabledField = fields?.find((field) => field?.name === "enabled");
    const access = isRecord(emailField) && isRecord(emailField.access) ? emailField.access.read : undefined;

    expect(isRecord(enabledField) && enabledField.defaultValue).toBe(true);
    expect(isReadAccess(access)).toBe(true);
    if (!isReadAccess(access)) throw new Error("The notification email field must have read access configured.");
    expect(access({ req: { user: null } as PayloadRequest })).toBe(false);
    expect(access({ req: { user: { id: 1 } } as PayloadRequest })).toBe(true);

    for (const field of [
      stripeKeyField,
      stripeWebhookField,
      connectClientIdField,
      connectPlatformKeyField,
      connectWebhookField,
    ]) {
      const readAccess =
        isRecord(field) && isRecord(field.access) ? field.access.read : undefined;
      expect(isReadAccess(readAccess)).toBe(true);
      if (!isReadAccess(readAccess)) {
        throw new Error("Stripe secrets must have admin-only read access.");
      }
      expect(readAccess({ req: { user: null } as PayloadRequest })).toBe(false);
      expect(readAccess({ req: { user: { id: 1 } } as PayloadRequest })).toBe(true);
    }

    const stripeKeyValidator = stripeKeyField?.validate;
    const webhookValidator = stripeWebhookField?.validate;
    const connectClientIdValidator = connectClientIdField?.validate;
    const connectPlatformKeyValidator = connectPlatformKeyField?.validate;
    const connectWebhookValidator = connectWebhookField?.validate;
    expect(typeof stripeKeyValidator).toBe("function");
    expect(typeof webhookValidator).toBe("function");
    expect(typeof connectClientIdValidator).toBe("function");
    expect(typeof connectPlatformKeyValidator).toBe("function");
    expect(typeof connectWebhookValidator).toBe("function");
    if (
      typeof stripeKeyValidator !== "function" ||
      typeof webhookValidator !== "function" ||
      typeof connectClientIdValidator !== "function" ||
      typeof connectPlatformKeyValidator !== "function" ||
      typeof connectWebhookValidator !== "function"
    ) {
      throw new Error("Stripe credential validation is required.");
    }
    expect(stripeKeyValidator("sk_test_example")).toBe(true);
    expect(stripeKeyValidator("not-a-stripe-key")).toBe("La clé Stripe doit commencer par sk_test_ ou sk_live_.");
    expect(webhookValidator("whsec_example")).toBe(true);
    expect(webhookValidator("not-a-webhook-secret")).toBe(
      "Le secret de webhook doit commencer par whsec_.",
    );
    expect(connectClientIdValidator("ca_example")).toBe(true);
    expect(connectClientIdValidator("not-a-client-id")).toBe(
      "L’identifiant client Stripe Connect doit commencer par ca_.",
    );
    expect(connectPlatformKeyValidator("sk_live_example")).toBe(true);
    expect(connectPlatformKeyValidator("not-a-platform-key")).toBe(
      "La clé de plateforme doit commencer par sk_test_ ou sk_live_.",
    );
    expect(connectWebhookValidator("whsec_connect")).toBe(true);
    expect(connectWebhookValidator("not-a-webhook-secret")).toBe(
      "Le secret de webhook doit commencer par whsec_.",
    );
  });

  it("adds independent form toggles and keeps manual admin approval enabled", async () => {
    const config = { collections: [], globals: [], endpoints: [] } as unknown as Config;
    const enabled = await bookingPlugin({ enabled: true })(config);
    const settings = enabled.globals?.find((global) => global.slug === "booking-settings");
    const fields = settings?.fields
      .map((field): Record<string, unknown> | undefined =>
        isRecord(field) ? field : undefined,
      );

    expect(fields?.find((field) => field?.name === "demoRequestEnabled")?.defaultValue).toBe(true);
    expect(fields?.find((field) => field?.name === "calcomDemoEnabled")?.defaultValue).toBe(true);
    const autoConfirm = fields?.find((field) => field?.name === "autoConfirm");
    expect(isRecord(autoConfirm?.admin) && autoConfirm.admin.hidden).toBe(true);

    const reservations = enabled.collections?.find((item) => item.slug === "booking-reservations");
    const status = reservations?.fields
      .map((field): Record<string, unknown> | undefined =>
        isRecord(field) ? field : undefined,
      )
      .find((field) => field?.name === "status");
    expect(status?.defaultValue).toBe("pending");
  });

  it("toggles the demo and Cal.com forms independently in Payload", () => {
    const settings = {
      enabled: true,
      demoRequestEnabled: false,
      calcomDemoEnabled: true,
    };

    expect(isBookingFormEnabled(settings, "demoRequestEnabled")).toBe(false);
    expect(isBookingFormEnabled(settings, "calcomDemoEnabled")).toBe(true);
    expect(isBookingFormEnabled({ ...settings, enabled: false }, "calcomDemoEnabled")).toBe(false);
  });

  it("lists Payload services in the Request form with their real price", () => {
    const base = { id: 1, title: "Consultation", durationMinutes: 30, capacityPerSlot: 1, active: true };

    expect(
      toRequestFormServices([
        { ...base, publicId: "p1", priceAmount: 20, paymentRequired: true },
        { ...base, publicId: "p2", price: "Sur devis" },
        { ...base, publicId: "p3" },
        { ...base, publicId: "p4", price: "20" },
        { ...base, publicId: null },
      ], []).map(({ id, price, paymentRequired }) => [id, price?.replace(/\s/g, " "), paymentRequired]),
    ).toEqual([
      ["p1", "20 €", true],
      ["p2", "Sur devis", false],
      ["p3", "Gratuit", false],
      ["p4", "20 €", false],
    ]);
  });

  it("opens the Request calendar only on the days configured for each service", () => {
    const service = { id: 1, publicId: "p1", title: "A", durationMinutes: 30, capacityPerSlot: 1, active: true };
    const hours = { startTime: "09:00", endTime: "18:00" };

    const [first, second] = toRequestFormServices(
      [service, { ...service, id: 2, publicId: "p2" }],
      [
        // Le 28/12/2026 est un lundi, le 29 un mardi : seul le premier ferme réellement ce jour.
        { id: 1, service: 1, weekday: "1", ...hours, closedDates: [{ date: "2026-12-28" }, { date: "2026-12-29" }] },
        { id: 2, service: 1, weekday: "1", startTime: "19:00", endTime: "20:00" },
        { id: 3, service: 2, weekday: "6", ...hours },
      ],
    );
    expect(first.schedule).toEqual({ openDays: [1], closedDates: ["2026-12-28"], openDates: [] });
    expect(second.schedule).toEqual({ openDays: [6], closedDates: [], openDates: [] });
  });

  it("applies one-off closures and openings over the usual hours", () => {
    // 2030-01-05 est un samedi, 2030-01-07 un lundi.
    const availability: PayloadBookingAvailability[] = [
      { id: 1, service: 1, weekday: "1", startTime: "09:00", endTime: "11:00" },
    ];
    const exceptions = [
      { date: "2030-01-07", type: "closed" as const, startTime: "09:00", endTime: "18:00" },
      { date: "2030-01-05", type: "open" as const, startTime: "14:00", endTime: "16:00" },
      { date: "2030-01-14", type: "open" as const, startTime: "20:00", endTime: "21:00" },
    ];
    const slotsOn = (date: string) =>
      calculateAvailableSlots({
        date, durationMinutes: 60, capacityPerSlot: 1, availability, exceptions,
        reservations: [], timeZone: "Europe/Paris",
      }).map((slot) => slot.startTime);

    expect(slotsOn("2030-01-07")).toEqual([]);
    expect(slotsOn("2030-01-05")).toEqual(["14:00", "15:00"]);
    expect(slotsOn("2030-01-14")).toEqual(["20:00"]);
    expect(slotsOn("2030-01-21")).toEqual(["09:00", "10:00"]);
    expect(slotsOn("2030-01-12")).toEqual([]);

    const schedule = toBookingSchedule(availability, exceptions);
    expect(schedule).toEqual({ openDays: [1], closedDates: ["2030-01-07"], openDates: ["2030-01-05"] });
    expect(isOpenDay(new Date(2030, 0, 5), schedule)).toBe(true);
    expect(isOpenDay(new Date(2030, 0, 7), schedule)).toBe(false);
    expect(isOpenDay(new Date(2030, 0, 12), schedule)).toBe(false);
  });

  it("deletes a service with its hours, but never one that has reservations", async () => {
    const config = { collections: [], globals: [], endpoints: [] } as unknown as Config;
    const enabled = await bookingPlugin({ enabled: true })(config);
    const hook = enabled.collections?.find((item) => item.slug === "booking-services")?.hooks
      ?.beforeDelete?.[0];
    if (typeof hook !== "function") throw new Error("The service deletion hook is required.");
    const count = vi.fn().mockResolvedValue({ totalDocs: 1 });
    const remove = vi.fn();
    const args = { id: 5, req: { payload: { count, delete: remove } } } as unknown as Parameters<typeof hook>[0];

    await expect(hook(args)).rejects.toThrow("a des réservations");
    expect(remove).not.toHaveBeenCalled();

    count.mockResolvedValue({ totalDocs: 0 });
    await hook(args);
    expect(remove).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        collection: "booking-availability",
        where: { service: { equals: 5 } },
      }),
    );
  });

  it("opens a new service Monday to Friday, only when it is created", async () => {
    const config = { collections: [], globals: [], endpoints: [] } as unknown as Config;
    const enabled = await bookingPlugin({ enabled: true })(config);
    const hook = enabled.collections?.find((item) => item.slug === "booking-services")?.hooks
      ?.afterChange?.[0];
    if (typeof hook !== "function") throw new Error("The default opening hours hook is required.");
    const create = vi.fn();
    const args = { doc: { id: 5 }, req: { payload: { create } } };

    await hook({ ...args, operation: "update" } as unknown as Parameters<typeof hook>[0]);
    expect(create).not.toHaveBeenCalled();
    await hook({ ...args, operation: "create" } as unknown as Parameters<typeof hook>[0]);
    expect(create.mock.calls.map(([call]) => call.data)).toEqual(
      ["1", "2", "3", "4", "5"].map((weekday) => ({
        service: 5, weekday, startTime: "09:00", endTime: "18:00",
      })),
    );
  });

  it("adds a 24-hour response deadline to pending messages without duplicating it", () => {
    expect(withValidationDeadline("Demande reçue.")).toBe(
      "Demande reçue. L’établissement vous répondra sous 24 h.",
    );
    expect(withValidationDeadline("Réponse sous 24 heures.")).toBe("Réponse sous 24 heures.");
  });

  it("emails the admin the 24-hour deadline and tells the client when confirmed", async () => {
    const config = { collections: [], globals: [], endpoints: [] } as unknown as Config;
    const enabled = await bookingPlugin({ enabled: true })(config);
    const collection = enabled.collections?.find((item) => item.slug === "booking-reservations");
    const afterChange = collection?.hooks?.afterChange?.[0];
    if (typeof afterChange !== "function") throw new Error("The reservation email hook is required.");

    const sendEmail = vi.fn().mockResolvedValue(undefined);
    const payload = {
      email: { name: "test-mail-adapter" },
      logger: { error: vi.fn() },
      findGlobal: vi.fn().mockResolvedValue({
        notificationEmail: "owner@example.com",
        pendingMessage: "Votre demande est en attente.",
        successMessage: "Votre réservation est confirmée.",
      }),
      sendEmail,
    };
    const req = { payload } as unknown as PayloadRequest;
    const pendingReservation: PayloadBookingReservation = {
      id: 1,
      service: 1,
      serviceName: "Consultation",
      date: futureDate(),
      startTime: "09:00",
      name: "Client",
      email: "client@example.com",
      phone: "06 12 34 56 78",
      appointmentMode: "domicile",
      appointmentAddress: "10 rue des Fleurs, 75001 Paris",
      consent: true,
      status: "pending",
    };

    await afterChange({
      doc: pendingReservation,
      operation: "create",
      previousDoc: undefined,
      req,
    } as Parameters<typeof afterChange>[0]);

    expect(sendEmail).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        to: "client@example.com",
        text: expect.stringContaining("vous répondra sous 24 h"),
      }),
    );
    expect(sendEmail).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        text: expect.stringContaining("Mode de rendez-vous : À domicile"),
      }),
    );
    expect(sendEmail).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        to: "owner@example.com",
        replyTo: { name: "Client", address: "client@example.com" },
        subject: expect.stringContaining("sous 24 h"),
        text: expect.stringContaining("10 rue des Fleurs, 75001 Paris"),
      }),
    );

    sendEmail.mockClear();
    await afterChange({
      doc: { ...pendingReservation, status: "confirmed" },
      operation: "update",
      previousDoc: pendingReservation,
      req,
    } as Parameters<typeof afterChange>[0]);

    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "client@example.com",
        subject: "Réservation confirmée",
        text: expect.stringContaining("Votre réservation est confirmée."),
      }),
    );
  });

  it("blocks slot loading and new bookings when disabled in Payload", async () => {
    const date = futureDate();
    const payload = {
      findGlobal: vi.fn().mockResolvedValue({ enabled: false }),
      logger: { error: vi.fn() },
    };
    const slotsRequest = {
      url: `http://localhost/api/booking/slots?service=1&date=${date}`,
      payload,
    } as unknown as PayloadRequest;
    const slotsResponse = await getSlotsEndpoint.handler(slotsRequest);
    expect(slotsResponse.status).toBe(503);
    await expect(slotsResponse.json()).resolves.toMatchObject({
      error: "Le module de réservation est désactivé dans Payload.",
    });

    const bookingRequest = {
      json: async () => ({
        service: 1,
        date,
        startTime: "09:00",
        name: "Client",
        email: "client@example.com",
        phone: "06 12 34 56 78",
        appointmentMode: "salon",
        appointmentAddress: "",
        consent: true,
        honeypot: "",
        requestToken: "test-request-token-0001",
      }),
      payload,
    } as unknown as PayloadRequest;
    const bookingResponse = await createBookingEndpoint.handler(bookingRequest);
    expect(bookingResponse.status).toBe(503);
    await expect(bookingResponse.json()).resolves.toMatchObject({
      error: "Le module de réservation est désactivé dans Payload.",
    });
  });

  it("removes booked seats and closed dates from available slots", () => {
    const date = futureDate();
    const availability = scheduleFor(date);
    const booked: PayloadBookingReservation[] = [{
      id: 1,
      service: 1,
      serviceName: "Consultation",
      date,
      startTime: "09:00",
      seatNumber: 1,
      name: "Client",
      email: "client@example.com",
      phone: "06 12 34 56 78",
      appointmentMode: "salon",
      appointmentAddress: "",
      consent: true,
      status: "confirmed",
    }];

    expect(calculateAvailableSlots({
      date,
      durationMinutes: 30,
      capacityPerSlot: 1,
      availability,
      reservations: booked,
      timeZone: "Europe/Paris",
    })).toEqual([{ startTime: "09:30", remainingSeats: 1 }]);

    expect(calculateAvailableSlots({
      date,
      durationMinutes: 30,
      capacityPerSlot: 1,
      availability: availability.map((item) => ({
        ...item,
        closedDates: [{ date }],
      })),
      reservations: [],
      timeZone: "Europe/Paris",
    })).toEqual([]);
  });

  it("hides every slot overlapped by an off-grid booking", () => {
    const date = futureDate();
    const booking = {
      id: 1, service: 1, serviceName: "A", date, startTime: "09:15", seatNumber: 1,
      name: "Client", email: "client@example.com", phone: "0612345678", consent: true,
      status: "pending" as const,
    };
    const args = {
      date, durationMinutes: 30, availability: scheduleFor(date), timeZone: "Europe/Paris",
      reservations: [booking],
    };
    expect(calculateAvailableSlots({ ...args, capacityPerSlot: 1 })).toEqual([]);
    expect(calculateAvailableSlots({ ...args, capacityPerSlot: 2 })).toEqual([
      { startTime: "09:00", remainingSeats: 1 },
      { startTime: "09:30", remainingSeats: 1 },
    ]);
  });

  it("requires a valid signed token and the three-second minimum", () => {
    const date = futureDate();
    const issuedAt = 10_000;
    const secret = "test-payload-secret";
    const token = createReservationToken(1, date, issuedAt, secret);

    expect(isValidReservationToken({
      token,
      serviceId: 1,
      date,
      secret,
      now: issuedAt + 2_999,
    })).toBe(false);
    expect(isValidReservationToken({
      token,
      serviceId: 1,
      date,
      secret,
      now: issuedAt + 3_000,
    })).toBe(true);
    expect(isValidReservationToken({
      token,
      serviceId: 2,
      date,
      secret,
      now: issuedAt + 4_000,
    })).toBe(false);
  });

  it("returns 409 when another request takes the final seat", async () => {
    const date = futureDate();
    const secret = "test-payload-secret";
    const service: PayloadBookingService = {
      id: 1,
      title: "Consultation",
      durationMinutes: 30,
      capacityPerSlot: 1,
      active: true,
    };
    const availability = scheduleFor(date);
    const settings: PayloadBookingSettings = {
      notificationEmail: "owner@example.com",
      autoConfirm: true,
      minDelayDays: 0,
      maxAdvanceDays: 500,
      timeZone: "Europe/Paris",
    };
    const reservations: PayloadBookingReservation[] = [];
    const payload = {
      secret,
      email: { name: "test-mail-adapter" },
      logger: { error: vi.fn() },
      findGlobal: vi.fn().mockResolvedValue(settings),
      find: vi.fn(async ({ collection }: { collection: string }) => ({
        docs:
          collection === "booking-services"
            ? [service]
            : collection === "booking-availability"
              ? availability
              : reservations,
        hasNextPage: false,
      })),
      create: vi.fn(async () => {
        reservations.push({
          id: 99,
          service: 1,
          serviceName: service.title,
          date,
          startTime: "09:00",
          seatNumber: 1,
          name: "Another client",
          email: "other@example.com",
          phone: "06 12 34 56 78",
          appointmentMode: "domicile",
          appointmentAddress: "10 rue des Fleurs, 75001 Paris",
          consent: true,
          status: "confirmed",
        });
        throw Object.assign(new Error("unique conflict"), { code: "23505" });
      }),
    };
    const req = {
      url: "http://localhost/api/booking",
      json: async () => ({
        service: 1,
        date,
        startTime: "09:00",
        name: "Client",
        email: "client@example.com",
        phone: "06 12 34 56 78",
        appointmentMode: "domicile",
        appointmentAddress: "10 rue des Fleurs, 75001 Paris",
        consent: true,
        honeypot: "",
        requestToken: "test-request-token-0002",
        reservationToken: createReservationToken(1, date, Date.now() - 5_000, secret),
      }),
      payload,
    } as unknown as PayloadRequest;

    const response = await createBookingEndpoint.handler(req);
    expect(response.status).toBe(409);
    expect(payload.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          appointmentMode: "domicile",
          appointmentAddress: "10 rue des Fleurs, 75001 Paris",
        }),
      }),
    );
    await expect(response.json()).resolves.toMatchObject({
      error: "Ce créneau vient d’être pris. Choisis-en un autre.",
      slots: [{ startTime: "09:30", remainingSeats: 1 }],
    });
  });

  it("returns the existing reservation on a repeated Payload submission", async () => {
    const date = futureDate();
    const secret = "test-payload-secret";
    const requestToken = "test-request-token-0003";
    const service: PayloadBookingService = {
      id: 1,
      title: "Consultation",
      durationMinutes: 30,
      capacityPerSlot: 1,
      active: true,
    };
    const existing: PayloadBookingReservation = {
      id: 42,
      service: 1,
      serviceName: service.title,
      date,
      startTime: "09:00",
      seatNumber: 1,
      name: "Client",
      email: "client@example.com",
      phone: "06 12 34 56 78",
      consent: true,
      requestToken,
      status: "pending",
      paymentStatus: "not_required",
    };
    const payload = {
      secret,
      email: { name: "test-mail-adapter" },
      logger: { error: vi.fn() },
      findGlobal: vi.fn().mockResolvedValue({
        enabled: true,
        notificationEmail: "owner@example.com",
        minDelayDays: 0,
        maxAdvanceDays: 500,
        timeZone: "Europe/Paris",
        pendingMessage: "Votre demande est en attente.",
      }),
      find: vi.fn(async ({ collection }: { collection: string }) => ({
        docs:
          collection === "booking-services"
            ? [service]
            : collection === "booking-availability"
              ? scheduleFor(date)
              : [existing],
        hasNextPage: false,
      })),
      create: vi.fn(),
    };
    const req = {
      url: "http://localhost/api/booking",
      json: async () => ({
        service: 1,
        date,
        startTime: "09:00",
        name: "Client",
        email: "client@example.com",
        phone: "06 12 34 56 78",
        appointmentMode: "salon",
        appointmentAddress: "",
        consent: true,
        honeypot: "",
        requestToken,
        reservationToken: createReservationToken(1, date, Date.now() - 5_000, secret),
      }),
      payload,
    } as unknown as PayloadRequest;

    const response = await createBookingEndpoint.handler(req);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      id: 42,
      status: "pending",
      message: "Votre demande est en attente. L’établissement vous répondra sous 24 h.",
    });
    expect(payload.create).not.toHaveBeenCalled();
  });
});
