CREATE TABLE "mcp_connections" (
	"org_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"provider" text NOT NULL,
	"endpoint" text NOT NULL,
	"credential" text NOT NULL,
	CONSTRAINT "mcp_connections_org_id_user_id_provider_pk" PRIMARY KEY("org_id","user_id","provider")
);
--> statement-breakpoint
ALTER TABLE "mcp_connections" ADD CONSTRAINT "mcp_connections_org_id_user_id_memberships_org_id_user_id_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."memberships"("org_id","user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "mcp_connections" ENABLE ROW LEVEL SECURITY;
