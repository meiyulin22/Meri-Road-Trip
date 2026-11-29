CREATE TABLE "sample_trips" (
	"slug" text PRIMARY KEY NOT NULL,
	"trip_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sample_trips_trip_id_unique" UNIQUE("trip_id")
);
--> statement-breakpoint
ALTER TABLE "sample_trips" ADD CONSTRAINT "sample_trips_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE cascade ON UPDATE no action;