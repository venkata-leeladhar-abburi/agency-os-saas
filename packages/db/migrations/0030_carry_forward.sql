CREATE TYPE "public"."billing_due_kind" AS ENUM('signing', 'phase', 'date');--> statement-breakpoint
CREATE TABLE "billing_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"label" text NOT NULL,
	"percent_bp" integer NOT NULL,
	"due_kind" "billing_due_kind" NOT NULL,
	"phase_name" text,
	"phase_id" uuid,
	"due_on" date,
	"currency" char(3) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"lines" jsonb NOT NULL,
	"invoice_id" uuid,
	"is_example" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "payment_schedule" jsonb;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "quote_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "scope" jsonb;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "phase_id" uuid;--> statement-breakpoint
ALTER TABLE "billing_items" ADD CONSTRAINT "billing_items_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_items" ADD CONSTRAINT "billing_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_items" ADD CONSTRAINT "billing_items_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_items" ADD CONSTRAINT "billing_items_phase_id_phases_id_fk" FOREIGN KEY ("phase_id") REFERENCES "public"."phases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_items" ADD CONSTRAINT "billing_items_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_items_position_key" ON "billing_items" USING btree ("project_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_items_invoice_key" ON "billing_items" USING btree ("invoice_id") WHERE "billing_items"."invoice_id" is not null;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_phase_id_phases_id_fk" FOREIGN KEY ("phase_id") REFERENCES "public"."phases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "projects_quote_key" ON "projects" USING btree ("quote_id") WHERE "projects"."quote_id" is not null and "projects"."deleted_at" is null;