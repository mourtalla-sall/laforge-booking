"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Matcher } from "react-day-picker";
import type { BookingConfig, BookingEvent } from "../types";
import { toBookingSchedule } from "@/plugins/booking/schedule";
import type {
  PayloadBookingAvailability,
  PayloadBookingException,
  PayloadBookingService,
  PayloadBookingSettings,
} from "@/plugins/booking/types";
import { addDays, formatLong, isOpenDay, startOfDay, toISODate } from "../lib/dates";
import {
  isAppointmentMode,
  type AppointmentMode,
  type FormValues,
} from "../lib/validation";
import DateStep from "../../shared/DateStep";
import DetailsStep from "../../shared/DetailsStep";
import ServiceStep from "../../shared/ServiceStep";
import Stepper from "../../shared/Stepper";

type Props = {
  config: BookingConfig;
  onEvent?: (event: BookingEvent) => void;
  onSettings: (settings: PayloadBookingSettings) => void;
};

type FlowStep = "service" | "date" | "details" | "success";
type Slot = { startTime: string; remainingSeats: number };
type CatalogState = {
  key: string;
  loading: boolean;
  services: PayloadBookingService[];
  settings?: PayloadBookingSettings;
  error: string;
  disabled: boolean;
};
type AvailabilityState = {
  serviceId: string;
  availability: PayloadBookingAvailability[];
  error: string;
};
type SlotState = {
  key: string;
  loading: boolean;
  slots: Slot[];
  token: string;
  error: string;
};

const EMPTY_AVAILABILITY: PayloadBookingAvailability[] = [];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function parseSettings(value: unknown): PayloadBookingSettings | undefined {
  if (!isRecord(value)) return undefined;
  const rawTheme = isRecord(value.theme) ? value.theme : undefined;
  return {
    enabled: value.enabled !== false,
    title: optionalString(value.title),
    privacyUrl: optionalString(value.privacyUrl),
    autoConfirm: value.autoConfirm === true,
    successMessage: optionalString(value.successMessage),
    pendingMessage: optionalString(value.pendingMessage),
    notificationEmail: optionalString(value.notificationEmail),
    minDelayDays: typeof value.minDelayDays === "number" ? value.minDelayDays : 0,
    maxAdvanceDays: typeof value.maxAdvanceDays === "number" ? value.maxAdvanceDays : 90,
    timeZone: optionalString(value.timeZone) ?? "Europe/Paris",
    theme: rawTheme
      ? {
          primary: optionalString(rawTheme.primary),
          onPrimary: optionalString(rawTheme.onPrimary),
          background: optionalString(rawTheme.background),
          text: optionalString(rawTheme.text),
          radius: optionalString(rawTheme.radius),
          font: optionalString(rawTheme.font),
        }
      : undefined,
  };
}

function parseExceptions(value: unknown): PayloadBookingException[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): PayloadBookingException[] =>
    isRecord(item) &&
    typeof item.date === "string" &&
    (item.type === "closed" || item.type === "open")
      ? [{
          date: item.date,
          type: item.type,
          startTime: optionalString(item.startTime),
          endTime: optionalString(item.endTime),
        }]
      : [],
  );
}

function parseServices(value: unknown): PayloadBookingService[] {
  if (!isRecord(value) || !Array.isArray(value.docs)) return [];
  return value.docs.flatMap((item) => {
    if (
      !isRecord(item) ||
      typeof item.id !== "number" ||
      typeof item.title !== "string" ||
      typeof item.durationMinutes !== "number" ||
      typeof item.capacityPerSlot !== "number"
    ) {
      return [];
    }
    return [{
      id: item.id,
      title: item.title,
      description: optionalString(item.description),
      durationMinutes: item.durationMinutes,
      price: optionalString(item.price),
      priceAmount: typeof item.priceAmount === "number" ? item.priceAmount : null,
      paymentRequired: item.paymentRequired === true,
      paymentMode: item.paymentMode === "half" ? "half" : "full",
      capacityPerSlot: item.capacityPerSlot,
      active: item.active === true,
      exceptions: parseExceptions(item.exceptions),
    }];
  });
}

function parseAvailability(value: unknown): PayloadBookingAvailability[] {
  if (!isRecord(value) || !Array.isArray(value.docs)) return [];
  return value.docs.flatMap((item) => {
    if (
      !isRecord(item) ||
      typeof item.id !== "number" ||
      typeof item.weekday !== "string" ||
      typeof item.startTime !== "string" ||
      typeof item.endTime !== "string"
    ) {
      return [];
    }
    const closedDates = Array.isArray(item.closedDates)
      ? item.closedDates.flatMap((closed) =>
          isRecord(closed) && typeof closed.date === "string"
            ? [{ date: closed.date }]
            : [],
        )
      : [];
    return [{
      id: item.id,
      service: typeof item.service === "number" ? item.service : 0,
      weekday: item.weekday,
      startTime: item.startTime,
      endTime: item.endTime,
      closedDates,
    }];
  });
}

