"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Cal, { getCalApi } from "@calcom/embed-react";
import type { BookingEvent, CalcomConfig } from "../types";

type Props = {
  config: CalcomConfig;
  onEvent?: (event: BookingEvent) => void;
};

type CalApi = Awaited<ReturnType<typeof getCalApi>>;

// Applique les options d'affichage et le transfert des paramètres d'URL.
function configureCal(
  api: CalApi,
  config: Pick<CalcomConfig, "forwardQueryParams" | "layout" | "hideEventTypeDetails">,
) {
  if (config.forwardQueryParams) {
    window.Cal.config = {
      ...window.Cal.config,
      forwardQueryParams: true,
    };
  }

  api("ui", {
    layout: config.layout ?? "month_view",
    hideEventTypeDetails: config.hideEventTypeDetails ?? false,
  });
}

// Traduit les événements Cal.com en événements du composant Booking.
function useEmitter(onEvent: Props["onEvent"]) {
  const onEventRef = useRef(onEvent);

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  return useCallback(
    (type: BookingEvent["type"]) => {
      onEventRef.current?.({ type, provider: "calcom" });
    },
    [],
  );
}

// Retourne une fonction de nettoyage pour retirer les écouteurs au démontage.
function subscribeToEvents(
  api: CalApi,
  onSuccess: () => void,
  onError: () => void,
  onReady?: () => void,
) {
  api("on", { action: "bookingSuccessfulV2", callback: onSuccess });
  api("on", { action: "linkFailed", callback: onError });
  if (onReady) api("on", { action: "linkReady", callback: onReady });

  return () => {
    api("off", { action: "bookingSuccessfulV2", callback: onSuccess });
    api("off", { action: "linkFailed", callback: onError });
    if (onReady) api("off", { action: "linkReady", callback: onReady });
  };
}

function CalcomError() {
  return (
    <p role="alert" className="booking__banner booking__banner--error">
      Le calendrier Cal.com n’a pas pu être chargé. Vérifiez le lien et réessayez ou rechargez la page.
    </p>
  );
}

function InlineCalcom({ config, onEvent }: Props) {
  const emit = useEmitter(onEvent);
  const { namespace, forwardQueryParams, layout, hideEventTypeDetails } = config;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let active = true;
    emit("open");

    // En mode intégré, l'API est chargée lorsque le calendrier est affiché.
    void getCalApi(namespace ? { namespace } : undefined)
      .then((api) => {
        if (!active) return;

        configureCal(api, { forwardQueryParams, layout, hideEventTypeDetails });

        const handleError = () => {
          if (!active) return;
          setLoading(false);
          setError(true);
          emit("error");
        };
        const handleReady = () => {
          if (active) setLoading(false);
        };

        unsubscribeRef.current = subscribeToEvents(
          api,
          () => emit("success"),
          handleError,
          handleReady,
        );
      })
      .catch(() => {
        if (!active) return;
        setLoading(false);
        setError(true);
        emit("error");
      });

    return () => {
      active = false;
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
    };
  }, [emit, namespace, forwardQueryParams, layout, hideEventTypeDetails]);

  return (
    <>
      <div className="booking__calcom-frame" aria-busy={loading}>
        <Cal
          calLink={config.calLink}
          calOrigin={config.origin}
          namespace={config.namespace}
          config={{
            ...(config.layout && { layout: config.layout }),
            ...(config.useSlotsViewOnSmallScreen !== undefined && {
              useSlotsViewOnSmallScreen: String(config.useSlotsViewOnSmallScreen),
            }),
          }}
          style={{ width: "100%", minHeight: "560px", overflow: "hidden" }}
        />
      </div>
      {loading && <p role="status" className="booking__hint">Chargement du calendrier…</p>}
      {error && <CalcomError />}
    </>
  );
}

function PopupCalcom({ config, onEvent }: Props) {
  const emit = useEmitter(onEvent);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  // Réutilise l'API après le premier clic au lieu de la recharger.
  const apiRef = useRef<CalApi | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const loadingRef = useRef(false);

  useEffect(
    () => () => {
      unsubscribeRef.current?.();
    },
    [],
  );

  async function openCalendar() {
    if (loadingRef.current) return;

    loadingRef.current = true;
    setLoading(true);
    setError(false);

    try {
      let api = apiRef.current;
      if (!api) {
        // En mode pop-up, le script Cal.com n'est chargé qu'au clic.
        api = await getCalApi(config.namespace ? { namespace: config.namespace } : undefined);
        api("init", config.origin ? { origin: config.origin } : {});
        configureCal(api, config);
        unsubscribeRef.current = subscribeToEvents(
          api,
          () => emit("success"),
          () => {
            setError(true);
            emit("error");
          },
        );
        apiRef.current = api;
      }

      api("modal", {
        calLink: config.calLink,
        ...(config.origin && { calOrigin: config.origin }),
      });
      emit("open");
    } catch {
      setError(true);
      emit("error");
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="booking__btn"
        onClick={openCalendar}
        disabled={loading}
        aria-busy={loading}
      >
        {loading ? "Chargement…" : config.buttonLabel ?? "Choisir un créneau"}
      </button>
      {error && <CalcomError />}
    </>
  );
}

export default function CalcomProvider(props: Props) {
  return props.config.display === "inline" ? (
    <InlineCalcom {...props} />
  ) : (
    <PopupCalcom {...props} />
  );
}
