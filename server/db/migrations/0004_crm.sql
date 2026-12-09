CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"phone" text,
	"role" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_name_chk" CHECK (char_length("contacts"."name") between 1 and 120)
);
--> statement-breakpoint
CREATE TABLE "deals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"contact_id" uuid,
	"title" text NOT NULL,
	"service" text DEFAULT 'website' NOT NULL,
	"stage" text DEFAULT 'new' NOT NULL,
	"value_cents" bigint,
	"billing" text DEFAULT 'one_time' NOT NULL,
	"source" text DEFAULT 'other' NOT NULL,
	"owner_id" text,
	"next_step" text,
	"follow_up_on" date,
	"lost_reason" text,
	"closed_at" timestamp with time zone,
	"idempotency_key" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deal_title_chk" CHECK (char_length("deals"."title") between 1 and 160),
	CONSTRAINT "deal_stage_chk" CHECK ("deals"."stage" in ('new', 'contacted', 'audit', 'proposal', 'won', 'lost')),
	CONSTRAINT "deal_service_chk" CHECK ("deals"."service" in ('website', 'receptionist', 'text_back', 'crm', 'follow_up', 'other')),
	CONSTRAINT "deal_billing_chk" CHECK ("deals"."billing" in ('one_time', 'monthly')),
	CONSTRAINT "deal_source_chk" CHECK ("deals"."source" in ('website_audit', 'referral', 'outreach', 'other')),
	CONSTRAINT "deal_value_chk" CHECK ("deals"."value_cents" is null or ("deals"."value_cents" >= 0 and "deals"."value_cents" <= 100000000)),
	CONSTRAINT "deal_closed_chk" CHECK (("deals"."stage" in ('won', 'lost')) = ("deals"."closed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "interactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"deal_id" uuid,
	"contact_id" uuid,
	"kind" text NOT NULL,
	"summary" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interaction_kind_chk" CHECK ("interactions"."kind" in ('call', 'email', 'text', 'meeting', 'note')),
	CONSTRAINT "interaction_summary_chk" CHECK (char_length("interactions"."summary") between 1 and 4000)
);
--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contact_primary_uq" ON "contacts" USING btree ("client_id") WHERE "contacts"."is_primary";--> statement-breakpoint
CREATE INDEX "contact_client_idx" ON "contacts" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deal_idempotency_uq" ON "deals" USING btree ("org_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "deal_org_stage_idx" ON "deals" USING btree ("org_id","stage");--> statement-breakpoint
CREATE INDEX "deal_org_follow_idx" ON "deals" USING btree ("org_id","follow_up_on");--> statement-breakpoint
CREATE INDEX "deal_client_idx" ON "deals" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "interaction_client_idx" ON "interactions" USING btree ("client_id","occurred_at");--> statement-breakpoint
CREATE INDEX "interaction_deal_idx" ON "interactions" USING btree ("deal_id");--> statement-breakpoint
-- Same lockdown as 0003: the API roles never reach these tables directly.
ALTER TABLE "contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "interactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Each client's existing contact becomes its primary contact.
INSERT INTO "contacts" ("org_id", "client_id", "name", "email", "is_primary", "created_by", "created_at", "updated_at")
SELECT "org_id", "id", left(coalesce(nullif(trim("contact_name"), ''), "contact_email"), 120), "contact_email", true, "created_by", "created_at", "updated_at"
FROM "clients"
WHERE nullif(trim("contact_name"), '') IS NOT NULL OR "contact_email" IS NOT NULL;
