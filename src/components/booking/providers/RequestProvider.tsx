"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Matcher } from "react-day-picker";
import type { BookingConfig, BookingEvent, BookingPayload, RequestConfig } from "../types";
import { isAppointmentMode } from "../lib/validation";
import type { FormValues } from "../lib/validation";
import { addDays, formatLong, isOpenDay, startOfDay, toISODate } from "../lib/dates";
import Stepper from "../../shared/Stepper";
import ServiceStep from "../../shared/ServiceStep";
import DateStep from "../../shared/DateStep";
import DetailsStep from "../../shared/DetailsStep";


type Props = { config: BookingConfig & { request: RequestConfig } };
type FlowStep = "service" | "date" | "details";
type StepKey = FlowStep | "success";

const LABELS: Record<FlowStep, string> = {
  service: "Service",
  date: "Date et heure",
  details: "Vos informations",
};
const TITLES: Record<StepKey, string> = {
  service: "Choisissez le type de rendez-vous",
  date: "Choisissez une date et un créneau",
  details: "Vos coordonnées",
  success: "Demande envoyée",
};

function getCheckoutUrl(value: unknown): string | undefined {
  if (
    typeof value !== "object" ||
    value === null ||
    !("checkoutUrl" in value) ||
    typeof value.checkoutUrl !== "string"
  ) {
    return undefined;
  }

  const url = new URL(value.checkoutUrl);
  return url.protocol === "https:" && url.hostname === "checkout.stripe.com"
    ? url.toString()
    : undefined;
}

async function responseJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function responseMessage(value: unknown): string | undefined {
  return typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
    ? value.error
    : undefined;
}

function responseSlots(value: unknown): string[] | undefined {
  if (
    typeof value !== "object" ||
    value === null ||
    !("slots" in value) ||
    !Array.isArray(value.slots)
  ) {
    return undefined;
  }
  return value.slots.flatMap((item: unknown) =>
    typeof item === "object" &&
    item !== null &&
    "startTime" in item &&
    typeof item.startTime === "string"
      ? [item.startTime]
      : [],
  );
}

