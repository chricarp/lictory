CREATE TABLE "breaker" (
	"organization_id" text NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"cause" text NOT NULL,
	"text" text NOT NULL,
	"since" timestamp with time zone NOT NULL,
	"failures" integer NOT NULL,
	"until" timestamp with time zone,
	"probe_session_id" text,
	"probe_until" timestamp with time zone,
	CONSTRAINT "breaker_organization_id_kind_key_pk" PRIMARY KEY("organization_id","kind","key"),
	CONSTRAINT "breaker_kind" CHECK ("breaker"."kind" in ('model', 'host'))
);
--> statement-breakpoint
CREATE TABLE "model_call" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text,
	"agent_id" text NOT NULL,
	"session_id" text NOT NULL,
	"attempt_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"requested_by_id" text,
	"model" text NOT NULL,
	"tokens" bigint NOT NULL,
	"micro_usd" bigint NOT NULL,
	"input_tokens" bigint NOT NULL,
	"cost_micro_usd" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "model_connection" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"owner_id" text,
	"provider" text NOT NULL,
	"coding_tool" text,
	"wires" text[] NOT NULL,
	"base_url" text,
	"secret" text,
	"models" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"problem" text,
	"checked_at" timestamp with time zone,
	"created_by_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "model_connection_name_present" CHECK (length(trim("model_connection"."name")) > 0),
	CONSTRAINT "model_connection_removed_secret" CHECK ("model_connection"."removed_at" is null or "model_connection"."secret" is null)
);
--> statement-breakpoint
CREATE TABLE "usage_record" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text,
	"agent_id" text NOT NULL,
	"session_id" text NOT NULL,
	"attempt_id" text,
	"connection_id" text,
	"requested_by_id" text,
	"model" text,
	"source" text NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"cached_input_tokens" bigint DEFAULT 0 NOT NULL,
	"cache_write_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"cost_micro_usd" bigint,
	"unpriced_micro_usd" bigint DEFAULT 0 NOT NULL,
	"estimated" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_record_source" CHECK ("usage_record"."source" in ('gateway', 'harness'))
);
--> statement-breakpoint
CREATE TABLE "usage_total" (
	"organization_id" text NOT NULL,
	"day" date NOT NULL,
	"project_id" text,
	"agent_id" text NOT NULL,
	"requested_by_id" text,
	"model" text,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"cached_input_tokens" bigint DEFAULT 0 NOT NULL,
	"cache_write_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	"unpriced_micro_usd" bigint DEFAULT 0 NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"unpriced" integer DEFAULT 0 NOT NULL,
	"estimated" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "usage_total_dimensions" UNIQUE NULLS NOT DISTINCT("organization_id","day","project_id","agent_id","requested_by_id","model")
);
--> statement-breakpoint
CREATE TABLE "budget" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text,
	"agent_id" text,
	"period" text NOT NULL,
	"limit_micro_usd" bigint,
	"limit_tokens" bigint,
	"created_by_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_scope" UNIQUE NULLS NOT DISTINCT("organization_id","project_id","agent_id","period"),
	CONSTRAINT "budget_period" CHECK ("budget"."period" in ('day', 'month')),
	CONSTRAINT "budget_limited" CHECK (coalesce("budget"."limit_micro_usd", "budget"."limit_tokens") is not null and coalesce("budget"."limit_micro_usd", 1) > 0 and coalesce("budget"."limit_tokens", 1) > 0),
	CONSTRAINT "budget_one_scope" CHECK ("budget"."project_id" is null or "budget"."agent_id" is null)
);
--> statement-breakpoint
CREATE TABLE "coding_agent_version" (
	"organization_id" text NOT NULL,
	"tool" text NOT NULL,
	"mode" text DEFAULT 'automatic' NOT NULL,
	"version" text,
	"taken" text,
	"stable" text,
	"newest" text,
	"releases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stopped" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"checked_at" timestamp with time zone,
	"next_check_at" timestamp with time zone DEFAULT now() NOT NULL,
	"problem" text,
	CONSTRAINT "coding_agent_version_organization_id_tool_pk" PRIMARY KEY("organization_id","tool"),
	CONSTRAINT "coding_agent_version_mode" CHECK ("coding_agent_version"."mode" in ('automatic', 'held', 'fixed', 'off'))
);
--> statement-breakpoint
CREATE TABLE "gateway_key" (
	"hash" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"session_id" text NOT NULL,
	"attempt_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"models" text[] NOT NULL,
	"hosts_limited" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "machine_presence" (
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "machine_sign_in" (
	"organization_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"runner_id" text NOT NULL,
	"serial" text NOT NULL,
	"state" text NOT NULL,
	"account" text,
	"until" timestamp with time zone,
	"problem" text,
	"checked_at" timestamp with time zone,
	"leaving" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "machine_sign_in_connection_id_runner_id_pk" PRIMARY KEY("connection_id","runner_id"),
	CONSTRAINT "machine_sign_in_state" CHECK ("machine_sign_in"."state" in ('signed_in', 'checking', 'ended'))
);
--> statement-breakpoint
CREATE TABLE "session_attempt" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"session_id" text NOT NULL,
	"generation" integer NOT NULL,
	"runner_id" text NOT NULL,
	"state" text DEFAULT 'assigned' NOT NULL,
	"reason" text NOT NULL,
	"agents" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"plans" text[] DEFAULT '{}' NOT NULL,
	"lease_hash" text NOT NULL,
	"lease_expires_at" timestamp with time zone NOT NULL,
	"deadline" timestamp with time zone NOT NULL,
	"clock_stopped_at" timestamp with time zone,
	"stopping" boolean DEFAULT false NOT NULL,
	"trouble" jsonb,
	"accepted_sequence" integer DEFAULT 0 NOT NULL,
	"input_cursor" integer NOT NULL,
	"prompted" integer NOT NULL,
	"input_acked" integer NOT NULL,
	"publication" text,
	"start_sha" text,
	"head_sha" text,
	"cause" text,
	"error" text,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_attempt_state" CHECK ("session_attempt"."state" in ('assigned', 'running', 'waiting', 'completed', 'failed', 'canceled', 'lost', 'released')),
	CONSTRAINT "session_attempt_ended" CHECK (("session_attempt"."ended_at" is null) = ("session_attempt"."state" in ('assigned', 'running', 'waiting')))
);
--> statement-breakpoint
CREATE TABLE "session_change" (
	"session_id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"attempt_id" text NOT NULL,
	"base" text NOT NULL,
	"head" text NOT NULL,
	"files" jsonb NOT NULL,
	"truncated" boolean NOT NULL,
	"patch" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session_conversation" (
	"session_id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"attempt_id" text NOT NULL,
	"input_sequence" integer NOT NULL,
	"archive" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session_file" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"session_id" text NOT NULL,
	"name" text NOT NULL,
	"size" integer NOT NULL,
	"digest" text NOT NULL,
	"content" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session_work" (
	"session_id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"attempt_id" text NOT NULL,
	"base" text NOT NULL,
	"head" text NOT NULL,
	"bundle" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "runner" DROP CONSTRAINT "runner_max_sessions";--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "model_connection_id" text;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "tool_options" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "runtime_mode" text DEFAULT 'full-access' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_approval" ADD COLUMN "generation" integer;--> statement-breakpoint
ALTER TABLE "agent_approval" ADD COLUMN "carried" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "generation" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "next_reason" text DEFAULT 'start' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "handoff" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "base_sha" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "checkpoint_ref" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "checkpoint_sha" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "recoveries" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "parked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "not_before" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "cause" text;--> statement-breakpoint
ALTER TABLE "runner" ADD COLUMN "protocol" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "runner" ADD COLUMN "report" jsonb;--> statement-breakpoint
ALTER TABLE "runner" ADD COLUMN "agents" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "runner" ADD COLUMN "state" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "runner" ADD COLUMN "refusing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "runner_registration" ADD COLUMN "protocol" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "breaker" ADD CONSTRAINT "breaker_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_call" ADD CONSTRAINT "model_call_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_connection" ADD CONSTRAINT "model_connection_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_connection" ADD CONSTRAINT "model_connection_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_connection" ADD CONSTRAINT "model_connection_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_record" ADD CONSTRAINT "usage_record_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_total" ADD CONSTRAINT "usage_total_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget" ADD CONSTRAINT "budget_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget" ADD CONSTRAINT "budget_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget" ADD CONSTRAINT "budget_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget" ADD CONSTRAINT "budget_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coding_agent_version" ADD CONSTRAINT "coding_agent_version_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_key" ADD CONSTRAINT "gateway_key_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_key" ADD CONSTRAINT "gateway_key_session_id_agent_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_key" ADD CONSTRAINT "gateway_key_attempt_id_session_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."session_attempt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_key" ADD CONSTRAINT "gateway_key_connection_id_model_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."model_connection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_sign_in" ADD CONSTRAINT "machine_sign_in_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_sign_in" ADD CONSTRAINT "machine_sign_in_connection_id_model_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."model_connection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_sign_in" ADD CONSTRAINT "machine_sign_in_runner_id_runner_id_fk" FOREIGN KEY ("runner_id") REFERENCES "public"."runner"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_attempt" ADD CONSTRAINT "session_attempt_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_attempt" ADD CONSTRAINT "session_attempt_session_id_agent_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_attempt" ADD CONSTRAINT "session_attempt_runner_id_runner_id_fk" FOREIGN KEY ("runner_id") REFERENCES "public"."runner"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_change" ADD CONSTRAINT "session_change_session_id_agent_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_change" ADD CONSTRAINT "session_change_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_conversation" ADD CONSTRAINT "session_conversation_session_id_agent_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_conversation" ADD CONSTRAINT "session_conversation_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_file" ADD CONSTRAINT "session_file_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_file" ADD CONSTRAINT "session_file_session_id_agent_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_work" ADD CONSTRAINT "session_work_session_id_agent_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_work" ADD CONSTRAINT "session_work_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "model_call_organization_idx" ON "model_call" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "model_call_expiry_idx" ON "model_call" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "model_connection_name_idx" ON "model_connection" USING btree ("organization_id",lower("name")) WHERE "model_connection"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "usage_record_organization_idx" ON "usage_record" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "usage_record_session_idx" ON "usage_record" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "usage_record_attempt_idx" ON "usage_record" USING btree ("attempt_id");--> statement-breakpoint
CREATE INDEX "coding_agent_version_due_idx" ON "coding_agent_version" USING btree ("next_check_at");--> statement-breakpoint
CREATE INDEX "gateway_key_attempt_idx" ON "gateway_key" USING btree ("attempt_id");--> statement-breakpoint
CREATE INDEX "machine_sign_in_runner_idx" ON "machine_sign_in" USING btree ("organization_id","runner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "session_attempt_generation_idx" ON "session_attempt" USING btree ("session_id","generation");--> statement-breakpoint
CREATE UNIQUE INDEX "session_attempt_live_idx" ON "session_attempt" USING btree ("session_id") WHERE "session_attempt"."state" in ('assigned', 'running', 'waiting');--> statement-breakpoint
CREATE INDEX "session_attempt_runner_live_idx" ON "session_attempt" USING btree ("runner_id") WHERE "session_attempt"."state" in ('assigned', 'running', 'waiting');--> statement-breakpoint
CREATE INDEX "session_attempt_lease_idx" ON "session_attempt" USING btree ("lease_expires_at") WHERE "session_attempt"."state" in ('assigned', 'running', 'waiting');--> statement-breakpoint
CREATE INDEX "session_attempt_ended_idx" ON "session_attempt" USING btree ("organization_id","ended_at");--> statement-breakpoint
CREATE UNIQUE INDEX "session_file_digest_idx" ON "session_file" USING btree ("session_id","name","digest");--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_model_connection_id_model_connection_id_fk" FOREIGN KEY ("model_connection_id") REFERENCES "public"."model_connection"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_runtime_mode" CHECK ("agent"."runtime_mode" in ('full-access', 'auto-accept-edits'));--> statement-breakpoint
ALTER TABLE "agent_session" ADD CONSTRAINT "agent_session_next_reason" CHECK ("agent_session"."next_reason" in ('start', 'retry', 'recovery', 'follow_up', 'answer', 'publish'));--> statement-breakpoint
ALTER TABLE "runner" ADD CONSTRAINT "runner_state" CHECK ("runner"."state" in ('active', 'draining', 'quarantined'));--> statement-breakpoint
ALTER TABLE "runner" ADD CONSTRAINT "runner_protocol" CHECK ("runner"."protocol" in (1, 2) and ("runner"."protocol" = 1 or "runner"."report" is not null));--> statement-breakpoint
ALTER TABLE "runner" ADD CONSTRAINT "runner_max_sessions" CHECK ("runner"."max_sessions" between 1 and 128);--> statement-breakpoint
ALTER TABLE "runner_registration" ADD CONSTRAINT "runner_registration_protocol" CHECK ("runner_registration"."protocol" in (1, 2));