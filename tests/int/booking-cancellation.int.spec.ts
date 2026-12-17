import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Config, PayloadRequest } from "payload";
import type {
  PayloadBookingAvailability,
  PayloadBookingReservation,
} from "../../src/plugins/booking/types";

const stripe = vi.hoisted(() => ({
  refund: vi.fn(),
  expire: vi.fn(),
  retrieve: vi.fn(),
  event: vi.fn(),
}));

vi.mock("stripe", () => ({
  default: class {
    refunds = { create: stripe.refund };
    checkout = { sessions: { expire: stripe.expire, retrieve: stripe.retrieve } };
    webhooks = { constructEvent: stripe.event };
  },
}));

import {
  bookingPlugin,
  createRequestCheckoutEndpoint,
  stripeWebhookEndpoint,
} from "../../src/plugins/booking/bookingPlugin";
import { appointmentsOverlap, isWithinAvailability } from "../../src/plugins/booking/slot-utils";

type Doc = Record<string, unknown>;
type Hook = (args: Doc) => unknown;

const settings = {
  enabled: true,
  stripeSecretKey: "sk_test_fake",
  stripeWebhookSecret: "whsec_fake",
  stripeConnectPlatformSecretKey: "sk_test_platform",
  notificationEmail: "owner@example.com",
  requestWebhookUrl: "https://example.com/webhook",
  minDelayDays: 0,
  maxAdvanceDays: 90,
  timeZone: "Europe/Paris",
};

/** Payload en mémoire : une seule réservation, mais les vrais hooks de la collection. */
async function setup(initial: Doc) {
  const config = { collections: [], globals: [], endpoints: [] } as unknown as Config;
  const enabled = await bookingPlugin({ enabled: true })(config);
  const hooks = enabled.collections?.find((item) => item.slug === "booking-reservations")?.hooks;
  const beforeChange = (hooks?.beforeChange ?? []) as unknown as Hook[];
  const afterChange = (hooks?.afterChange ?? []) as unknown as Hook[];

  let version = 0;
  const state: { doc: Doc } = {
    doc: {
      id: 7,
      serviceName: "Consultation",
      date: "2027-01-14",
      startTime: "09:00",
      name: "Client",
      email: "client@example.com",
      provider: "payload",
      refundStatus: "not_required",
      paymentAmount: 7000,
      paymentCurrency: "eur",
      stripeCheckoutSessionId: "cs_1",
      updatedAt: "v0",
      ...initial,
    },
  };
  const sendEmail = vi.fn().mockResolvedValue(undefined);
  const req = { headers: new Headers({ "stripe-signature": "sig" }), text: async () => "{}" } as Doc;

  async function update({ data: input }: { data: Doc }) {
    const previousDoc = state.doc;
    let data = { ...input };
    for (const hook of beforeChange) {
      data = (await hook({ data, operation: "update", originalDoc: previousDoc, req })) as Doc;
    }
    version += 1;
    let doc: Doc = { ...previousDoc, ...data, updatedAt: `v${version}` };
    state.doc = doc;
    for (const hook of afterChange) {
      doc = (await hook({ doc, operation: "update", previousDoc, req })) as Doc;
    }
    return doc;
  }

  req.payload = {
    email: { name: "test-mail-adapter" },
    logger: { error: vi.fn() },
    findGlobal: vi.fn().mockResolvedValue(settings),
    find: vi.fn(async () => ({ docs: [state.doc], hasNextPage: false })),
    sendEmail,
    update,
  };
  return { req: req as unknown as PayloadRequest, sendEmail, state, update };
}

beforeEach(() => {
  stripe.refund.mockReset().mockResolvedValue({ id: "re_1" });
  stripe.expire.mockReset().mockResolvedValue({ id: "cs_1" });
  stripe.event.mockReset();
  stripe.retrieve.mockReset();
});

