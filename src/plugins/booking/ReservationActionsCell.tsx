"use client";

import { toast, useConfig } from "@payloadcms/ui";
import { useRouter } from "next/navigation";
import type { DefaultCellComponentProps } from "payload";
import { useState } from "react";
import type { PayloadBookingReservation } from "./types";

type TargetStatus = "confirmed" | "cancelled";

type UpdateResponse = {
  doc?: PayloadBookingReservation;
  errors?: { message?: string }[];
};

function confirmationMessage(reservation: PayloadBookingReservation, target: TargetStatus): string {
  const summary = `${reservation.name} · ${reservation.date} à ${reservation.startTime}`;
  if (target === "confirmed") {
    const payment =
      reservation.paymentStatus === "pending" ? "Son paiement sera d’abord vérifié chez Stripe. " : "";
    return `Confirmer cette réservation ?\n${summary}\n\n${payment}Le client sera prévenu par e-mail.`;
  }
  const payment =
    reservation.paymentStatus === "paid"
      ? "\nSon paiement sera remboursé."
      : reservation.paymentStatus === "pending"
        ? "\nSon lien de paiement sera désactivé."
        : "";
  return `Annuler cette réservation ? Cette action est définitive.\n${summary}\n\nLe client sera prévenu par e-mail.${payment}`;
}

export function ReservationActionsCell({ collectionSlug, rowData }: DefaultCellComponentProps) {
  const reservation = rowData as PayloadBookingReservation;
  const { config } = useConfig();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function updateStatus(status: TargetStatus) {
    if (!window.confirm(confirmationMessage(reservation, status))) return;

    setBusy(true);
    try {
      const response = await fetch(
        `${config.serverURL}${config.routes.api}/${collectionSlug}/${reservation.id}?depth=0`,
        {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        },
      );
      const result = (await response.json()) as UpdateResponse;
      if (!response.ok) {
        throw new Error(result.errors?.[0]?.message || "La réservation n’a pas pu être modifiée.");
      }

      if (status === "cancelled" && result.doc?.refundStatus === "failed") {
        toast.error("Réservation annulée, mais le remboursement a échoué. Ouvre-la pour voir l’erreur.");
      } else {
        toast.success(status === "confirmed" ? "Réservation confirmée." : "Réservation annulée.");
      }
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "La réservation n’a pas pu être modifiée.");
    } finally {
      setBusy(false);
    }
  }

  if (reservation.status === "cancelled") return <span>—</span>;

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
      {(reservation.status === "pending" || reservation.status === "pending_payment") && (
        <button
          className="btn btn--style-primary btn--size-small"
          disabled={busy}
          onClick={() => void updateStatus("confirmed")}
          style={{ margin: 0 }}
          type="button"
        >
          Confirmer
        </button>
      )}
      <button
        className="btn btn--style-secondary btn--size-small"
        disabled={busy}
        onClick={() => void updateStatus("cancelled")}
        style={{ margin: 0 }}
        type="button"
      >
        Annuler
      </button>
    </div>
  );
}
