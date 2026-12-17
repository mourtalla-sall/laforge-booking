import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_booking_reservations_appointment_mode" AS ENUM('salon', 'domicile', 'visio');
  ALTER TABLE "booking_reservations" ADD COLUMN "appointment_mode" "enum_booking_reservations_appointment_mode";
  ALTER TABLE "booking_reservations" ADD COLUMN "appointment_address" varchar;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "booking_reservations" DROP COLUMN "appointment_mode";
  ALTER TABLE "booking_reservations" DROP COLUMN "appointment_address";
  DROP TYPE "public"."enum_booking_reservations_appointment_mode";`)
}
