"use client";

import { useId, type CSSProperties } from "react";
import "./booking.css";
import type { BookingConfig, RequestConfig } from "./types";
import RequestProvider from "./providers/RequestProvider";
import CalcomProvider from "./providers/CalcomProvider";

export type { BookingConfig } from "./types";

export default function Booking({ config }: { config: BookingConfig }) {
  const titleId = useId();

  // Module désactivé pour ce site : rien n'est affiché
  if (config.enabled === false) return null;

  const t = config.theme ?? {};
  const layout = config.layout ?? {};

  // Variables libres : seules les clés --booking-* sont acceptées
  const extra = Object.fromEntries(
    Object.entries(t.vars ?? {}).filter(([k]) => k.startsWith("--booking-"))
  );

  const style = {
    ...extra,
    ...(t.primary && { "--booking-primary": t.primary }),
    ...(t.onPrimary && { "--booking-on-primary": t.onPrimary }),
    ...(t.background && { "--booking-background": t.background }),
    ...(t.text && { "--booking-text": t.text }),
    ...(t.radius && { "--booking-radius": t.radius }),
    ...(t.font && { "--booking-font": t.font }),
    ...(layout.imageFocus && { "--booking-image-focus": layout.imageFocus }),
  } as CSSProperties;

  // Template photo actif seulement si demandé ET si une image est fournie
  const split = layout.variant === "split" && !!layout.image;

  return (
    <section
      className={["booking", config.className].filter(Boolean).join(" ")}
      style={style}
      data-variant={split ? "split" : "card"}
      data-image-side={layout.imageSide ?? "left"}
      aria-labelledby={titleId}
    >
      <div className="booking__layout">
        {split && (
          <div className="booking__media">
            <img src={layout.image} alt={layout.imageAlt ?? ""} loading="lazy" decoding="async" />
            {(layout.overlayTitle || layout.overlayText) && (
              <div className="booking__media-caption">
                {layout.overlayTitle && <p className="booking__media-title">{layout.overlayTitle}</p>}
                {layout.overlayText && <p className="booking__media-text">{layout.overlayText}</p>}
              </div>
            )}
          </div>
        )}

        <div className="booking__panel">
          <h2 id={titleId} className="booking__title">
            {config.title ?? "Prendre rendez-vous"}
          </h2>

          <div className="booking__body">
            {config.provider === "request" && config.request ? (
              <RequestProvider config={config as BookingConfig & { request: RequestConfig }} />
            ) : config.provider === "calcom" && config.calcom ? (
              <CalcomProvider config={config.calcom} onEvent={config.onEvent} />
            ) : (
              <p role="alert" className="booking__banner booking__banner--error">
                {config.provider === "request"
                  ? "Configuration manquante : l’objet « request » est obligatoire en mode Demande."
                  : config.provider === "calcom"
                    ? "Configuration manquante : l’objet « calcom » est obligatoire pour ce mode."
                    : `Le mode « ${config.provider} » sera ajouté dans une prochaine étape.`}
              </p>
            )}
          </div>

          {config.footnote && <p className="booking__footnote">{config.footnote}</p>}
        </div>
      </div>
    </section>
  );
}