describe("Manual confirmation of a booking awaiting payment", () => {
  const awaiting = { status: "pending_payment", paymentStatus: "pending", provider: "request" };
  const paidSession = {
    id: "cs_1", payment_status: "paid", amount_total: 7000, currency: "eur", payment_intent: "pi_1",
    metadata: { bookingReservationId: "7" },
  };

  it("confirms once Stripe reports the payment, and a late webhook changes nothing", async () => {
    const fetchMock = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    stripe.retrieve.mockResolvedValue(paidSession);
    const { req, sendEmail, state, update } = await setup(awaiting);
    (req as unknown as Doc).user = { id: 1 };

    try {
      await update({ data: { status: "confirmed" } });
      expect(state.doc).toMatchObject({
        status: "confirmed", paymentStatus: "paid", stripePaymentIntentId: "pi_1",
      });
      expect(state.doc.requestWebhookSentAt).toBeTruthy();
      expect(sendEmail).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ to: "client@example.com", subject: "Réservation confirmée" }),
      );

      stripe.event.mockReturnValue({
        id: "evt_1", type: "checkout.session.completed", data: { object: paidSession },
      });
      expect((await stripeWebhookEndpoint.handler(req)).status).toBe(200);
      expect(state.doc.status).toBe("confirmed");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps a confirmed booking confirmed when the webhook retries the forwarding", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
    const { req, state } = await setup({ ...awaiting, status: "confirmed", paymentStatus: "paid" });
    stripe.event.mockReturnValue({
      id: "evt_1", type: "checkout.session.completed", data: { object: paidSession },
    });
    try {
      await stripeWebhookEndpoint.handler(req);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(state.doc.status).toBe("confirmed");
  });

  it.each([
    ["unpaid", { ...paidSession, payment_status: "unpaid" }, "pas encore payé"],
    ["paid with another amount", { ...paidSession, amount_total: 1 }, "ne correspond pas"],
  ])("refuses a booking %s", async (_, session, message) => {
    stripe.retrieve.mockResolvedValue(session);
    const { sendEmail, state, update } = await setup(awaiting);
    await expect(update({ data: { status: "confirmed" } })).rejects.toThrow(message);
    expect(state.doc.status).toBe("pending_payment");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("refuses when Stripe cannot be reached", async () => {
    stripe.retrieve.mockRejectedValue(new Error("network"));
    const { update } = await setup(awaiting);
    await expect(update({ data: { status: "confirmed" } })).rejects.toThrow("Impossible de vérifier");
  });
});

describe("Cancelled booking payments", () => {
  it("expires the Stripe link when a booking awaiting payment is cancelled", async () => {
    const { update } = await setup({
      status: "pending_payment",
      paymentStatus: "pending",
      stripeAccountId: "acct_1",
    });
    await update({ data: { status: "cancelled" } });

    expect(stripe.expire).toHaveBeenCalledExactlyOnceWith("cs_1", {}, { stripeAccount: "acct_1" });
    expect(stripe.refund).not.toHaveBeenCalled();
  });

  it("still cancels the booking when the Stripe link cannot be expired", async () => {
    stripe.expire.mockRejectedValue(new Error("already complete"));
    const { state, update } = await setup({ status: "pending_payment", paymentStatus: "pending" });
    await update({ data: { status: "cancelled" } });

    expect(state.doc.status).toBe("cancelled");
  });

  it("refunds a payment received after the cancellation, without alerting the owner", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { req, sendEmail, state } = await setup({
      status: "cancelled",
      paymentStatus: "pending",
      provider: "request",
    });
    stripe.event.mockReturnValue({
      id: "evt_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_1",
          metadata: { bookingReservationId: "7" },
          payment_status: "paid",
          amount_total: 7000,
          currency: "eur",
          payment_intent: "pi_1",
        },
      },
    });

    try {
      const response = await stripeWebhookEndpoint.handler(req);
      expect(response.status).toBe(200);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }

    expect(stripe.refund).toHaveBeenCalledExactlyOnceWith(
      { payment_intent: "pi_1" },
      expect.anything(),
    );
    expect(state.doc).toMatchObject({
      status: "cancelled",
      paymentStatus: "refunded",
      refundStatus: "succeeded",
    });
    expect(sendEmail).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        to: "client@example.com",
        text: expect.stringContaining("votre paiement remboursé"),
      }),
    );
  });

  it("records a failed refund, then retries it with a new key on the next save", async () => {
    stripe.refund.mockRejectedValueOnce(new Error("Solde insuffisant"));
    const { state, update } = await setup({
      status: "confirmed",
      paymentStatus: "paid",
      stripePaymentIntentId: "pi_1",
    });

    const cancelled = await update({ data: { status: "cancelled" } });
    expect(state.doc).toMatchObject({
      paymentStatus: "paid",
      refundStatus: "failed",
      refundError: "Solde insuffisant",
    });
    expect(cancelled.refundStatus).toBe("failed");
    expect(stripe.refund).toHaveBeenCalledTimes(1);

    await update({ data: { message: "Relance", refundStatus: "failed" } });
    expect(state.doc).toMatchObject({
      paymentStatus: "refunded",
      refundStatus: "succeeded",
      refundError: null,
    });
    expect(stripe.refund).toHaveBeenCalledTimes(2);
    const keys = stripe.refund.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(new Set(keys).size).toBe(2);

    await update({ data: { message: "Encore" } });
    expect(stripe.refund).toHaveBeenCalledTimes(2);
  });

  it("accepts a payment already refunded from the Stripe dashboard", async () => {
    stripe.refund.mockRejectedValue(
      Object.assign(new Error("already refunded"), { code: "charge_already_refunded" }),
    );
    const { state, update } = await setup({
      status: "confirmed",
      paymentStatus: "paid",
      stripePaymentIntentId: "pi_1",
    });
    await update({ data: { status: "cancelled" } });

    expect(state.doc).toMatchObject({ paymentStatus: "refunded", refundStatus: "succeeded" });
  });
});

