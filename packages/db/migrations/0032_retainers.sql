CREATE TYPE "public"."retainer_every" AS ENUM('month', 'quarter', 'year');--> statement-breakpoint
CREATE TYPE "public"."retainer_first" AS ENUM('full', 'days', 'free');--> statement-breakpoint
CREATE TYPE "public"."retainer_timing" AS ENUM('advance', 'after');--> statement-breakpoint
CREATE TABLE "retainer_periods" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"retainer_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"invoice_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "retainer_prices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"retainer_id" uuid NOT NULL,
	"from_on" date NOT NULL,
	"lines" jsonb NOT NULL,
	"amount_minor" bigint NOT NULL,
	"tell_client" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "retainers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"project_id" uuid,
	"name" text NOT NULL,
	"currency" char(3) NOT NULL,
	"billing_day" integer NOT NULL,
	"every" "retainer_every" DEFAULT 'month' NOT NULL,
	"timing" "retainer_timing" DEFAULT 'advance' NOT NULL,
	"first_part" "retainer_first" DEFAULT 'days' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"paused_on" date,
	"pauses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_example" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "retainer_periods" ADD CONSTRAINT "retainer_periods_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retainer_periods" ADD CONSTRAINT "retainer_periods_retainer_id_retainers_id_fk" FOREIGN KEY ("retainer_id") REFERENCES "public"."retainers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retainer_periods" ADD CONSTRAINT "retainer_periods_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retainer_prices" ADD CONSTRAINT "retainer_prices_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retainer_prices" ADD CONSTRAINT "retainer_prices_retainer_id_retainers_id_fk" FOREIGN KEY ("retainer_id") REFERENCES "public"."retainers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retainer_prices" ADD CONSTRAINT "retainer_prices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retainers" ADD CONSTRAINT "retainers_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retainers" ADD CONSTRAINT "retainers_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retainers" ADD CONSTRAINT "retainers_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retainers" ADD CONSTRAINT "retainers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "retainer_periods_start_key" ON "retainer_periods" USING btree ("retainer_id","starts_on");--> statement-breakpoint
CREATE UNIQUE INDEX "retainer_periods_invoice_key" ON "retainer_periods" USING btree ("invoice_id") WHERE "retainer_periods"."invoice_id" is not null;--> statement-breakpoint
CREATE INDEX "retainer_periods_workspace_idx" ON "retainer_periods" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "retainer_prices_from_key" ON "retainer_prices" USING btree ("retainer_id","from_on");--> statement-breakpoint
CREATE INDEX "retainer_prices_workspace_idx" ON "retainer_prices" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "retainers_workspace_idx" ON "retainers" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "retainers_client_idx" ON "retainers" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "retainers_project_idx" ON "retainers" USING btree ("project_id");