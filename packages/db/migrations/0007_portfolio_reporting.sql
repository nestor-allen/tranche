CREATE TYPE "public"."valuation_basis" AS ENUM('PRICED_ROUND', 'ESTIMATE', 'WRITE_DOWN');--> statement-breakpoint
CREATE TABLE "company_updates" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "company_updates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"deal_id" uuid NOT NULL,
	"period_end" date NOT NULL,
	"revenue" "money_cad" NOT NULL,
	"cash" "money_cad" NOT NULL,
	"monthly_burn" "money_cad" NOT NULL,
	"headcount" integer,
	"highlights" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_updates_quarter_end" CHECK ("company_updates"."period_end" = (date_trunc('quarter', "company_updates"."period_end"::timestamp) + interval '3 months - 1 day')::date),
	CONSTRAINT "company_updates_amounts" CHECK ("company_updates"."revenue" >= 0 AND "company_updates"."cash" >= 0 AND "company_updates"."monthly_burn" >= 0 AND "company_updates"."headcount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "investor_statements" (
	"period_end" date NOT NULL,
	"investor_id" uuid NOT NULL,
	"statement" jsonb NOT NULL,
	CONSTRAINT "investor_statements_period_end_investor_id_pk" PRIMARY KEY("period_end","investor_id")
);
--> statement-breakpoint
CREATE TABLE "report_periods" (
	"period_end" date PRIMARY KEY NOT NULL,
	"published_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "valuations" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "valuations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"deal_id" uuid NOT NULL,
	"as_of" date NOT NULL,
	"company_value" "money_cad" NOT NULL,
	"ownership_pct" numeric(9, 6) NOT NULL,
	"basis" "valuation_basis" NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "valuations_range" CHECK ("valuations"."company_value" >= 0 AND "valuations"."ownership_pct" > 0 AND "valuations"."ownership_pct" <= 1)
);
--> statement-breakpoint
ALTER TABLE "company_updates" ADD CONSTRAINT "company_updates_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investor_statements" ADD CONSTRAINT "investor_statements_period_end_report_periods_period_end_fk" FOREIGN KEY ("period_end") REFERENCES "public"."report_periods"("period_end") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investor_statements" ADD CONSTRAINT "investor_statements_investor_id_investors_id_fk" FOREIGN KEY ("investor_id") REFERENCES "public"."investors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "valuations" ADD CONSTRAINT "valuations_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "company_updates_deal_idx" ON "company_updates" USING btree ("deal_id","period_end");--> statement-breakpoint
CREATE INDEX "investor_statements_investor_idx" ON "investor_statements" USING btree ("investor_id");--> statement-breakpoint
CREATE INDEX "valuations_deal_idx" ON "valuations" USING btree ("deal_id","as_of");--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON valuations
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON company_updates
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON report_periods
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON investor_statements
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
