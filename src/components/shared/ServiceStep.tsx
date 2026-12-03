import type { BookingService } from "@/components/booking/types";

type Props = {
  services: BookingService[];
  value: string;
  onChange: (id: string) => void;
};

export default function ServiceStep({ services, value, onChange }: Props) {
  return (
    <fieldset className="booking__fieldset">
      <legend className="booking__sr">Prestation</legend>
      {services.map((s) => {
        const meta = [s.duration ? `${s.duration} min` : "", s.price ?? ""]
          .filter(Boolean)
          .join(" • ");
        return (
          <label key={s.id} className="booking__choice" data-checked={value === s.id}>
            <input
              type="radio"
              name="booking-service"
              value={s.id}
              checked={value === s.id}
              onChange={() => onChange(s.id)}
            />
            <span className="booking__choice-text">
              <span className="booking__choice-label">{s.label}</span>
              {s.description && <span className="booking__choice-desc">{s.description}</span>}
            </span>
            {meta && <span className="booking__pill">{meta}</span>}
          </label>
        );
      })}
    </fieldset>
  );
}