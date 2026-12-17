import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload: _payload, req: _req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "booking_settings" ADD COLUMN "stripe_secret_key" varchar;
  ALTER TABLE "booking_settings" ADD COLUMN "stripe_webhook_secret" varchar;`)
}

export async function down({ db, payload: _payload, req: _req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "booking_settings" DROP COLUMN "stripe_secret_key";
  ALTER TABLE "booking_settings" DROP COLUMN "stripe_webhook_secret";`)
}
