import { describe, expect, it, vi } from "vitest";
import type { Config, PayloadRequest } from "payload";
import {
  bookingPlugin,
  createBookingEndpoint,
  getSlotsEndpoint,
  withValidationDeadline,
} from "../../src/plugins/booking/bookingPlugin";
import {
  calculateAvailableSlots,
  createReservationToken,
  isValidReservationToken,
} from "../../src/plugins/booking/slot-utils";
import { isBookingFormEnabled } from "../../src/plugins/booking/formSettings";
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
    ]);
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
    const enabledField = fields?.find((field) => field?.name === "enabled");
    const access = isRecord(emailField) && isRecord(emailField.access) ? emailField.access.read : undefined;

    expect(isRecord(enabledField) && enabledField.defaultValue).toBe(true);
    expect(isReadAccess(access)).toBe(true);
    if (!isReadAccess(access)) throw new Error("The notification email field must have read access configured.");
    expect(access({ req: { user: null } as PayloadRequest })).toBe(false);
    expect(access({ req: { user: { id: 1 } } as PayloadRequest })).toBe(true);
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
      2,
      expect.objectContaining({
        to: "owner@example.com",
        subject: expect.stringContaining("sous 24 h"),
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
        consent: true,
        honeypot: "",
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
        consent: true,
        honeypot: "",
        reservationToken: createReservationToken(1, date, Date.now() - 5_000, secret),
      }),
      payload,
    } as unknown as PayloadRequest;

    const response = await createBookingEndpoint.handler(req);
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      error: "Ce créneau vient d’être pris. Choisis-en un autre.",
      slots: [{ startTime: "09:30", remainingSeats: 1 }],
    });
  });
});
