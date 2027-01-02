CREATE TABLE "dose_photo_thumbnails" (
	"account_id" uuid NOT NULL,
	"entry_id" text NOT NULL,
	"jpeg_base64" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dose_photo_thumbnails_account_id_entry_id_pk" PRIMARY KEY("account_id","entry_id")
);
--> statement-breakpoint
ALTER TABLE "dose_photo_thumbnails" ADD CONSTRAINT "dose_photo_thumbnails_entry_fk" FOREIGN KEY ("account_id","entry_id") REFERENCES "public"."schedule_entries"("account_id","entry_id") ON DELETE cascade ON UPDATE no action;