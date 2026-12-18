"use client";

import { useEffect, useRef } from "react";
import Booking, { type BookingConfig } from "@/components/booking/Booking";

type Props = {
  returnUrl?: string;
  parentOrigin?: string;
  title?: string;
  theme: { primary?: string; radius?: string };
};

export default function EmbedBooking({ returnUrl, parentOrigin, title, theme }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);

  // Le site parent ajuste la hauteur de l’iframe : pas de double barre de défilement.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !parentOrigin || window.parent === window) return;
    let last = 0;
    const send = () => {
      const height = Math.ceil(root.getBoundingClientRect().height);
      if (height === last) return;
      last = height;
      window.parent.postMessage({ type: "laforge-booking:resize", height }, parentOrigin);
    };
    const observer = new ResizeObserver(send);
    observer.observe(root);
    send();
    return () => observer.disconnect();
  }, [parentOrigin]);

  const config: BookingConfig = {
    provider: "payload",
    payload: {},
    title,
    privacyUrl: "/confidentialite",
    theme,
    returnUrl,
    // Stripe refuse de s’afficher dans une iframe : la page parente ouvre le paiement.
    onCheckout: (url) => {
      if (parentOrigin && window.parent !== window) {
        window.parent.postMessage({ type: "laforge-booking:checkout", url }, parentOrigin);
      } else {
        window.location.assign(url);
      }
    },
  };

  return (
    <div ref={rootRef} style={{ display: "flow-root", padding: 8 }}>
      <Booking config={config} />
    </div>
  );
}
