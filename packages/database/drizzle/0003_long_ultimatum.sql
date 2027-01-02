CREATE TABLE "delivery_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"destination_id" uuid,
	"destination_url" text NOT NULL,
	"destination_url_redacted" text NOT NULL,
	"request_method" text NOT NULL,
	"request_headers" jsonb NOT NULL,
	"request_body_override" "bytea",
	"has_body_override" boolean DEFAULT false NOT NULL,
	"retry_policy" jsonb NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer NOT NULL,
	"idempotency_key" text NOT NULL,
	"enqueued_at" timestamp with time zone,
	"next_run_at" timestamp with time zone,
	"last_error_category" text,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "destinations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"default_headers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"retry_policy" jsonb NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD COLUMN "job_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD COLUMN "destination_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD COLUMN "attempt_number" integer;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD CONSTRAINT "delivery_jobs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD CONSTRAINT "delivery_jobs_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_jobs" ADD CONSTRAINT "delivery_jobs_destination_id_destinations_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destinations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "destinations" ADD CONSTRAINT "destinations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_jobs_project_state_created_idx" ON "delivery_jobs" USING btree ("project_id","state","created_at" desc);--> statement-breakpoint
CREATE INDEX "delivery_jobs_event_created_idx" ON "delivery_jobs" USING btree ("event_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "delivery_jobs_unenqueued_idx" ON "delivery_jobs" USING btree ("state","enqueued_at","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_jobs_project_idempotency_uidx" ON "delivery_jobs" USING btree ("project_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "destinations_project_created_idx" ON "destinations" USING btree ("project_id","created_at" desc);--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_job_id_delivery_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."delivery_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_destination_id_destinations_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destinations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_attempts_job_created_idx" ON "delivery_attempts" USING btree ("job_id","created_at" desc);--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_attempts_job_attempt_uidx" ON "delivery_attempts" USING btree ("job_id","attempt_number");