export default function RequestProvider({ config }: Props) {
  const req = config.request;
  const services = config.services ?? [];
  const order: FlowStep[] = services.length
    ? ["service", "date", "details"]
    : ["date", "details"];

  const [step, setStep] = useState<StepKey>(order[0]);
  const [serviceId, setServiceId] = useState(services.length === 1 ? services[0].id : "");
  const [date, setDate] = useState<Date | undefined>();
  const [slot, setSlot] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "error">("idle");
  const [slotError, setSlotError] = useState("");
  const [sent, setSent] = useState<{
    name: string;
    email: string;
    appointmentMode: BookingPayload["appointmentMode"];
    appointmentAddress: string;
  } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const prevStep = useRef(step);
  const requestToken = useRef<{ key: string; value: string } | null>(null);

  const emit = (type: BookingEvent["type"]) =>
    config.onEvent?.({ type, provider: "request" });

  useEffect(() => {
    config.onEvent?.({ type: "open", provider: "request" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Le focus suit le titre à chaque changement d'étape (clavier et lecteurs d'écran)
  useEffect(() => {
    if (prevStep.current !== step) {
      heading.current?.focus();
      prevStep.current = step;
    }
  }, [step]);

  const service = services.find((s) => s.id === serviceId);
  const schedule = service?.schedule;

  const { min, max, disabled } = useMemo(() => {
    const today = startOfDay(new Date());
    const min = addDays(today, req.minDelayDays ?? 0);
    const max = req.maxDelayDays != null ? addDays(today, req.maxDelayDays) : undefined;
    const disabled: Matcher[] = [{ before: min }];
    if (max) disabled.push({ after: max });
    if (req.closedDays?.length) disabled.push({ dayOfWeek: req.closedDays });
    if (schedule) disabled.push((day) => !isOpenDay(day, schedule));
    return { min, max, disabled };
  }, [req.minDelayDays, req.maxDelayDays, req.closedDays, schedule]);

  // Créneaux libres du jour choisi, lus sur le serveur si slotsEndpoint est configuré
  const slotsEndpoint = req.slotsEndpoint;
  const dateValue = date ? toISODate(date) : "";
  const [slotsVersion, setSlotsVersion] = useState(0);
  const slotsKey = `${serviceId}|${dateValue}|${slotsVersion}`;
  const [loadedSlots, setLoadedSlots] = useState<{ key: string; slots: string[]; error: string }>({
    key: "",
    slots: [],
    error: "",
  });
  useEffect(() => {
    if (!slotsEndpoint || !serviceId || !dateValue) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ publicService: serviceId, date: dateValue });
    void fetch(`${slotsEndpoint}?${query}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result = await responseJson(response);
        const slots = responseSlots(result);
        if (!response.ok || !slots) {
          throw new Error(responseMessage(result) ?? "Impossible de charger les créneaux.");
        }
        if (!controller.signal.aborted) setLoadedSlots({ key: slotsKey, slots, error: "" });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setLoadedSlots({
          key: slotsKey,
          slots: [],
          error: cause instanceof Error ? cause.message : "Impossible de charger les créneaux.",
        });
      });
    return () => controller.abort();
  }, [slotsEndpoint, serviceId, dateValue, slotsKey]);

  const slotsReady = !slotsEndpoint || loadedSlots.key === slotsKey;
  const slots = !slotsEndpoint ? req.slots : slotsReady ? loadedSlots.slots : [];
  const slotsMessage = !slotsReady
    ? "Chargement des créneaux…"
    : slotsEndpoint && loadedSlots.error
      ? loadedSlots.error
      : slots.length === 0
        ? "Aucun créneau libre ce jour-là. Choisissez une autre date."
        : "";

  const idx = step === "success" ? order.length : order.indexOf(step);
  const canNext = step === "service" ? !!serviceId : step === "date" ? !!date && slots.includes(slot) : true;

  const go = (dir: 1 | -1) => setStep(order[idx + dir]);

  // Chaque prestation a ses propres horaires : la date choisie ne vaut plus pour une autre.
  function selectService(id: string) {
    setServiceId(id);
    setDate(undefined);
    setSlot("");
  }

  async function send(values: FormValues, meta: { spam: boolean }) {
    if (!isAppointmentMode(values.appointmentMode)) {
      setStatus("error");
      emit("error");
      return;
    }
    const appointmentMode = values.appointmentMode;
    const appointmentAddress =
      appointmentMode === "domicile" ? values.appointmentAddress.trim() : "";

    // Champ piège rempli : faux succès, rien n'est transmis
    if (meta.spam) {
      setSent({
        name: values.name,
        email: values.email,
        appointmentMode,
        appointmentAddress,
      });
      setStep("success");
      return;
    }
    if (!date) return;

    // Revérification défensive (jour fermé, hors délai)
    const invalid =
      date < min || (max && date > max) || req.closedDays?.includes(date.getDay());
    if (invalid) {
      setDate(undefined);
      setSlot("");
      setStep("date");
      return;
    }

    const extra: Record<string, string | number> = {};
    for (const f of req.extraFields ?? []) {
      const raw = values.extra[f.name] ?? "";
      if (raw !== "") extra[f.name] = f.type === "number" ? Number(raw) : raw;
    }

    const requestKey = JSON.stringify([
      serviceId,
      toISODate(date),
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

    const payload: BookingPayload = {
      requestToken: requestToken.current.value,
      site: window.location.hostname,
      service: serviceId,
      date: toISODate(date),
      slot,
      name: values.name.trim(),
      email: values.email.trim(),
      phone: values.phone.trim(),
      message: values.message.trim(),
      appointmentMode,
      appointmentAddress,
      extra,
      consent: values.consent,
      submittedAt: new Date().toISOString(),
    };

    setStatus("sending");
    setSlotError("");
    emit("submit");
    try {
      const res = await fetch(req.paymentEndpoint ?? req.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          req.paymentEndpoint ? { ...payload, returnUrl: config.returnUrl } : payload,
        ),
      });
      const result = await responseJson(res);
      if (!res.ok) {
        if (res.status === 410) requestToken.current = null;
        // Créneau refusé : réessayer à l’identique échouerait, on explique donc pourquoi.
        if (res.status === 409) {
          setSlotError(responseMessage(result) ?? "");
          setSlotsVersion((version) => version + 1);
        }
        throw new Error(responseMessage(result) ?? `HTTP ${res.status}`);
      }
      if (req.paymentEndpoint) {
        const checkoutUrl = getCheckoutUrl(result);
        if (checkoutUrl) {
          if (config.onCheckout) config.onCheckout(checkoutUrl);
          else window.location.assign(checkoutUrl);
          return;
        }
      }
      setStatus("idle");
      setSent({
        name: payload.name,
        email: payload.email,
        appointmentMode: payload.appointmentMode,
        appointmentAddress: payload.appointmentAddress,
      });
      setStep("success");
      emit("success");
    } catch {
      setStatus("error");
      emit("error");
    }
  }

  const fb = config.fallback;

  return (
    <>
      <Stepper steps={[...order.map((k) => LABELS[k]), "Confirmation"]} current={idx} />

      <h3 ref={heading} tabIndex={-1} className="booking__heading">
        {TITLES[step]}
      </h3>

      {(step === "date" || step === "details") && service && (
        <p className="booking__recap-line">
          {service.label}
          {date && slot && ` · ${formatLong(date)} · ${slot}`}
        </p>
      )}

      {step === "service" && (
        <ServiceStep services={services} value={serviceId} onChange={selectService} />
      )}

      {step === "date" && (
        <DateStep
          date={date}
          slot={slot}
          slots={slots}
          slotsMessage={slotsMessage}
          disabled={disabled}
          startMonth={min}
          endMonth={max}
          onDate={(d) => {
            setDate(d);
            setSlot("");
          }}
          onSlot={setSlot}
        />
      )}

      {step === "details" && (
        <>
          <p className="booking__banner booking__banner--info">
            Il s’agit d’une demande : rien n’est réservé tant que l’établissement n’a pas confirmé.
          </p>

          {status === "error" && (
            <div role="alert" className="booking__banner booking__banner--error">
              <p>
                <strong>Votre demande n’a pas pu être envoyée.</strong>
              </p>
              {slotError && <p>{slotError}</p>}
              {(fb?.phone || fb?.email) && (
                <p>
                  Vous pouvez aussi nous contacter :{" "}
                  {fb.phone && <a href={`tel:${fb.phone.replace(/\s/g, "")}`}>{fb.phone}</a>}
                  {fb.phone && fb.email && " · "}
                  {fb.email && <a href={`mailto:${fb.email}`}>{fb.email}</a>}
                </p>
              )}
            </div>
          )}

          <DetailsStep
            extraFields={req.extraFields ?? []}
            privacyUrl={config.privacyUrl}
            sending={status === "sending"}
            submitLabel={
              status === "error"
                ? "Réessayer"
                : req.paymentEndpoint && service?.paymentRequired
                  ? "Continuer vers le paiement"
                  : "Envoyer ma demande"
            }
            onBack={() => go(-1)}
            onSubmit={send}
          />
        </>
      )}

      {step === "success" && date && (
        <div role="status" className="booking__success">
          <p>
            {req.successMessage ??
              "Votre demande a bien été envoyée. Vous recevrez une réponse de l’établissement par e-mail ou par téléphone."}
          </p>
          <dl className="booking__recap">
            {service && (
              <>
                <dt>Prestation</dt>
                <dd>{service.label}</dd>
              </>
            )}
            <dt>Date souhaitée</dt>
            <dd>{formatLong(date)}</dd>
            <dt>Créneau</dt>
            <dd>{slot}</dd>
            {sent && (
              <>
                <dt>Nom</dt>
                <dd>{sent.name}</dd>
                <dt>E-mail</dt>
                <dd>{sent.email}</dd>
                <dt>Mode de rendez-vous</dt>
                <dd>
                  {sent.appointmentMode === "salon"
                    ? "Au salon"
                    : sent.appointmentMode === "domicile"
                      ? "À domicile"
                      : "En visio"}
                </dd>
                {sent.appointmentMode === "domicile" && (
                  <>
                    <dt>Adresse</dt>
                    <dd>{sent.appointmentAddress}</dd>
                  </>
                )}
              </>
            )}
          </dl>
        </div>
      )}

      {(step === "service" || step === "date") && (
        <div className="booking__actions">
          {idx > 0 && (
            <button type="button" className="booking__btn booking__btn--ghost" onClick={() => go(-1)}>
              ← Retour
            </button>
          )}
          <button type="button" className="booking__btn" disabled={!canNext} onClick={() => go(1)}>
            Continuer →
          </button>
        </div>
      )}
    </>
  );
}