CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"display_name" text NOT NULL,
	"role" text DEFAULT 'PATIENT' NOT NULL,
	"sync_revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "medicines" (
	"account_id" uuid NOT NULL,
	"medicine_id" text NOT NULL,
	"profile_id" text NOT NULL,
	"medication_name" text NOT NULL,
	"dosage" double precision NOT NULL,
	"dosage_unit" text NOT NULL,
	"times_per_day" integer DEFAULT 1 NOT NULL,
	"frequency" jsonb NOT NULL,
	"scheduled_times" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"current_stock" double precision,
	"refill_threshold" double precision,
	"auto_deduct_on_take" boolean DEFAULT true NOT NULL,
	"notes" text,
	"pill_shape" text DEFAULT 'ROUND' NOT NULL,
	"pill_color" text DEFAULT '#6339B5' NOT NULL,
	"start_date" text,
	"end_date" text,
	"duration_days" integer,
	"is_archived" boolean DEFAULT false NOT NULL,
	"custom_dosages" jsonb,
	"reminder_type" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"sync_revision" integer DEFAULT 1 NOT NULL,
	"client_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_origin" text DEFAULT 'WEB_PORTAL' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "medicines_account_id_medicine_id_pk" PRIMARY KEY("account_id","medicine_id")
);
--> statement-breakpoint
CREATE TABLE "patient_profiles" (
	"account_id" uuid NOT NULL,
	"profile_id" text NOT NULL,
	"full_name" text NOT NULL,
	"age" integer DEFAULT 30 NOT NULL,
	"gender" text DEFAULT 'DO_NOT_SPECIFY' NOT NULL,
	"contact_number" text,
	"is_current_user" boolean DEFAULT false NOT NULL,
	"theme" text DEFAULT 'SYSTEM' NOT NULL,
	"time_format" text DEFAULT 'SYSTEM' NOT NULL,
	"language" text DEFAULT 'SYSTEM' NOT NULL,
	"consider_late_after" integer DEFAULT 180 NOT NULL,
	"consider_missed_after" integer DEFAULT 360 NOT NULL,
	"snooze_duration" integer DEFAULT 10 NOT NULL,
	"allergies" text,
	"medical_conditions" text,
	"nagging_reminders_enabled" boolean DEFAULT false NOT NULL,
	"nagging_interval_minutes" integer DEFAULT 5 NOT NULL,
	"nagging_max_repeats" integer DEFAULT 3 NOT NULL,
	"alarm_sound" text DEFAULT 'SYSTEM_DEFAULT' NOT NULL,
	"alarm_duration_seconds" integer DEFAULT 0 NOT NULL,
	"allow_dose_skipping" boolean DEFAULT false NOT NULL,
	"allow_custom_dose_time" boolean DEFAULT false NOT NULL,
	"hide_add_medicine_nav_button" boolean DEFAULT false NOT NULL,
	"allow_dose_undo" boolean DEFAULT false NOT NULL,
	"allow_dose_notes" boolean DEFAULT false NOT NULL,
	"prompt_dose_notes" boolean DEFAULT false NOT NULL,
	"slide_actions_enabled" boolean DEFAULT true NOT NULL,
	"timeline_mode_enabled" boolean DEFAULT false NOT NULL,
	"thicker_calendar_day_highlight" boolean DEFAULT false NOT NULL,
	"intake_safeguard_enabled" boolean DEFAULT false NOT NULL,
	"intake_countdown_seconds" integer DEFAULT 120 NOT NULL,
	"lockscreen_details_enabled" boolean DEFAULT true NOT NULL,
	"custom_snooze_popup_enabled" boolean DEFAULT false NOT NULL,
	"reminder_type" text DEFAULT 'ALARM' NOT NULL,
	"slot_rollup_enabled" boolean DEFAULT false NOT NULL,
	"sync_revision" integer DEFAULT 1 NOT NULL,
	"client_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_origin" text DEFAULT 'WEB_PORTAL' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_profiles_account_id_profile_id_pk" PRIMARY KEY("account_id","profile_id")
);
--> statement-breakpoint
CREATE TABLE "schedule_entries" (
	"account_id" uuid NOT NULL,
	"entry_id" text NOT NULL,
	"profile_id" text NOT NULL,
	"medicine_id" text NOT NULL,
	"scheduled_local_date_time" text NOT NULL,
	"timezone_id" text DEFAULT 'UTC' NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"taken_at_utc" timestamp with time zone,
	"taken_at_local" text,
	"skip_reason" text,
	"dosage" double precision,
	"dose_notes" text,
	"origin" text DEFAULT 'WEB_PORTAL' NOT NULL,
	"verification_source" text DEFAULT 'WEB_SELF_REPORTED' NOT NULL,
	"suppress_notification_replay" boolean DEFAULT true NOT NULL,
	"sync_revision" integer DEFAULT 1 NOT NULL,
	"client_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_entries_account_id_entry_id_pk" PRIMARY KEY("account_id","entry_id")
);
--> statement-breakpoint
CREATE TABLE "sync_conflicts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"winning_origin" text NOT NULL,
	"losing_origin" text NOT NULL,
	"resolution" text NOT NULL,
	"reason" text NOT NULL,
	"winning_timestamp" timestamp with time zone NOT NULL,
	"losing_timestamp" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_consent_scopes" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"sync_medication_and_schedule" boolean DEFAULT true NOT NULL,
	"sync_clinical_profile_notes" boolean DEFAULT false NOT NULL,
	"sync_verification_badges" boolean DEFAULT false NOT NULL,
	"sync_contact_details" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"device_id" text NOT NULL,
	"device_name" text NOT NULL,
	"platform" text DEFAULT 'ANDROID' NOT NULL,
	"token_hash" text NOT NULL,
	"last_cursor" integer DEFAULT 0 NOT NULL,
	"last_synced_at" timestamp with time zone,
	"sync_state" text DEFAULT 'IDLE' NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_operations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"device_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"outcome" text NOT NULL,
	"server_revision" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "medicines" ADD CONSTRAINT "medicines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medicines" ADD CONSTRAINT "medicines_profile_fk" FOREIGN KEY ("account_id","profile_id") REFERENCES "public"."patient_profiles"("account_id","profile_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_profiles" ADD CONSTRAINT "patient_profiles_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_entries" ADD CONSTRAINT "schedule_entries_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_entries" ADD CONSTRAINT "schedule_entries_profile_fk" FOREIGN KEY ("account_id","profile_id") REFERENCES "public"."patient_profiles"("account_id","profile_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_entries" ADD CONSTRAINT "schedule_entries_medicine_fk" FOREIGN KEY ("account_id","medicine_id") REFERENCES "public"."medicines"("account_id","medicine_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_conflicts" ADD CONSTRAINT "sync_conflicts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_consent_scopes" ADD CONSTRAINT "sync_consent_scopes_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_devices" ADD CONSTRAINT "sync_devices_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_operations" ADD CONSTRAINT "sync_operations_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_email_idx" ON "accounts" USING btree ("email");--> statement-breakpoint
CREATE INDEX "medicines_account_profile_idx" ON "medicines" USING btree ("account_id","profile_id");--> statement-breakpoint
CREATE INDEX "medicines_account_rev_idx" ON "medicines" USING btree ("account_id","sync_revision");--> statement-breakpoint
CREATE INDEX "patient_profiles_account_rev_idx" ON "patient_profiles" USING btree ("account_id","sync_revision");--> statement-breakpoint
CREATE INDEX "schedule_entries_profile_time_idx" ON "schedule_entries" USING btree ("account_id","profile_id","scheduled_local_date_time");--> statement-breakpoint
CREATE INDEX "schedule_entries_medicine_idx" ON "schedule_entries" USING btree ("account_id","medicine_id");--> statement-breakpoint
CREATE INDEX "schedule_entries_account_rev_idx" ON "schedule_entries" USING btree ("account_id","sync_revision");--> statement-breakpoint
CREATE INDEX "sync_conflicts_account_created_idx" ON "sync_conflicts" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sync_devices_token_hash_idx" ON "sync_devices" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "sync_devices_account_device_idx" ON "sync_devices" USING btree ("account_id","device_id");--> statement-breakpoint
CREATE INDEX "sync_devices_account_idx" ON "sync_devices" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sync_operations_account_idem_idx" ON "sync_operations" USING btree ("account_id","idempotency_key");