"use client";

import { useEffect, useState } from "react";

type StripeConnectStatus = {
  available: boolean;
  connected: boolean;
  accountId: string | null;
  livemode: boolean | null;
  paymentsReady: boolean;
  webhookConfigured: boolean;
};

type StripeConnectResponse = StripeConnectStatus & {
  error?: string;
};

const statusEndpoint = "/api/booking/stripe-connect/status";
const connectEndpoint = "/api/booking/stripe-connect/start";
const disconnectEndpoint = "/api/booking/stripe-connect/disconnect";

export function StripeConnectField() {
  const [status, setStatus] = useState<StripeConnectStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function refreshStatus() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(statusEndpoint, { cache: "no-store" });
      const result = (await response.json()) as StripeConnectResponse;
      if (!response.ok) {
        throw new Error(result.error || "Impossible de charger l’état Stripe.");
      }
      setStatus(result);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible de charger l’état Stripe.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    void fetch(statusEndpoint, { cache: "no-store" })
      .then(async (response) => {
        const result = (await response.json()) as StripeConnectResponse;
        if (!response.ok) {
          throw new Error(result.error || "Impossible de charger l’état Stripe.");
        }
        return result;
      })
      .then((result) => {
        if (active) setStatus(result);
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(caught instanceof Error ? caught.message : "Impossible de charger l’état Stripe.");
        }
      });

    const result = new URLSearchParams(window.location.search).get("stripeConnect");
    const notice =
      result === "connected"
        ? "Le compte Stripe est connecté."
        : result === "denied"
          ? "La connexion Stripe a été refusée."
          : result === "error"
            ? "La connexion Stripe a échoué. Vérifie les réglages Stripe Connect."
            : null;
    const timeout =
      notice && window.setTimeout(() => active && setNotice(notice), 0);

    return () => {
      active = false;
      if (timeout) window.clearTimeout(timeout);
    };
  }, []);

  async function disconnect() {
    if (!window.confirm("Déconnecter ce compte Stripe ? Les nouveaux paiements seront suspendus.")) {
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const response = await fetch(disconnectEndpoint, {
        method: "POST",
        headers: { "X-Requested-With": "PayloadAdmin" },
      });
      const result = (await response.json()) as StripeConnectResponse;
      if (!response.ok) {
        throw new Error(result.error || "Impossible de déconnecter le compte Stripe.");
      }
      setStatus(result);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossible de déconnecter le compte Stripe.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="field-type">
      <label className="field-label">Connexion au compte Stripe</label>
      <p>
        {status?.connected
          ? `Compte connecté : ${status.accountId} (${status.livemode ? "production" : "test"}).`
          : status?.available
            ? "Les identifiants sont prêts. Connecte le compte Stripe de l’établissement."
            : "Renseigne et enregistre les identifiants de plateforme ci-dessus, puis actualise l’état Stripe."}
      </p>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {status?.available && !status.webhookConfigured && (
        <p role="alert">Renseigne aussi le secret du webhook Stripe Connect avant d’activer les paiements.</p>
      )}
      {status?.connected && !status.paymentsReady && (
        <p role="alert">Vérifie les identifiants Stripe Connect et le secret du webhook pour activer les paiements.</p>
      )}
      <button
        className="btn btn--style-secondary btn--size-small"
        disabled={busy}
        onClick={() => void refreshStatus()}
        type="button"
      >
        Actualiser l’état Stripe
      </button>
      {status?.available &&
        (status.connected ? (
          <button
            className="btn btn--style-secondary btn--size-medium"
            disabled={busy}
            onClick={() => void disconnect()}
            type="button"
          >
            {busy ? "Déconnexion…" : "Déconnecter Stripe"}
          </button>
        ) : (
          <a
            className="btn btn--style-primary btn--size-medium"
            href={connectEndpoint}
          >
            Connecter mon compte Stripe
          </a>
        ))}
    </div>
  );
}
