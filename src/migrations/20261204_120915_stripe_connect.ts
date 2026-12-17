import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "booking_reservations" ADD COLUMN "stripe_account_id" varchar;
  ALTER TABLE "booking_settings" ADD COLUMN "stripe_connect_account_id" varchar;
  ALTER TABLE "booking_settings" ADD COLUMN "stripe_connect_live_mode" boolean;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "booking_reservations" DROP COLUMN "stripe_account_id";
  ALTER TABLE "booking_settings" DROP COLUMN "stripe_connect_account_id";
  ALTER TABLE "booking_settings" DROP COLUMN "stripe_connect_live_mode";`)
}
