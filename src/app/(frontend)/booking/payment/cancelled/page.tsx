import Link from "next/link";

export default function BookingPaymentCancelledPage() {
  return (
    <main style={{ maxWidth: 640, margin: "4rem auto", padding: "0 1rem" }}>
      <section className="booking__banner booking__banner--info">
        <h1>Paiement non finalisé</h1>
        <p>
          Aucun paiement n’a été confirmé. Le créneau est conservé
          temporairement et sera libéré à l’expiration du paiement, au plus tard
          dans 30 minutes.
        </p>
        <Link href="/">Retour à l’accueil</Link>
      </section>
    </main>
  );
}
