ALTER TABLE "lume_actions" DROP CONSTRAINT "lume_action_kind_chk";--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "deal_project_uq" ON "deals" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "lume_actions" ADD CONSTRAINT "lume_action_kind_chk" CHECK ("lume_actions"."kind" in ('create_task', 'update_task', 'create_event', 'create_tasks', 'log_interaction'));