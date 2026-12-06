CREATE TYPE "public"."agent_responsibility_firing_status" AS ENUM('pending', 'started', 'skipped', 'refused', 'failed');--> statement-breakpoint
CREATE TYPE "public"."agent_responsibility_state" AS ENUM('active', 'paused');--> statement-breakpoint
ALTER TYPE "public"."agent_kind" ADD VALUE 'hosted';--> statement-breakpoint
CREATE TABLE "agent_memory_note" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"content" text NOT NULL,
	"session_id" text,
	"created_by_id" text NOT NULL,
	"created_by_agent" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	"retired_by_id" text,
	"retired_by_session_id" text,
	CONSTRAINT "agent_memory_note_content" CHECK (length(trim("agent_memory_note"."content")) > 0 and length("agent_memory_note"."content") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "agent_responsibility" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"title" text NOT NULL,
	"task" text NOT NULL,
	"trigger" jsonb NOT NULL,
	"event_type" text,
	"project_id" text,
	"report_channel_id" text,
	"allow_overlap" boolean DEFAULT false NOT NULL,
	"max_per_hour" integer DEFAULT 6 NOT NULL,
	"state" "agent_responsibility_state" DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"next_run_at" timestamp with time zone,
	"created_by_id" text NOT NULL,
	"updated_by_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "agent_responsibility_max_per_hour" CHECK ("agent_responsibility"."max_per_hour" between 1 and 60),
	CONSTRAINT "agent_responsibility_title_present" CHECK (length(trim("agent_responsibility"."title")) > 0)
);
--> statement-breakpoint
CREATE TABLE "agent_responsibility_firing" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"responsibility_id" text NOT NULL,
	"key" text NOT NULL,
	"version" integer NOT NULL,
	"status" "agent_responsibility_firing_status" NOT NULL,
	"reason" text,
	"trigger" text NOT NULL,
	"work_item_id" text,
	"repository_id" text,
	"requested_by_id" text,
	"session_id" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "agent_steering_version" (
	"organization_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"version" integer NOT NULL,
	"text" text NOT NULL,
	"author_id" text NOT NULL,
	"restored_from" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_steering_version_agent_id_version_pk" PRIMARY KEY("agent_id","version"),
	CONSTRAINT "agent_steering_version_positive" CHECK ("agent_steering_version"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "agent_trigger_event" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"event" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"project_id" text,
	"work_item_id" text,
	"repository_id" text,
	"channel_id" text,
	"subject" jsonb NOT NULL,
	"actor_user_id" text,
	"actor_agent_id" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "agent_connector" (
	"agent_id" text NOT NULL,
	"connector_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"assigned_by_id" text NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_connector_agent_id_connector_id_pk" PRIMARY KEY("agent_id","connector_id")
);
--> statement-breakpoint
CREATE TABLE "connector" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"url" text NOT NULL,
	"auth_kind" text DEFAULT 'none' NOT NULL,
	"auth_header" text,
	"secret" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"agent_ids" text[],
	"project_ids" text[],
	"server_name" text,
	"server_version" text,
	"protocol_version" text,
	"last_checked_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"refresh_lease_until" timestamp with time zone,
	"created_by_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_key_format" CHECK ("connector"."key" ~ '^[a-z][a-z0-9_]{1,23}$'),
	CONSTRAINT "connector_name_present" CHECK (length(trim("connector"."name")) > 0),
	CONSTRAINT "connector_auth_kind" CHECK ("connector"."auth_kind" in ('none', 'bearer', 'header'))
);
--> statement-breakpoint
CREATE TABLE "connector_call" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"connector_id" text,
	"connector_name" text NOT NULL,
	"tool" text NOT NULL,
	"agent_id" text NOT NULL,
	"session_id" text,
	"user_id" text NOT NULL,
	"outcome" text NOT NULL,
	"error" text,
	"duration_ms" integer NOT NULL,
	"result_bytes" integer,
	"truncated" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "connector_call_outcome" CHECK ("connector_call"."outcome" in ('ok', 'error', 'failed', 'refused'))
);
--> statement-breakpoint
CREATE TABLE "connector_tool" (
	"connector_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"title" text,
	"description" text DEFAULT '' NOT NULL,
	"input_schema" jsonb NOT NULL,
	"annotations" jsonb,
	"definition_hash" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"asks_first" boolean DEFAULT false NOT NULL,
	"disabled_reason" text,
	"removed_at" timestamp with time zone,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_tool_connector_id_name_pk" PRIMARY KEY("connector_id","name"),
	CONSTRAINT "connector_tool_disabled_reason" CHECK ("connector_tool"."disabled_reason" is null or "connector_tool"."disabled_reason" in ('removed', 'changed'))
);
--> statement-breakpoint
ALTER TABLE "runner" ALTER COLUMN "credential_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "runner" ALTER COLUMN "created_by_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "role" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "home_project_id" text;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "home_team_id" text;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "steering_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "started_by_responsibility" jsonb;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "steering_version" integer;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "briefing" jsonb;--> statement-breakpoint
ALTER TABLE "runner" ADD COLUMN "hosted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "code_repository" ADD COLUMN "default_branch_head_sha" text;--> statement-breakpoint
ALTER TABLE "agent_memory_note" ADD CONSTRAINT "agent_memory_note_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memory_note" ADD CONSTRAINT "agent_memory_note_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memory_note" ADD CONSTRAINT "agent_memory_note_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memory_note" ADD CONSTRAINT "agent_memory_note_retired_by_id_user_id_fk" FOREIGN KEY ("retired_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_responsibility" ADD CONSTRAINT "agent_responsibility_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_responsibility" ADD CONSTRAINT "agent_responsibility_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_responsibility" ADD CONSTRAINT "agent_responsibility_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_responsibility" ADD CONSTRAINT "agent_responsibility_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_responsibility" ADD CONSTRAINT "agent_responsibility_updated_by_id_user_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_responsibility_firing" ADD CONSTRAINT "agent_responsibility_firing_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_responsibility_firing" ADD CONSTRAINT "agent_responsibility_firing_responsibility_id_agent_responsibility_id_fk" FOREIGN KEY ("responsibility_id") REFERENCES "public"."agent_responsibility"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_responsibility_firing" ADD CONSTRAINT "agent_responsibility_firing_requested_by_id_user_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_responsibility_firing" ADD CONSTRAINT "agent_responsibility_firing_session_id_agent_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_session"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_steering_version" ADD CONSTRAINT "agent_steering_version_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_steering_version" ADD CONSTRAINT "agent_steering_version_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_steering_version" ADD CONSTRAINT "agent_steering_version_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_trigger_event" ADD CONSTRAINT "agent_trigger_event_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_connector" ADD CONSTRAINT "agent_connector_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_connector" ADD CONSTRAINT "agent_connector_connector_id_connector_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connector"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_connector" ADD CONSTRAINT "agent_connector_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_connector" ADD CONSTRAINT "agent_connector_assigned_by_id_user_id_fk" FOREIGN KEY ("assigned_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector" ADD CONSTRAINT "connector_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector" ADD CONSTRAINT "connector_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_call" ADD CONSTRAINT "connector_call_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_call" ADD CONSTRAINT "connector_call_connector_id_connector_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connector"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_call" ADD CONSTRAINT "connector_call_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_call" ADD CONSTRAINT "connector_call_session_id_agent_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_session"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_tool" ADD CONSTRAINT "connector_tool_connector_id_connector_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connector"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_tool" ADD CONSTRAINT "connector_tool_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_memory_note_agent_idx" ON "agent_memory_note" USING btree ("organization_id","agent_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_responsibility_agent_idx" ON "agent_responsibility" USING btree ("organization_id","agent_id");--> statement-breakpoint
CREATE INDEX "agent_responsibility_event_idx" ON "agent_responsibility" USING btree ("organization_id","event_type") WHERE "agent_responsibility"."state" = 'active' and "agent_responsibility"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "agent_responsibility_due_idx" ON "agent_responsibility" USING btree ("next_run_at") WHERE "agent_responsibility"."state" = 'active' and "agent_responsibility"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_responsibility_firing_key_idx" ON "agent_responsibility_firing" USING btree ("responsibility_id","key");--> statement-breakpoint
CREATE INDEX "agent_responsibility_firing_recent_idx" ON "agent_responsibility_firing" USING btree ("responsibility_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_responsibility_firing_pending_idx" ON "agent_responsibility_firing" USING btree ("lease_until") WHERE "agent_responsibility_firing"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "agent_steering_version_organization_idx" ON "agent_steering_version" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_trigger_event_dedupe_idx" ON "agent_trigger_event" USING btree ("organization_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "agent_trigger_event_queue_idx" ON "agent_trigger_event" USING btree ("occurred_at") WHERE "agent_trigger_event"."processed_at" is null;--> statement-breakpoint
CREATE INDEX "agent_connector_connector_idx" ON "agent_connector" USING btree ("connector_id");--> statement-breakpoint
CREATE INDEX "agent_connector_organization_idx" ON "agent_connector" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "connector_key_idx" ON "connector" USING btree ("organization_id","key");--> statement-breakpoint
CREATE INDEX "connector_refresh_idx" ON "connector" USING btree ("last_checked_at");--> statement-breakpoint
CREATE INDEX "connector_call_organization_idx" ON "connector_call" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "connector_call_agent_idx" ON "connector_call" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE INDEX "connector_tool_organization_idx" ON "connector_tool" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_home_project_id_project_id_fk" FOREIGN KEY ("home_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_home_team_id_team_id_fk" FOREIGN KEY ("home_team_id") REFERENCES "public"."team"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "runner_hosted_idx" ON "runner" USING btree ("organization_id") WHERE "runner"."hosted";--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_role_length" CHECK (length("agent"."role") <= 60);--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_home_team_project" CHECK ("agent"."home_team_id" is null or "agent"."home_project_id" is not null);--> statement-breakpoint
ALTER TABLE "runner" ADD CONSTRAINT "runner_hosted_shape" CHECK (("runner"."hosted" and "runner"."credential_hash" is null and "runner"."owner_id" is null) or (not "runner"."hosted" and "runner"."credential_hash" is not null and "runner"."created_by_id" is not null));--> statement-breakpoint
-- An agent's existing instructions become version 1 of its steering.
INSERT INTO "agent_steering_version" ("organization_id", "agent_id", "version", "text", "author_id", "created_at")
SELECT "organization_id", "id", 1, "instructions", "owner_id", "updated_at" FROM "agent"
WHERE "instructions" <> '' AND "steering_version" = 0
ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "agent" SET "steering_version" = 1 WHERE "instructions" <> '' AND "steering_version" = 0;--> statement-breakpoint
-- Responsibility triggers (docs/internals/agents-at-work.md#responsibilities).
-- Work item, channel and session events are queued by triggers rather than
-- calls in each command, so every writer of those rows queues them
-- (applyMutation, readiness that follows published checks, accepted
-- breakdowns, the conversation writer, every session completion path,
-- including ones added later) at no cost to a command's statements. Each
-- inserts only while an active responsibility of the organization listens
-- to that event; the worker matches the rest. Identifiers only.
CREATE FUNCTION "agent_trigger_wanted"(org text, ev text) RETURNS boolean LANGUAGE sql STABLE AS $$
	SELECT EXISTS (
		SELECT 1 FROM "agent_responsibility" r
		WHERE r."organization_id" = org AND r."event_type" = ev
			AND r."state" = 'active' AND r."archived_at" IS NULL
	);
$$;--> statement-breakpoint
CREATE FUNCTION "agent_trigger_from_activity"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	ev text;
BEGIN
	ev := CASE
		WHEN NEW."action" = 'created' THEN 'item.created'
		WHEN NEW."action" = 'refinement_changed' AND NEW."detail"->>'to' = 'ready' THEN 'item.ready'
		-- A person accepting scope; an item created already in progress
		-- records an automatic one.
		WHEN NEW."action" = 'delivery_scope_committed'
			AND coalesce(NEW."detail"->>'automatic', 'false') <> 'true' THEN 'specification.approved'
	END;
	IF ev IS NULL OR NOT "agent_trigger_wanted"(NEW."organization_id", ev) THEN
		RETURN NULL;
	END IF;
	INSERT INTO "agent_trigger_event" ("id", "organization_id", "event", "dedupe_key", "project_id", "work_item_id", "subject", "actor_user_id", "actor_agent_id", "occurred_at")
	VALUES (gen_random_uuid()::text, NEW."organization_id", ev, ev || ':' || NEW."id", NEW."project_id", NEW."work_item_id",
		jsonb_build_object('activityId', NEW."id"), NEW."actor_id", NEW."detail"->>'agentId', now())
	ON CONFLICT DO NOTHING;
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "agent_trigger_from_activity" AFTER INSERT ON "activity" FOR EACH ROW
	WHEN (NEW."action" IN ('created', 'refinement_changed', 'delivery_scope_committed'))
	EXECUTE FUNCTION "agent_trigger_from_activity"();--> statement-breakpoint
-- A person's top-level message: not a reply (session threads are replies to
-- their card), not an agent, a token, Litto, Slack or Lictory itself.
CREATE FUNCTION "agent_trigger_from_message"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NOT "agent_trigger_wanted"(NEW."organization_id", 'message.posted') THEN
		RETURN NULL;
	END IF;
	INSERT INTO "agent_trigger_event" ("id", "organization_id", "event", "dedupe_key", "channel_id", "subject", "actor_user_id", "occurred_at")
	VALUES (gen_random_uuid()::text, NEW."organization_id", 'message.posted', 'message.posted:' || NEW."id", NEW."channel_id",
		jsonb_build_object('messageId', NEW."id"), NEW."author_user_id", now())
	ON CONFLICT DO NOTHING;
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "agent_trigger_from_message" AFTER INSERT ON "channel_message" FOR EACH ROW
	WHEN (NEW."thread_root_id" IS NULL AND NEW."author_kind" = 'user' AND NEW."kind" = 'message'
		AND NEW."via" IS NULL AND NEW."author_agent_id" IS NULL AND NEW."external_source" IS NULL)
	EXECUTE FUNCTION "agent_trigger_from_message"();--> statement-breakpoint
CREATE FUNCTION "agent_trigger_from_session"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NOT "agent_trigger_wanted"(NEW."organization_id", 'session.failed') THEN
		RETURN NULL;
	END IF;
	INSERT INTO "agent_trigger_event" ("id", "organization_id", "event", "dedupe_key", "project_id", "work_item_id", "repository_id", "subject", "actor_user_id", "actor_agent_id", "occurred_at")
	VALUES (gen_random_uuid()::text, NEW."organization_id", 'session.failed', 'session.failed:' || NEW."id" || ':' || NEW."attempts",
		NEW."project_id", NEW."work_item_id", NEW."repository_id", jsonb_build_object('sessionId', NEW."id"),
		NEW."requested_by_id", NEW."agent_id", now())
	ON CONFLICT DO NOTHING;
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "agent_trigger_from_session" AFTER UPDATE OF "status" ON "agent_session" FOR EACH ROW
	WHEN (NEW."status" = 'failed' AND OLD."status" IS DISTINCT FROM 'failed')
	EXECUTE FUNCTION "agent_trigger_from_session"();--> statement-breakpoint
-- Wakes the worker's responsibilities job on commit (jobs/signal.ts).
CREATE FUNCTION "agent_trigger_event_signal"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM pg_notify('lictory_work', 'responsibilities');
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "agent_trigger_event_signal" AFTER INSERT ON "agent_trigger_event" FOR EACH STATEMENT EXECUTE FUNCTION "agent_trigger_event_signal"();
