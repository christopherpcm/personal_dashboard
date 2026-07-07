ALTER TABLE "calendar_subscriptions" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "offset_minutes" integer;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;