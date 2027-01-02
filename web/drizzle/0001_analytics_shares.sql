CREATE TABLE "analytics_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"profile_id" text NOT NULL,
	"time_zone" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "analytics_shares" ADD CONSTRAINT "analytics_shares_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analytics_shares" ADD CONSTRAINT "analytics_shares_profile_fk" FOREIGN KEY ("account_id","profile_id") REFERENCES "public"."patient_profiles"("account_id","profile_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "analytics_shares_account_profile_idx" ON "analytics_shares" USING btree ("account_id","profile_id");