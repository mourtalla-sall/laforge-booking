import Link from "next/link";

export default function BookingPaymentSuccessPage() {
  return (
    <main style={{ maxWidth: 640, margin: "4rem auto", padding: "0 1rem" }}>
      <section role="status" className="booking__success">
        <h1>Paiement reçu</h1>
        <p>
          Votre demande de réservation a été transmise. L’établissement vous
          confirmera le rendez-vous par e-mail.
        </p>
        <Link href="/">Retour à l’accueil</Link>
      </section>
    </main>
  );
}
