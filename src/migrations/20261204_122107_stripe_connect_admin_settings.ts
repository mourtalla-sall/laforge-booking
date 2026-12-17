import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "booking_settings" ADD COLUMN "stripe_connect_client_id" varchar;
  ALTER TABLE "booking_settings" ADD COLUMN "stripe_connect_platform_secret_key" varchar;
  ALTER TABLE "booking_settings" ADD COLUMN "stripe_connect_webhook_secret" varchar;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "booking_settings" DROP COLUMN "stripe_connect_client_id";
  ALTER TABLE "booking_settings" DROP COLUMN "stripe_connect_platform_secret_key";
  ALTER TABLE "booking_settings" DROP COLUMN "stripe_connect_webhook_secret";`)
}
