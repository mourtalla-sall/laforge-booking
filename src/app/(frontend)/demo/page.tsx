import Booking, { type BookingConfig } from "@/components/booking/Booking";
import { getRequestFormSettings } from "@/plugins/booking/formSettings";

const config = {
  provider: "request",
  enabled: true,
  title: "Réservation",
  footnote: "Confirmation sous 24 h",
  privacyUrl: "/confidentialite",

  request: {
    endpoint: "/test-webhook",
    paymentEndpoint: "/api/booking/request-checkout",
    // Jours, heures et délais viennent de l’administration Payload
    slotsEndpoint: "/api/booking/slots",
    slots: [],
  },

  fallback: { phone: "04 91 00 00 00", email: "contact@exemple.fr" },

  // Template photo : retire "layout" (ou l'image) pour le désactiver
  layout: {
    variant: "split",
    image: "/booking/accueil.jpg",
    imageSide: "left",
    imageFocus: "center 65%",
    overlayTitle: "Réservez en quelques clics",
    overlayText: "Confirmation sous 24 h • Service personnalisé",
  },

  // Couleurs du site
  theme: { primary: "#1F4E4A", radius: "12px" },
} satisfies BookingConfig;

export const dynamic = "force-dynamic";

export default async function DemoPage() {
  const { enabled, services, minDelayDays, maxDelayDays } = await getRequestFormSettings();
  const request = { ...config.request, minDelayDays, maxDelayDays };

  return (
    <main style={{ padding: "48px 16px", background: "#f5f8fc", minHeight: "100vh" }}>
      {enabled && services.length === 0 ? (
        <p style={{ textAlign: "center" }}>Aucune prestation n’est disponible pour le moment.</p>
      ) : (
        <Booking config={{ ...config, enabled, services, request }} />
      )}
    </main>
  );
}