import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "booking_settings" ADD COLUMN "demo_request_enabled" boolean DEFAULT true;
  ALTER TABLE "booking_settings" ADD COLUMN "calcom_demo_enabled" boolean DEFAULT true;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "booking_settings" DROP COLUMN "demo_request_enabled";
  ALTER TABLE "booking_settings" DROP COLUMN "calcom_demo_enabled";`)
}
