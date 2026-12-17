"use client";

import { toast, useConfig } from "@payloadcms/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { DefaultCellComponentProps } from "payload";
import { useState } from "react";
import type { PayloadBookingService } from "./types";

type DeleteResponse = { errors?: { message?: string }[] };

export function ServiceActionsCell({ collectionSlug, rowData }: DefaultCellComponentProps) {
  const service = rowData as PayloadBookingService;
  const { config } = useConfig();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove() {
    const question = `Supprimer « ${service.title} » ? Cette action est définitive.\nSes horaires seront aussi supprimés.`;
    if (!window.confirm(question)) return;

    setBusy(true);
    try {
      const response = await fetch(
        `${config.serverURL}${config.routes.api}/${collectionSlug}/${service.id}?depth=0`,
        { method: "DELETE", credentials: "include" },
      );
      if (!response.ok) {
        const result = (await response.json()) as DeleteResponse;
        throw new Error(result.errors?.[0]?.message || "La prestation n’a pas pu être supprimée.");
      }
      toast.success("Prestation supprimée.");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "La prestation n’a pas pu être supprimée.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
      <Link
        className="btn btn--style-primary btn--size-small"
        href={`${config.routes.admin}/collections/${collectionSlug}/${service.id}`}
        style={{ margin: 0 }}
      >
        Modifier
      </Link>
      <button
        className="btn btn--style-secondary btn--size-small"
        disabled={busy}
        onClick={() => void remove()}
        style={{ margin: 0 }}
        type="button"
      >
        Supprimer
      </button>
    </div>
  );
}
