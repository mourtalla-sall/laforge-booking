import Booking, { type BookingConfig } from "@/components/booking/Booking";
import { getBookingFormEnabled } from "@/plugins/booking/formSettings";

const config: BookingConfig = {
  provider: "calcom",
  enabled: true,
  title: "Réserver un rendez-vous",
  privacyUrl: "/confidentialite",
  calcom: {
    calLink: "mourtalla-sall-9gvtb1/30min",
    origin: "https://app.cal.com",
    display: "inline",
    collectAppointmentDetails: true,
    namespace: "30min",
    forwardQueryParams: true,
    layout: "month_view",
    hideEventTypeDetails: false,
    useSlotsViewOnSmallScreen: true,
  },
};

export const dynamic = "force-dynamic";

export default async function CalcomDemoPage() {
  const enabled = await getBookingFormEnabled("calcomDemoEnabled");

  return (
    <main style={{ padding: "48px 16px", background: "#f5f8fc", minHeight: "100vh" }}>
      <Booking config={{ ...config, enabled }} />
    </main>
  );
}
