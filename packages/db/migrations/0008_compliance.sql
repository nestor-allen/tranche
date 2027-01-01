CREATE TABLE "distribution_filings" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "distribution_filings_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"deal_id" uuid NOT NULL,
	"filed_on" date NOT NULL,
	"reference" text NOT NULL,
	"report" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "investor_details" (
	"investor_id" uuid PRIMARY KEY NOT NULL,
	"family_name" text,
	"given_name" text,
	"other_names" text,
	"street" text NOT NULL,
	"municipality" text NOT NULL,
	"postal_code" text NOT NULL,
	"phone" text NOT NULL,
	"is_registrant" boolean NOT NULL,
	"is_insider" boolean NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "investor_details_names" CHECK (("investor_details"."family_name" IS NULL) = ("investor_details"."given_name" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "head_office" char(2);--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "unit_price" "money_cad";--> statement-breakpoint
ALTER TABLE "distribution_filings" ADD CONSTRAINT "distribution_filings_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investor_details" ADD CONSTRAINT "investor_details_investor_id_investors_id_fk" FOREIGN KEY ("investor_id") REFERENCES "public"."investors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "distribution_filings_deal_idx" ON "distribution_filings" USING btree ("deal_id");--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_unit_price" CHECK ("deals"."unit_price" > 0);--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON distribution_filings
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
