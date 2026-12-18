import type { Metadata } from "next";
import React from "react";

export const metadata: Metadata = {
  title: "Réservation",
  robots: { index: false },
};

/** Page affichée dans une iframe sur le site d’un client : aucun habillage du site. */
export default function EmbedLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body style={{ margin: 0, background: "transparent", fontFamily: "system-ui, sans-serif" }}>{children}</body>
    </html>
  );
}
