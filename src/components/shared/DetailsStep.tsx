"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { ExtraField } from "@/components/booking/types";
import { validate, type Errors, type FormValues } from "@/components/booking/lib/validation";
import AppointmentModeFields from "./AppointmentModeFields";

const MIN_FILL_MS = 3000;

type FieldProps = {
  name: string;
  label: string;
  value: string;
  error?: string;
  required?: boolean;
  type?: string;
  multiline?: boolean;
  autoComplete?: string;
  inputMode?: "text" | "tel" | "email" | "numeric";
  onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
};

function Field({
  name, label, value, error, required, type = "text",
  multiline, autoComplete, inputMode, onChange,
}: FieldProps) {
  const id = `booking-${name.replace(/\./g, "-")}`;
  const errId = error ? `${id}-error` : undefined;
  const common = {
    id, name, value, onChange, required,
    autoComplete,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": errId,
    className: "booking__input",
  } as const;

  return (
    <div className="booking__field">
      <label htmlFor={id} className="booking__label">
        {label}
        {required ? (
          <span aria-hidden="true"> *</span>
        ) : (
          <span className="booking__opt"> (facultatif)</span>
        )}
      </label>
      {multiline ? (
        <textarea rows={4} {...common} />
      ) : (
        <input type={type} inputMode={inputMode} {...common} />
      )}
      {error && (
        <p id={errId} className="booking__error">
          <span aria-hidden="true">⚠ </span>
          {error}
        </p>
      )}
    </div>
  );
}

type Props = {
  extraFields: ExtraField[];
  privacyUrl: string;
  sending: boolean;
  submitLabel: string;
  onBack: () => void;
  onSubmit: (values: FormValues, meta: { spam: boolean }) => void;
};

export default function DetailsStep({
  extraFields, privacyUrl, sending, submitLabel, onBack, onSubmit,
}: Props) {
  const [values, setValues] = useState<FormValues>({
    name: "",
    email: "",
    phone: "",
    message: "",
    consent: false,
    extra: {},
    appointmentMode: "",
    appointmentAddress: "",
  });
  const [errors, setErrors] = useState<Errors>({});
  const [tooFast, setTooFast] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const honeypot = useRef<HTMLInputElement>(null);
  const startedAt = useRef(0);

  useEffect(() => {
    startedAt.current = Date.now();
  }, []);

  const set =
    (k: "name" | "email" | "phone" | "message") =>
    (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setValues((v) => ({ ...v, [k]: e.target.value }));

  function handle(e: FormEvent) {
    e.preventDefault();
    setTooFast(false);

    const errs = validate(values, extraFields);
    setErrors(errs);
    const first = Object.keys(errs)[0];
    if (first) {
      formRef.current
        ?.querySelector<HTMLElement>(`[name="${first === "consent" ? "consent" : first}"]`)
        ?.focus();
      return;
    }

    // Champ piège rempli : on ne transmet rien (un robot ne doit rien apprendre)
    if (honeypot.current?.value) {
      onSubmit(values, { spam: true });
      return;
    }

    // Formulaire rempli en moins de 3 secondes : refusé
    if (Date.now() - startedAt.current < MIN_FILL_MS) {
      setTooFast(true);
      return;
    }

    onSubmit(values, { spam: false });
  }

  return (
    <form ref={formRef} onSubmit={handle} noValidate>
      <Field name="name" label="Nom et prénom" required autoComplete="name"
             value={values.name} error={errors.name} onChange={set("name")} />
      <Field name="email" label="E-mail" required type="email" inputMode="email"
             autoComplete="email" value={values.email} error={errors.email}
             onChange={set("email")} />
      <Field name="phone" label="Téléphone" required type="tel" inputMode="tel"
             autoComplete="tel" value={values.phone} error={errors.phone}
             onChange={set("phone")} />

      <AppointmentModeFields
        mode={values.appointmentMode}
        address={values.appointmentAddress}
        errors={{
          appointmentMode: errors.appointmentMode,
          appointmentAddress: errors.appointmentAddress,
        }}
        onModeChange={(mode) =>
          setValues((v) => ({
            ...v,
            appointmentMode: mode,
            appointmentAddress: mode === "domicile" ? v.appointmentAddress : "",
          }))
        }
        onAddressChange={(appointmentAddress) =>
          setValues((v) => ({ ...v, appointmentAddress }))
        }
      />

      {extraFields.map((f) => (
        <Field
          key={f.name}
          name={`extra.${f.name}`}
          label={f.label}
          required={f.required}
          multiline={f.type === "textarea"}
          type={f.type === "number" ? "number" : "text"}
          inputMode={f.type === "number" ? "numeric" : "text"}
          value={values.extra[f.name] ?? ""}
          error={errors[`extra.${f.name}`]}
          onChange={(e) =>
            setValues((v) => ({ ...v, extra: { ...v.extra, [f.name]: e.target.value } }))
          }
        />
      ))}

      <Field name="message" label="Message" multiline value={values.message}
             onChange={set("message")} />

      {/* Champ piège : invisible, hors tabulation, ignoré des lecteurs d'écran */}
      <div className="booking__hp" aria-hidden="true">
        <label>
          Ne pas remplir
          <input ref={honeypot} type="text" name="company_website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <div className="booking__field">
        <div className="booking__consent">
          <input
            type="checkbox"
            id="booking-consent"
            name="consent"
            checked={values.consent}
            aria-invalid={errors.consent ? true : undefined}
            aria-describedby={errors.consent ? "booking-consent-error" : undefined}
            onChange={(e) => setValues((v) => ({ ...v, consent: e.target.checked }))}
          />
          <label htmlFor="booking-consent">
            J’accepte que mes données soient utilisées pour traiter ma demande.{" "}
            <a href={privacyUrl} target="_blank" rel="noopener noreferrer">
              Politique de confidentialité
            </a>
          </label>
        </div>
        {errors.consent && (
          <p id="booking-consent-error" className="booking__error">
            <span aria-hidden="true">⚠ </span>
            {errors.consent}
          </p>
        )}
      </div>

      {tooFast && (
        <p role="alert" className="booking__error">
          <span aria-hidden="true">⚠ </span>
          Merci de patienter quelques secondes avant d’envoyer le formulaire.
        </p>
      )}

      <div className="booking__actions">
        <button type="button" className="booking__btn booking__btn--ghost" onClick={onBack}>
          ← Retour
        </button>
        <button type="submit" className="booking__btn" disabled={sending}>
          {sending && <span className="booking__spinner" aria-hidden="true" />}
          {sending ? "Envoi en cours…" : submitLabel}
        </button>
      </div>
    </form>
  );
}