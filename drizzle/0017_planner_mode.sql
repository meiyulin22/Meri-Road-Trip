CREATE TYPE "public"."planner_mode" AS ENUM('workflow', 'plan-execute');--> statement-breakpoint
ALTER TABLE "plan_runs" ADD COLUMN "planner_mode" "planner_mode" DEFAULT 'workflow' NOT NULL;