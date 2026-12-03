"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Matcher } from "react-day-picker";
import type { BookingConfig, BookingEvent, BookingPayload, RequestConfig } from "../types";
import type { FormValues } from ".././lib/validation";
import { addDays, formatLong, startOfDay, toISODate } from ".././lib/dates";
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
  const [sent, setSent] = useState<{ name: string; email: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const prevStep = useRef(step);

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

  const { min, max, disabled } = useMemo(() => {
    const today = startOfDay(new Date());
    const min = addDays(today, req.minDelayDays ?? 0);
    const max = req.maxDelayDays != null ? addDays(today, req.maxDelayDays) : undefined;
    const disabled: Matcher[] = [{ before: min }];
    if (max) disabled.push({ after: max });
    if (req.closedDays?.length) disabled.push({ dayOfWeek: req.closedDays });
    return { min, max, disabled };
  }, [req.minDelayDays, req.maxDelayDays, req.closedDays]);

  const service = services.find((s) => s.id === serviceId);
  const idx = step === "success" ? order.length : order.indexOf(step);
  const canNext = step === "service" ? !!serviceId : step === "date" ? !!date && !!slot : true;

  const go = (dir: 1 | -1) => setStep(order[idx + dir]);

  async function send(values: FormValues, meta: { spam: boolean }) {
    // Champ piège rempli : faux succès, rien n'est transmis
    if (meta.spam) {
      setSent({ name: values.name, email: values.email });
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

    const payload: BookingPayload = {
      site: window.location.hostname,
      service: serviceId,
      date: toISODate(date),
      slot,
      name: values.name.trim(),
      email: values.email.trim(),
      phone: values.phone.trim(),
      message: values.message.trim(),
      extra,
      consent: values.consent,
      submittedAt: new Date().toISOString(),
    };

    setStatus("sending");
    emit("submit");
    try {
      const res = await fetch(req.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatus("idle");
      setSent({ name: payload.name, email: payload.email });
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
        <ServiceStep services={services} value={serviceId} onChange={setServiceId} />
      )}

      {step === "date" && (
        <DateStep
          date={date}
          slot={slot}
          slots={req.slots}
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
            submitLabel={status === "error" ? "Réessayer" : "Envoyer ma demande"}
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