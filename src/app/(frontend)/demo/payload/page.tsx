import Booking, { type BookingConfig } from "@/components/booking/Booking";

const config: BookingConfig = {
  provider: "payload",
  enabled: true,
  privacyUrl: "/confidentialite",
  payload: {},
};

export default function PayloadDemoPage() {
  return (
    <main style={{ padding: "48px 16px", background: "#f5f8fc", minHeight: "100vh" }}>
      <Booking config={config} />
    </main>
  );
}