function parseSlots(value: unknown): { slots: Slot[]; token: string } | undefined {
  if (!isRecord(value) || !Array.isArray(value.slots) || typeof value.reservationToken !== "string") {
    return undefined;
  }
  const slots = value.slots.flatMap((item) =>
    isRecord(item) &&
    typeof item.startTime === "string" &&
    typeof item.remainingSeats === "number"
      ? [{ startTime: item.startTime, remainingSeats: item.remainingSeats }]
      : [],
  );
  return { slots, token: value.reservationToken };
}

async function responseJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function messageFrom(value: unknown, fallback: string): string {
  return isRecord(value) && typeof value.error === "string" ? value.error : fallback;
}

function apiRoot(apiBase: string): string {
  const normalized = apiBase.replace(/\/+$/, "");
  return normalized.endsWith("/booking")
    ? normalized.slice(0, -"/booking".length)
    : normalized;
}

export default function PayloadProvider({ config, onEvent, onSettings }: Props) {
  const apiBase = (config.payload?.apiBase ?? "/api/booking").replace(/\/+$/, "");
  const root = apiRoot(apiBase);
  const settingsUrl = `${root}/globals/booking-settings`;
  const servicesUrl = `${root}/booking-services?${new URLSearchParams({
    "where[active][equals]": "true",
    limit: "100",
    depth: "0",
  })}`;

  const resolvedCatalogKey = `${settingsUrl}|${servicesUrl}`;
  const [catalog, setCatalog] = useState<CatalogState>({
    key: "",
    loading: true,
    services: [],
    error: "",
    disabled: false,
  });
  const catalogIsCurrent = catalog.key === resolvedCatalogKey;
  const services = catalogIsCurrent ? catalog.services : [];
  const settings = catalogIsCurrent ? catalog.settings : undefined;
  const loading = !catalogIsCurrent || catalog.loading;
  const catalogError = catalogIsCurrent ? catalog.error : "";
  const [serviceId, setServiceId] = useState("");
  const [availabilityState, setAvailabilityState] = useState<AvailabilityState>({
    serviceId: "",
    availability: [],
    error: "",
  });
  const availabilityIsCurrent = availabilityState.serviceId === serviceId;
  const availability = availabilityIsCurrent
    ? availabilityState.availability
    : EMPTY_AVAILABILITY;
  const availabilityError = availabilityIsCurrent ? availabilityState.error : "";
  const [error, setError] = useState("");
  const [step, setStep] = useState<FlowStep>("service");
  const [date, setDate] = useState<Date>();
  const [slot, setSlot] = useState("");
  const dateValue = date ? toISODate(date) : "";
  const slotRequestKey = `${serviceId}|${dateValue}`;
  const [slotState, setSlotState] = useState<SlotState>({
    key: "",
    loading: false,
    slots: [],
    token: "",
    error: "",
  });
  const slotStateIsCurrent = slotState.key === slotRequestKey;
  const slots = slotStateIsCurrent ? slotState.slots : [];
  const slotsLoading =
    Boolean(serviceId && dateValue) && (!slotStateIsCurrent || slotState.loading);
  const slotsError = slotStateIsCurrent ? slotState.error : "";
  const reservationToken = slotStateIsCurrent ? slotState.token : "";
  const [sending, setSending] = useState(false);
  const [success, setSuccess] = useState<{
    name: string;
    email: string;
    message: string;
    appointmentMode: AppointmentMode;
    appointmentAddress: string;
  }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);
  const eventRef = useRef(onEvent);
  const requestToken = useRef<{ key: string; value: string } | null>(null);

  useEffect(() => {
    eventRef.current = onEvent;
  }, [onEvent]);

  const emit = useCallback((type: BookingEvent["type"]) => {
    eventRef.current?.({ type, provider: "payload" });
  }, []);

  useEffect(() => {
    emit("open");
  }, [emit]);

  useEffect(() => {
    let active = true;

    void fetch(settingsUrl, { cache: "no-store" })
      .then(async (settingsResponse) => {
        const rawSettings = await responseJson(settingsResponse);
        if (!settingsResponse.ok) {
          throw new Error(messageFrom(rawSettings, "Le module de réservation n’est pas configuré dans Payload."));
        }
        const nextSettings = parseSettings(rawSettings);
        if (!nextSettings) throw new Error("Les paramètres de réservation sont invalides.");
        if (!active) return;
        onSettings(nextSettings);
        if (!nextSettings.enabled) {
          setCatalog({
            key: resolvedCatalogKey,
            loading: false,
            services: [],
            settings: nextSettings,
            error: "",
            disabled: true,
          });
          setServiceId("");
          return;
        }

        const servicesResponse = await fetch(servicesUrl, { cache: "no-store" });
        const rawServices = await responseJson(servicesResponse);
        if (!servicesResponse.ok) {
          throw new Error(messageFrom(rawServices, "Impossible de charger les prestations."));
        }
        const nextServices = parseServices(rawServices).filter((service) => service.active);
        if (!active) return;
        setCatalog({
          key: resolvedCatalogKey,
          loading: false,
          services: nextServices,
          settings: nextSettings,
          error: "",
          disabled: false,
        });
        setServiceId(nextServices.length === 1 ? String(nextServices[0].id) : "");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setCatalog({
          key: resolvedCatalogKey,
          loading: false,
          services: [],
          error: cause instanceof Error ? cause.message : "Impossible de charger la réservation.",
          disabled: false,
        });
        emit("error");
      });

    return () => {
      active = false;
    };
  }, [emit, onSettings, resolvedCatalogKey, servicesUrl, settingsUrl]);

  const service = services.find((item) => String(item.id) === serviceId);

  useEffect(() => {
    if (!serviceId) return;
    const controller = new AbortController();
    const url = `${root}/booking-availability?${new URLSearchParams({
      "where[service][equals]": serviceId,
      limit: "500",
      depth: "0",
    })}`;
    void fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data = await responseJson(response);
        if (!response.ok) throw new Error("Impossible de charger les horaires.");
        if (!controller.signal.aborted) {
          setAvailabilityState({
            serviceId,
            availability: parseAvailability(data),
            error: "",
          });
        }
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        if (!controller.signal.aborted) {
          setAvailabilityState({
            serviceId,
            availability: [],
            error: cause instanceof Error ? cause.message : "Impossible de charger les horaires.",
          });
        }
      });
    return () => controller.abort();
  }, [root, serviceId]);

  useEffect(() => {
    if (!serviceId || !dateValue) return;
    const controller = new AbortController();
    const url = `${apiBase}/slots?${new URLSearchParams({ service: serviceId, date: dateValue })}`;
    void fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data = await responseJson(response);
        if (!response.ok) throw new Error(messageFrom(data, "Impossible de charger les créneaux."));
        const result = parseSlots(data);
        if (!result) throw new Error("La réponse des créneaux est invalide.");
        if (!controller.signal.aborted) {
          setSlotState({
            key: slotRequestKey,
            loading: false,
            slots: result.slots,
            token: result.token,
            error: "",
          });
        }
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        if (!controller.signal.aborted) {
          setSlotState({
            key: slotRequestKey,
            loading: false,
            slots: [],
            token: "",
            error: cause instanceof Error ? cause.message : "Impossible de charger les créneaux.",
          });
          emit("error");
        }
      })
    return () => controller.abort();
  }, [apiBase, dateValue, emit, serviceId, slotRequestKey]);

  const today = startOfDay(new Date());
  const minDate = addDays(today, settings?.minDelayDays ?? 0);
  const maxDate = addDays(today, settings?.maxAdvanceDays ?? 90);
  const disabled: Matcher[] = useMemo(() => {
    const schedule = toBookingSchedule(availability, service?.exceptions);
    return [{ before: minDate }, { after: maxDate }, (day) => !isOpenDay(day, schedule)];
  }, [availability, maxDate, minDate, service]);

  useEffect(() => {
    if (previousStep.current !== step) {
      heading.current?.focus();
      previousStep.current = step;
    }
  }, [step]);

  const steps = ["Prestation", "Date et heure", "Vos informations", "Confirmation"];
  const activeStep = step === "success" ? 3 : step === "details" ? 2 : step === "date" ? 1 : 0;
  const canContinue = step === "service" ? Boolean(service) : step === "date" ? Boolean(date && slot && !slotsLoading) : false;
  const fallbackPhone = config.fallback?.phone;
  const fallbackEmail = config.fallback?.email;

  function goBack() {
    setStep(step === "details" ? "date" : "service");
  }

  async function refreshSlots() {
    if (!serviceId || !dateValue) return;
    setSlotState({
      key: slotRequestKey,
      loading: true,
      slots: [],
      token: "",
      error: "",
    });
    try {
      const response = await fetch(
        `${apiBase}/slots?${new URLSearchParams({ service: serviceId, date: dateValue })}`,
        { cache: "no-store" },
      );
      const data = await responseJson(response);
      const result = parseSlots(data);
      if (!response.ok || !result) {
        throw new Error(messageFrom(data, "Impossible de recharger les créneaux."));
      }
      setSlotState({
        key: slotRequestKey,
        loading: false,
        slots: result.slots,
        token: result.token,
        error: "",
      });
    } catch (cause) {
      setSlotState({
        key: slotRequestKey,
        loading: false,
        slots: [],
        token: "",
        error: cause instanceof Error ? cause.message : "Impossible de recharger les créneaux.",
      });
    }
  }

  async function submit(values: FormValues, meta: { spam: boolean }) {
    if (!service || !date || !slot || !reservationToken) return;
    if (!isAppointmentMode(values.appointmentMode)) {
      setError("Veuillez choisir un mode de rendez-vous.");
      emit("error");
      return;
    }
    const appointmentMode = values.appointmentMode;
    const appointmentAddress =
      appointmentMode === "domicile" ? values.appointmentAddress.trim() : "";
    setSending(true);
    setError("");
    emit("submit");
    const requestKey = JSON.stringify([
      service.id,
      dateValue,
      slot,
      values.name.trim(),
      values.email.trim(),
      values.phone.trim(),
      appointmentMode,
      appointmentAddress,
    ]);
    if (requestToken.current?.key !== requestKey) {
      requestToken.current = { key: requestKey, value: crypto.randomUUID() };
    }
    try {
      const response = await fetch(apiBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestToken: requestToken.current.value,
          service: service.id,
          date: dateValue,
          startTime: slot,
          name: values.name.trim(),
          email: values.email.trim(),
          phone: values.phone.trim(),
          message: values.message.trim(),
          appointmentMode,
          appointmentAddress,
          consent: values.consent,
          honeypot: meta.spam ? "filled" : "",
          reservationToken,
          returnUrl: config.returnUrl,
        }),
      });
      const reply = await responseJson(response);
      if (isRecord(reply) && reply.code === "BOOKING_TOKEN_INVALID") {
        setStep("date");
        setSlot("");
        const tokenMessage = messageFrom(reply, "Le formulaire a expiré. Choisis à nouveau un créneau.");
        await refreshSlots();
        setSlotState((current) =>
          current.key === slotRequestKey ? { ...current, error: tokenMessage } : current,
        );
        emit("error");
        return;
      }
      if (response.status === 409) {
        setStep("date");
        setSlot("");
        const conflictMessage = messageFrom(reply, "Ce créneau vient d’être pris. Choisis-en un autre.");
        await refreshSlots();
        setSlotState((current) =>
          current.key === slotRequestKey ? { ...current, error: conflictMessage } : current,
        );
        emit("error");
        return;
      }
      if (!response.ok || !isRecord(reply) || typeof reply.message !== "string") {
        if (
          response.ok &&
          isRecord(reply) &&
          typeof reply.checkoutUrl === "string"
        ) {
          const checkoutUrl = new URL(reply.checkoutUrl);
          if (checkoutUrl.protocol !== "https:" || checkoutUrl.hostname !== "checkout.stripe.com") {
            throw new Error("Le lien de paiement reçu n’est pas valide.");
          }
          if (config.onCheckout) config.onCheckout(checkoutUrl.toString());
          else window.location.assign(checkoutUrl.toString());
          return;
        }
        throw new Error(messageFrom(reply, "La réservation n’a pas pu être enregistrée."));
      }
      setSuccess({
        name: values.name,
        email: values.email,
        message: reply.message,
        appointmentMode,
        appointmentAddress,
      });
      setStep("success");
      emit("success");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "La réservation n’a pas pu être enregistrée.");
      emit("error");
    } finally {
      setSending(false);
    }
  }

  if (loading) {
    return <p role="status" className="booking__hint">Chargement des prestations…</p>;
  }
  if (catalog.disabled) {
    return <p role="status" className="booking__hint">Le module de réservation est désactivé.</p>;
  }
  if (catalogError && !services.length) {
    return (
      <div role="alert" className="booking__banner booking__banner--error">
        <p>{catalogError}</p>
        {(fallbackPhone || fallbackEmail) && (
          <p>
            Contact :{" "}
            {fallbackPhone && <a href={`tel:${fallbackPhone}`}>{fallbackPhone}</a>}
            {fallbackPhone && fallbackEmail && " · "}
            {fallbackEmail && <a href={`mailto:${fallbackEmail}`}>{fallbackEmail}</a>}
          </p>
        )}
      </div>
    );
  }
  if (!services.length) {
    return <p role="status" className="booking__hint">Aucune prestation n’est actuellement proposée.</p>;
  }

  return (
    <>
      <Stepper steps={steps} current={activeStep} />
      <h3 ref={heading} tabIndex={-1} className="booking__heading">
        {step === "service" && "Choisissez une prestation"}
        {step === "date" && "Choisissez une date et un créneau"}
        {step === "details" && "Vos coordonnées"}
        {step === "success" && "Réservation enregistrée"}
      </h3>

      {(step === "date" || step === "details") && service && (
        <p className="booking__recap-line">
          {service.title}
          {date && slot && ` · ${formatLong(date)} · ${slot}`}
        </p>
      )}

      {step === "service" && (
        <ServiceStep
          services={services.map((item) => ({
            id: String(item.id),
            label: item.title,
            description: item.description ?? undefined,
            duration: item.durationMinutes,
            price: item.price ?? undefined,
          }))}
          value={serviceId}
          onChange={(value) => {
            setServiceId(value);
            setDate(undefined);
            setSlot("");
          }}
        />
      )}

      {step === "date" && (
        <>
          <DateStep
            date={date}
            slot={slot}
            slots={slots.map((item) => item.startTime)}
            disabled={disabled}
            startMonth={minDate}
            endMonth={maxDate}
            onDate={(nextDate) => {
              setDate(nextDate);
              setSlot("");
            }}
            onSlot={(value) => {
              setSlot(value);
            }}
          />
          {availabilityError && <p role="alert" className="booking__error">{availabilityError}</p>}
          {slotsLoading && <p role="status" className="booking__hint">Chargement des créneaux…</p>}
          {!slotsLoading && date && slots.length === 0 && !slotsError && (
            <p className="booking__hint">Aucun créneau disponible à cette date.</p>
          )}
          {slotsError && <p role="alert" className="booking__error">{slotsError}</p>}
        </>
      )}

      {step === "details" && (
        <>
          {error && (
            <div role="alert" className="booking__banner booking__banner--error">
              <p>{error}</p>
              {(fallbackPhone || fallbackEmail) && (
                <p>
                  Contact :{" "}
                  {fallbackPhone && <a href={`tel:${fallbackPhone}`}>{fallbackPhone}</a>}
                  {fallbackPhone && fallbackEmail && " · "}
                  {fallbackEmail && <a href={`mailto:${fallbackEmail}`}>{fallbackEmail}</a>}
                </p>
              )}
            </div>
          )}
          <DetailsStep
            extraFields={[]}
            privacyUrl={settings?.privacyUrl || config.privacyUrl}
            sending={sending}
            submitLabel={
              error
                ? "Réessayer"
                : service?.paymentRequired
                  ? "Continuer vers le paiement"
                  : "Confirmer la réservation"
            }
            onBack={goBack}
            onSubmit={submit}
          />
        </>
      )}

      {step === "success" && success && date && service && (
        <div role="status" className="booking__success">
          <p>{success.message}</p>
          <dl className="booking__recap">
            <dt>Prestation</dt>
            <dd>{service.title}</dd>
            <dt>Date</dt>
            <dd>{formatLong(date)}</dd>
            <dt>Heure</dt>
            <dd>{slot}</dd>
            <dt>Nom</dt>
            <dd>{success.name}</dd>
            <dt>E-mail</dt>
            <dd>{success.email}</dd>
            <dt>Mode de rendez-vous</dt>
            <dd>
              {success.appointmentMode === "salon"
                ? "Au salon"
                : success.appointmentMode === "domicile"
                  ? "À domicile"
                  : "En visio"}
            </dd>
            {success.appointmentMode === "domicile" && (
              <>
                <dt>Adresse</dt>
                <dd>{success.appointmentAddress}</dd>
              </>
            )}
          </dl>
        </div>
      )}

      {(step === "service" || step === "date") && (
        <div className="booking__actions">
          {step === "date" && (
            <button type="button" className="booking__btn booking__btn--ghost" onClick={goBack}>
              ← Retour
            </button>
          )}
          <button
            type="button"
            className="booking__btn"
            disabled={!canContinue}
            onClick={() => setStep(step === "service" ? "date" : "details")}
          >
            Continuer →
          </button>
        </div>
      )}
    </>
  );
}
