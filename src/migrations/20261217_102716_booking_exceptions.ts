import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_booking_services_exceptions_type" AS ENUM('closed', 'open');
  CREATE TABLE "booking_services_exceptions" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"date" varchar NOT NULL,
  	"type" "enum_booking_services_exceptions_type" DEFAULT 'closed' NOT NULL,
  	"start_time" varchar DEFAULT '09:00',
  	"end_time" varchar DEFAULT '18:00'
  );
  
  ALTER TABLE "booking_services_exceptions" ADD CONSTRAINT "booking_services_exceptions_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."booking_services"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "booking_services_exceptions_order_idx" ON "booking_services_exceptions" USING btree ("_order");
  CREATE INDEX "booking_services_exceptions_parent_id_idx" ON "booking_services_exceptions" USING btree ("_parent_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "booking_services_exceptions" CASCADE;
  DROP TYPE "public"."enum_booking_services_exceptions_type";`)
}
