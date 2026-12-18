import { getAllowedReturnUrl } from "@/plugins/booking/embed";
import EmbedBooking from "./EmbedBooking";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Couleur #rgb / #rrggbb uniquement : la valeur finit dans le style de la page. */
function color(value: string | undefined): string | undefined {
  return value && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value) ? value : undefined;
}

function radius(value: string | undefined): string | undefined {
  return value && /^\d{1,2}(px|rem)$/.test(value) ? value : undefined;
}

export default async function EmbedPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const returnUrl = getAllowedReturnUrl(first(params.return));

  return (
    <EmbedBooking
      returnUrl={returnUrl}
      parentOrigin={returnUrl ? new URL(returnUrl).origin : undefined}
      title={first(params.title)?.slice(0, 80)}
      theme={{ primary: color(first(params.primary)), radius: radius(first(params.radius)) }}
    />
  );
}
