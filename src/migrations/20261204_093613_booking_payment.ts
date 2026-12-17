import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload: _payload, req: _req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_booking_services_payment_mode" AS ENUM('full', 'half');
  CREATE TYPE "public"."enum_booking_reservations_provider" AS ENUM('payload', 'request');
  CREATE TYPE "public"."enum_booking_reservations_payment_status" AS ENUM('not_required', 'pending', 'paid', 'expired', 'refunded', 'failed');
  CREATE TYPE "public"."enum_booking_reservations_refund_status" AS ENUM('not_required', 'pending', 'succeeded', 'failed');
  ALTER TYPE "public"."enum_booking_reservations_status" ADD VALUE 'pending_payment' BEFORE 'pending';
  ALTER TABLE "booking_services" ADD COLUMN "public_id" varchar;
  ALTER TABLE "booking_services" ADD COLUMN "price_amount" numeric;
  ALTER TABLE "booking_services" ADD COLUMN "payment_required" boolean DEFAULT false;
  ALTER TABLE "booking_services" ADD COLUMN "payment_mode" "enum_booking_services_payment_mode" DEFAULT 'full';
  ALTER TABLE "booking_reservations" ADD COLUMN "provider" "enum_booking_reservations_provider" DEFAULT 'payload';
  ALTER TABLE "booking_reservations" ADD COLUMN "site" varchar;
  ALTER TABLE "booking_reservations" ADD COLUMN "external_service_id" varchar;
  ALTER TABLE "booking_reservations" ADD COLUMN "extra" jsonb;
  ALTER TABLE "booking_reservations" ADD COLUMN "submitted_at" timestamp(3) with time zone;
  ALTER TABLE "booking_reservations" ADD COLUMN "request_token" varchar;
  ALTER TABLE "booking_reservations" ADD COLUMN "payment_status" "enum_booking_reservations_payment_status" DEFAULT 'not_required';
  ALTER TABLE "booking_reservations" ADD COLUMN "payment_amount" numeric;
  ALTER TABLE "booking_reservations" ADD COLUMN "payment_currency" varchar DEFAULT 'eur';
  ALTER TABLE "booking_reservations" ADD COLUMN "stripe_checkout_session_id" varchar;
  ALTER TABLE "booking_reservations" ADD COLUMN "stripe_payment_intent_id" varchar;
  ALTER TABLE "booking_reservations" ADD COLUMN "refund_status" "enum_booking_reservations_refund_status" DEFAULT 'not_required';
  ALTER TABLE "booking_reservations" ADD COLUMN "refund_error" varchar;
  ALTER TABLE "booking_reservations" ADD COLUMN "request_webhook_sent_at" timestamp(3) with time zone;
  ALTER TABLE "booking_settings" ADD COLUMN "payments_enabled" boolean DEFAULT false;
  ALTER TABLE "booking_settings" ADD COLUMN "request_webhook_url" varchar;
  CREATE UNIQUE INDEX "booking_services_public_id_idx" ON "booking_services" USING btree ("public_id");
  CREATE UNIQUE INDEX "booking_reservations_request_token_idx" ON "booking_reservations" USING btree ("request_token");
  CREATE UNIQUE INDEX "booking_reservations_stripe_checkout_session_id_idx" ON "booking_reservations" USING btree ("stripe_checkout_session_id");
  CREATE UNIQUE INDEX "booking_reservations_stripe_payment_intent_id_idx" ON "booking_reservations" USING btree ("stripe_payment_intent_id");`)
}

export async function down({ db, payload: _payload, req: _req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   UPDATE "booking_reservations" SET "status" = 'pending' WHERE "status" = 'pending_payment';
  ALTER TABLE "booking_reservations" ALTER COLUMN "status" SET DATA TYPE text;
  ALTER TABLE "booking_reservations" ALTER COLUMN "status" SET DEFAULT 'pending'::text;
  DROP TYPE "public"."enum_booking_reservations_status";
  CREATE TYPE "public"."enum_booking_reservations_status" AS ENUM('pending', 'confirmed', 'cancelled');
  ALTER TABLE "booking_reservations" ALTER COLUMN "status" SET DEFAULT 'pending'::"public"."enum_booking_reservations_status";
  ALTER TABLE "booking_reservations" ALTER COLUMN "status" SET DATA TYPE "public"."enum_booking_reservations_status" USING "status"::"public"."enum_booking_reservations_status";
  DROP INDEX "booking_services_public_id_idx";
  DROP INDEX "booking_reservations_request_token_idx";
  DROP INDEX "booking_reservations_stripe_checkout_session_id_idx";
  DROP INDEX "booking_reservations_stripe_payment_intent_id_idx";
  ALTER TABLE "booking_services" DROP COLUMN "public_id";
  ALTER TABLE "booking_services" DROP COLUMN "price_amount";
  ALTER TABLE "booking_services" DROP COLUMN "payment_required";
  ALTER TABLE "booking_services" DROP COLUMN "payment_mode";
  ALTER TABLE "booking_reservations" DROP COLUMN "provider";
  ALTER TABLE "booking_reservations" DROP COLUMN "site";
  ALTER TABLE "booking_reservations" DROP COLUMN "external_service_id";
  ALTER TABLE "booking_reservations" DROP COLUMN "extra";
  ALTER TABLE "booking_reservations" DROP COLUMN "submitted_at";
  ALTER TABLE "booking_reservations" DROP COLUMN "request_token";
  ALTER TABLE "booking_reservations" DROP COLUMN "payment_status";
  ALTER TABLE "booking_reservations" DROP COLUMN "payment_amount";
  ALTER TABLE "booking_reservations" DROP COLUMN "payment_currency";
  ALTER TABLE "booking_reservations" DROP COLUMN "stripe_checkout_session_id";
  ALTER TABLE "booking_reservations" DROP COLUMN "stripe_payment_intent_id";
  ALTER TABLE "booking_reservations" DROP COLUMN "refund_status";
  ALTER TABLE "booking_reservations" DROP COLUMN "refund_error";
  ALTER TABLE "booking_reservations" DROP COLUMN "request_webhook_sent_at";
  ALTER TABLE "booking_settings" DROP COLUMN "payments_enabled";
  ALTER TABLE "booking_settings" DROP COLUMN "request_webhook_url";
  DROP TYPE "public"."enum_booking_services_payment_mode";
  DROP TYPE "public"."enum_booking_reservations_provider";
  DROP TYPE "public"."enum_booking_reservations_payment_status";
  DROP TYPE "public"."enum_booking_reservations_refund_status";`)
}
