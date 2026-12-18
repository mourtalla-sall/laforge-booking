import Link from "next/link";
import { getAllowedReturnUrl } from "@/plugins/booking/embed";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function BookingPaymentSuccessPage({ searchParams }: { searchParams: SearchParams }) {
  const value = (await searchParams).return;
  // Réservation faite depuis le site d’un client : on y renvoie la personne.
  const returnUrl = getAllowedReturnUrl(Array.isArray(value) ? value[0] : value);
  return (
    <main style={{ maxWidth: 640, margin: "4rem auto", padding: "0 1rem" }}>
      <section role="status" className="booking__success">
        <h1>Paiement reçu</h1>
        <p>
          Votre demande de réservation a été transmise. L’établissement vous
          confirmera le rendez-vous par e-mail.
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
