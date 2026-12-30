CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE TABLE "capture_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"token_prefix" text NOT NULL,
	"token_encrypted" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "capture_endpoints_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "event_bodies" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"raw_body" "bytea" NOT NULL,
	"body_preview" text
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"query" jsonb NOT NULL,
	"headers" jsonb NOT NULL,
	"redacted_header_keys" text[] DEFAULT '{}' NOT NULL,
	"detected_event_type" text,
	"content_type" text,
	"source_ip" "inet",
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"body_size" integer NOT NULL,
	"body_sha256" text NOT NULL,
	"is_binary" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "capture_endpoints" ADD CONSTRAINT "capture_endpoints_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_bodies" ADD CONSTRAINT "event_bodies_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_endpoint_id_capture_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "public"."capture_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "capture_endpoints_project_id_idx" ON "capture_endpoints" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "event_bodies_preview_trgm_idx" ON "event_bodies" USING gin ("body_preview" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "events_project_received_id_idx" ON "events" USING btree ("project_id","received_at" desc,"id" desc);--> statement-breakpoint
CREATE INDEX "events_endpoint_received_id_idx" ON "events" USING btree ("endpoint_id","received_at" desc,"id" desc);