CREATE TYPE "public"."wompi_transaction_status" AS ENUM('created', 'pending', 'approved', 'declined', 'voided', 'error');--> statement-breakpoint
CREATE TABLE "payment_webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text DEFAULT 'wompi' NOT NULL,
	"event_id" text NOT NULL,
	"payload" jsonb,
	"signature_valid" boolean DEFAULT false NOT NULL,
	"processing_result" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "wompi_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"payment_id" uuid,
	"reference" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"currency" text DEFAULT 'COP' NOT NULL,
	"status" "wompi_transaction_status" DEFAULT 'created' NOT NULL,
	"wompi_transaction_id" text,
	"checkout_url" text,
	"status_message" text,
	"payload" jsonb,
	"created_by_user_id" text,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wompi_transactions_amount_positive" CHECK ("wompi_transactions"."amount_cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "gateway" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "checkout_reference" text;--> statement-breakpoint
ALTER TABLE "wompi_transactions" ADD CONSTRAINT "wompi_transactions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wompi_transactions" ADD CONSTRAINT "wompi_transactions_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wompi_transactions" ADD CONSTRAINT "wompi_transactions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wompi_transactions" ADD CONSTRAINT "wompi_transactions_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wompi_transactions" ADD CONSTRAINT "wompi_transactions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_webhook_events_provider_event_unique" ON "payment_webhook_events" USING btree ("provider","event_id");--> statement-breakpoint
CREATE INDEX "payment_webhook_events_received_idx" ON "payment_webhook_events" USING btree ("received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "wompi_transactions_org_reference_unique" ON "wompi_transactions" USING btree ("organization_id","reference");--> statement-breakpoint
CREATE UNIQUE INDEX "wompi_transactions_org_gateway_id_unique" ON "wompi_transactions" USING btree ("organization_id","wompi_transaction_id");--> statement-breakpoint
CREATE INDEX "wompi_transactions_org_invoice_idx" ON "wompi_transactions" USING btree ("organization_id","invoice_id");--> statement-breakpoint
CREATE INDEX "wompi_transactions_org_status_idx" ON "wompi_transactions" USING btree ("organization_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_org_gateway_tx_unique" ON "payments" USING btree ("organization_id","gateway_transaction_id");