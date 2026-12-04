import Booking, { type BookingConfig } from "@/components/booking/Booking";
import { getBookingFormEnabled } from "@/plugins/booking/formSettings";

const config: BookingConfig = {
  provider: "request",
  enabled: true,
  title: "Réservation",
  footnote: "Confirmation sous 24 h",
  privacyUrl: "/confidentialite",

  services: [
    { id: "p1", label: "Prestation 1", description: "Entretien découverte initial", duration: 30, price: "Gratuit" },
    { id: "p2", label: "Prestation 2", description: "Séance complète de suivi", duration: 60, price: "70 €" },
    { id: "p3", label: "Prestation 3", description: "Bilan approfondi et synthèse", duration: 90, price: "100 €" },
  ],

  request: {
    endpoint: "/test-webhook",
    slots: ["09:00", "10:30", "14:00", "15:30", "17:00", "18:30"],
    closedDays: [0],
    minDelayDays: 1,
    maxDelayDays: 60,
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
};

export const dynamic = "force-dynamic";

export default async function DemoPage() {
  const enabled = await getBookingFormEnabled("demoRequestEnabled");

  return (
    <main style={{ padding: "48px 16px", background: "#f5f8fc", minHeight: "100vh" }}>
      <Booking config={{ ...config, enabled }} />
    </main>
  );
}