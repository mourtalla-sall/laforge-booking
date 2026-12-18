import { NextResponse } from "next/server";
import { getEmbedOrigins } from "@/plugins/booking/embed";

/** Seuls les sites listés dans BOOKING_EMBED_ORIGINS peuvent afficher /embed dans une iframe. */
export function proxy() {
  const response = NextResponse.next();
  const ancestors = ["'self'", ...getEmbedOrigins()].join(" ");
  response.headers.set("Content-Security-Policy", `frame-ancestors ${ancestors}`);
  return response;
}

export const config = {
  matcher: "/embed",
};
