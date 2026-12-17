"use client";

import type { AppointmentErrors, AppointmentMode } from "@/components/booking/lib/validation";
import { isAppointmentMode } from "@/components/booking/lib/validation";

type Props = {
  mode: AppointmentMode | "";
  address: string;
  errors: AppointmentErrors;
  onModeChange: (mode: AppointmentMode | "") => void;
  onAddressChange: (address: string) => void;
};

export default function AppointmentModeFields({
  mode,
  address,
  errors,
  onModeChange,
  onAddressChange,
}: Props) {
  return (
    <>
      <div className="booking__field">
        <label htmlFor="booking-appointmentMode" className="booking__label">
          Mode de rendez-vous <span aria-hidden="true"> *</span>
        </label>
        <select
          id="booking-appointmentMode"
          name="appointmentMode"
          className="booking__input"
          value={mode}
          required
          aria-invalid={errors.appointmentMode ? true : undefined}
          aria-describedby={
            errors.appointmentMode ? "booking-appointmentMode-error" : undefined
          }
          onChange={(event) => {
            const nextMode = event.target.value;
            if (nextMode === "" || isAppointmentMode(nextMode)) {
              onModeChange(nextMode);
            }
          }}
        >
          <option value="">Choisir un mode de rendez-vous</option>
          <option value="salon">Au salon</option>
          <option value="domicile">À domicile</option>
          <option value="visio">En visio</option>
        </select>
        {errors.appointmentMode && (
          <p id="booking-appointmentMode-error" className="booking__error">
            <span aria-hidden="true">⚠ </span>
            {errors.appointmentMode}
          </p>
        )}
      </div>

      {mode === "domicile" && (
        <div className="booking__field">
          <label htmlFor="booking-appointmentAddress" className="booking__label">
            Adresse du rendez-vous <span aria-hidden="true"> *</span>
          </label>
          <textarea
            id="booking-appointmentAddress"
            name="appointmentAddress"
            className="booking__input"
            rows={4}
            value={address}
            required
            autoComplete="street-address"
            aria-invalid={errors.appointmentAddress ? true : undefined}
            aria-describedby={
              errors.appointmentAddress ? "booking-appointmentAddress-error" : undefined
            }
            onChange={(event) => onAddressChange(event.target.value)}
          />
          {errors.appointmentAddress && (
            <p id="booking-appointmentAddress-error" className="booking__error">
              <span aria-hidden="true">⚠ </span>
              {errors.appointmentAddress}
            </p>
          )}
        </div>
      )}
    </>
  );
}
