import Booking, { type BookingConfig } from "@/components/booking/Booking";

const config: BookingConfig = {
  provider: "calcom",
  enabled: true,
  title: "Réserver un rendez-vous",
  privacyUrl: "/confidentialite",
  calcom: {
    calLink: "mourtalla-sall-9gvtb1/30min",
    origin: "https://app.cal.com",
    display: "inline",
    namespace: "30min",
    forwardQueryParams: true,
    layout: "month_view",
    hideEventTypeDetails: false,
    useSlotsViewOnSmallScreen: true,
  },
};

export default function CalcomDemoPage() {
  return (
    <main style={{ padding: "48px 16px", background: "#f5f8fc", minHeight: "100vh" }}>
      <Booking config={config} />
    </main>
  );
}
