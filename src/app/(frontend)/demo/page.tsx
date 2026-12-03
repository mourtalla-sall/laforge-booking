import Booking, { type BookingConfig } from "@/components/booking/Booking";

const config: BookingConfig = {
  provider: "request",
  title: "Prendre rendez-vous",
  privacyUrl: "/confidentialite",
  services: [
    { id: "dejeuner", label: "Réservation déjeuner", duration: 90 },
    { id: "diner", label: "Réservation dîner", duration: 120, price: "Menu 35 €" },
  ],
  request: {
    endpoint: "/test-webhook",
    slots: ["12:00", "12:30", "19:30", "20:00"],
    closedDays: [0, 1], // dimanche et lundi fermés
    minDelayDays: 1,
    maxDelayDays: 60,
    extraFields: [
      { name: "participants", label: "Nombre de couverts", type: "number", required: true },
    ],
  },
  fallback: { phone: "04 91 00 00 00", email: "contact@exemple.fr" },
  theme: { primary: "#1F4E4A", radius: "14px" },
};

export default function DemoPage() {
  return (
    <main style={{ maxWidth: 640, margin: "48px auto", padding: "0 16px" }}>
      <Booking config={config} />
    </main>
  );
}