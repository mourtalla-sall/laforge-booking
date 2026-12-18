/**
 * Sites autorisés à afficher le module dans une iframe (BOOKING_EMBED_ORIGINS,
 * origines séparées par des virgules, ex. "https://mon-site.fr,http://localhost:4321").
 */
export function getEmbedOrigins(value = process.env.BOOKING_EMBED_ORIGINS): string[] {
  return (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .flatMap((entry) => {
      try {
        const url = new URL(entry);
        return url.protocol === "https:" || url.protocol === "http:" ? [url.origin] : [];
      } catch {
        return [];
      }
    });
}

/** Adresse de retour vers le site client, seulement si son origine est autorisée. */
export function getAllowedReturnUrl(value: unknown, origins = getEmbedOrigins()): string | undefined {
  if (typeof value !== "string" || value.length === 0 || value.length > 2000) return undefined;
  try {
    const url = new URL(value);
    return origins.includes(url.origin) ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}