describe("Request checkout opening hours", () => {
  const date = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const availability: PayloadBookingAvailability[] = [
    {
      id: 1,
      service: 1,
      weekday: String(new Date(`${date}T00:00:00.000Z`).getUTCDay()),
      startTime: "09:00",
      endTime: "17:00",
    },
  ];

  async function requestSlot(slot: string, reservations: Partial<PayloadBookingReservation>[] = []) {
    const create = vi.fn(async ({ data }: { data: Doc }) => ({ id: 1, ...data }));
    const payload = {
      email: { name: "test-mail-adapter" },
      logger: { error: vi.fn() },
      findGlobal: vi.fn().mockResolvedValue(settings),
      find: vi.fn(async ({ collection, where }: { collection: string; where: Doc }) => ({
        docs:
          collection === "booking-services"
            ? [{ id: 1, title: "Consultation", durationMinutes: 60, capacityPerSlot: 1 }]
            : collection === "booking-availability"
              ? availability
              : "requestToken" in where
                ? []
                : reservations,
        hasNextPage: false,
      })),
      create,
      update: vi.fn(),
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
    try {
      const response = await createRequestCheckoutEndpoint.handler({
        payload,
        json: async () => ({
          requestToken: "test-request-token-0001",
          service: "p1",
          site: "example.com",
          date,
          slot,
          name: "Client",
          email: "client@example.com",
          phone: "06 12 34 56 78",
          message: "",
          appointmentMode: "salon",
          appointmentAddress: "",
          extra: {},
          consent: true,
          submittedAt: new Date().toISOString(),
        }),
      } as unknown as PayloadRequest);
      return { create, status: response.status };
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it("accepts a slot inside opening hours even when it is off the computed grid", async () => {
    expect((await requestSlot("10:30")).status).toBe(201);
  });

  it.each(["03:17", "08:30", "16:30"])("rejects %s, outside opening hours", async (slot) => {
    const { create, status } = await requestSlot(slot);
    expect(status).toBe(409);
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects a slot overlapping another booking but ignores cancelled ones", async () => {
    const booked = { startTime: "10:00", seatNumber: 1, status: "pending" as const };
    expect((await requestSlot("10:30", [booked])).status).toBe(409);
    expect((await requestSlot("11:00", [booked])).status).toBe(201);
    expect((await requestSlot("10:30", [{ ...booked, status: "cancelled" }])).status).toBe(201);
  });

  it("rejects closed dates, unconfigured days and past times", () => {
    const args = { date, startTime: "10:00", durationMinutes: 60, availability, timeZone: "Europe/Paris" };
    expect(isWithinAvailability(args)).toBe(true);
    expect(isWithinAvailability({ ...args, availability: [] })).toBe(false);
    expect(
      isWithinAvailability({
        ...args,
        availability: [{ ...availability[0], closedDates: [{ date }] }],
      }),
    ).toBe(false);
    expect(isWithinAvailability({ ...args, now: new Date(`${date}T12:00:00.000Z`) })).toBe(false);
    expect(appointmentsOverlap("10:00", "11:00", 60)).toBe(false);
    expect(appointmentsOverlap("10:00", "10:59", 60)).toBe(true);
  });
});
