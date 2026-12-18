import Link from "next/link";
import { getAllowedReturnUrl } from "@/plugins/booking/embed";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function BookingPaymentCancelledPage({ searchParams }: { searchParams: SearchParams }) {
  const value = (await searchParams).return;
  // Réservation faite depuis le site d’un client : on y renvoie la personne.
  const returnUrl = getAllowedReturnUrl(Array.isArray(value) ? value[0] : value);
  return (
    <main style={{ maxWidth: 640, margin: "4rem auto", padding: "0 1rem" }}>
      <section className="booking__banner booking__banner--info">
        <h1>Paiement non finalisé</h1>
        <p>
          Aucun paiement n’a été confirmé. Le créneau est conservé
          temporairement et sera libéré à l’expiration du paiement, au plus tard
          dans 30 minutes.
        </p>
        {returnUrl ? (
          <a href={returnUrl}>Retour au site</a>
        ) : (
          <Link href="/">Retour à l’accueil</Link>
        )}
      </section>
    </main>
  );
}
