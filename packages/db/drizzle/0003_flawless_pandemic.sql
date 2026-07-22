ALTER TABLE "checklist_items" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "subtasks" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "checklist_items" CASCADE;--> statement-breakpoint
DROP TABLE "subtasks" CASCADE;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "parent_task_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_parent_task_id_tasks_id_fk" FOREIGN KEY ("parent_task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_parent_idx" ON "tasks" USING btree ("parent_task_id");