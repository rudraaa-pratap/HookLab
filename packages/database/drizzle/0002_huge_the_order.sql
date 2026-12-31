CREATE TABLE "delivery_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"destination_url_redacted" text NOT NULL,
	"request_method" text NOT NULL,
	"request_headers" jsonb NOT NULL,
	"request_body_size" integer NOT NULL,
	"status" text NOT NULL,
	"http_status" integer,
	"response_headers" jsonb,
	"response_body_preview" text,
	"duration_ms" integer,
	"error_category" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_attempts_event_created_idx" ON "delivery_attempts" USING btree ("event_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "delivery_attempts_project_created_idx" ON "delivery_attempts" USING btree ("project_id","created_at" desc);