CREATE TYPE "public"."investor_type" AS ENUM('INDIVIDUAL', 'CORPORATION', 'TRUST');--> statement-breakpoint
CREATE TYPE "public"."kyc_status" AS ENUM('NOT_STARTED', 'PENDING', 'APPROVED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."commitment_status" AS ENUM('PLEDGED', 'SIGNED', 'FUNDED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."deal_status" AS ENUM('DRAFT', 'OPEN', 'CLOSED', 'EXITED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."fee_type" AS ENUM('NONE', 'FLAT', 'PERCENT');--> statement-breakpoint
CREATE TYPE "public"."pref_method" AS ENUM('SIMPLE', 'COMPOUND_ANNUAL');--> statement-breakpoint
CREATE TYPE "public"."recon_status" AS ENUM('UNMATCHED', 'NEEDS_REVIEW', 'MATCHED', 'IGNORED');--> statement-breakpoint
CREATE TYPE "public"."distribution_status" AS ENUM('DRAFT', 'FINAL', 'PAID');--> statement-breakpoint
CREATE TYPE "public"."waterfall_tier" AS ENUM('RETURN_OF_CAPITAL', 'PREFERRED_RETURN', 'GP_CATCH_UP', 'RESIDUAL_LP', 'CARRIED_INTEREST');--> statement-breakpoint
CREATE TYPE "public"."ledger_account" AS ENUM('CASH', 'SUBSCRIPTION_DEPOSITS', 'LP_CAPITAL', 'FEE_INCOME', 'REFUNDS_PAYABLE', 'UNAPPLIED_CASH', 'INVESTMENT', 'REALIZED_GAIN', 'DISTRIBUTIONS_PAYABLE', 'EXPENSES');--> statement-breakpoint
CREATE TABLE "accreditation_certifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"investor_id" uuid NOT NULL,
	"category" text NOT NULL,
	"risk_ack_signed" boolean NOT NULL,
	"signed_name" text NOT NULL,
	"certified_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "investors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" "investor_type" NOT NULL,
	"legal_name" text NOT NULL,
	"email" text NOT NULL,
	"province" char(2) NOT NULL,
	"kyc_status" "kyc_status" DEFAULT 'NOT_STARTED' NOT NULL,
	"kyc_updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investors_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "commitment_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "commitment_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"commitment_id" uuid NOT NULL,
	"from_status" "commitment_status",
	"to_status" "commitment_status" NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commitments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deal_id" uuid NOT NULL,
	"investor_id" uuid NOT NULL,
	"certification_id" uuid,
	"status" "commitment_status" DEFAULT 'PLEDGED' NOT NULL,
	"pledged_amount" "money_cad" NOT NULL,
	"allocated_amount" "money_cad",
	"fee_amount" "money_cad",
	"amount_due" "money_cad" GENERATED ALWAYS AS (allocated_amount + fee_amount) STORED,
	"payment_reference" text NOT NULL,
	"signed_at" timestamp with time zone,
	"funded_at" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commitments_payment_reference_unique" UNIQUE("payment_reference"),
	CONSTRAINT "commitments_amounts" CHECK ("commitments"."pledged_amount" > 0 AND "commitments"."allocated_amount" >= 0 AND "commitments"."fee_amount" >= 0),
	CONSTRAINT "commitments_signed_complete" CHECK ("commitments"."status" NOT IN ('SIGNED', 'FUNDED') OR ("commitments"."signed_at" IS NOT NULL AND "commitments"."certification_id" IS NOT NULL AND "commitments"."allocated_amount" IS NOT NULL AND "commitments"."fee_amount" IS NOT NULL)),
	CONSTRAINT "commitments_funded_complete" CHECK ("commitments"."status" <> 'FUNDED' OR "commitments"."funded_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "deals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"company_name" text NOT NULL,
	"status" "deal_status" DEFAULT 'DRAFT' NOT NULL,
	"target_amount" "money_cad" NOT NULL,
	"min_commitment" "money_cad" NOT NULL,
	"ownership_pct" numeric(9, 6),
	"fee_type" "fee_type" DEFAULT 'NONE' NOT NULL,
	"fee_flat" "money_cad",
	"fee_rate" numeric(9, 6),
	"fee_years" smallint DEFAULT 1 NOT NULL,
	"pref_rate" numeric(9, 6) DEFAULT 0 NOT NULL,
	"pref_method" "pref_method" DEFAULT 'SIMPLE' NOT NULL,
	"carry_rate" numeric(9, 6) DEFAULT 0.20 NOT NULL,
	"catch_up_rate" numeric(9, 6) DEFAULT 0 NOT NULL,
	"closing_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deals_amounts_positive" CHECK ("deals"."target_amount" > 0 AND "deals"."min_commitment" > 0),
	CONSTRAINT "deals_ownership_range" CHECK ("deals"."ownership_pct" > 0 AND "deals"."ownership_pct" <= 1),
	CONSTRAINT "deals_fee_flat" CHECK (("deals"."fee_type" = 'FLAT') = ("deals"."fee_flat" IS NOT NULL) AND "deals"."fee_flat" >= 0),
	CONSTRAINT "deals_fee_rate" CHECK (("deals"."fee_type" = 'PERCENT') = ("deals"."fee_rate" IS NOT NULL) AND "deals"."fee_rate" >= 0),
	CONSTRAINT "deals_fee_years" CHECK ("deals"."fee_years" >= 1),
	CONSTRAINT "deals_pref_rate" CHECK ("deals"."pref_rate" >= 0),
	CONSTRAINT "deals_carry_rate" CHECK ("deals"."carry_rate" BETWEEN 0 AND 1),
	CONSTRAINT "deals_catch_up_rate" CHECK ("deals"."catch_up_rate" = 0 OR ("deals"."catch_up_rate" > "deals"."carry_rate" AND "deals"."catch_up_rate" <= 1))
);
--> statement-breakpoint
CREATE TABLE "bank_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"filename" text NOT NULL,
	"file_sha256" text NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_imports_file_sha256_unique" UNIQUE("file_sha256")
);
--> statement-breakpoint
CREATE TABLE "bank_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"import_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"posted_on" date NOT NULL,
	"amount" "money_cad" NOT NULL,
	"description" text NOT NULL,
	"status" "recon_status" DEFAULT 'UNMATCHED' NOT NULL,
	CONSTRAINT "bank_transactions_fingerprint_unique" UNIQUE("fingerprint"),
	CONSTRAINT "bank_transactions_nonzero" CHECK ("bank_transactions"."amount" <> 0)
);
--> statement-breakpoint
CREATE TABLE "reconciliation_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bank_transaction_id" uuid NOT NULL,
	"commitment_id" uuid NOT NULL,
	"amount" "money_cad" NOT NULL,
	"matched_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "one_match_per_commitment" UNIQUE("bank_transaction_id","commitment_id"),
	CONSTRAINT "reconciliation_matches_positive" CHECK ("reconciliation_matches"."amount" > 0),
	CONSTRAINT "reconciliation_matches_matched_by" CHECK ("reconciliation_matches"."matched_by" IN ('REFERENCE', 'NAME_AMOUNT', 'MANUAL'))
);
--> statement-breakpoint
CREATE TABLE "distribution_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"distribution_id" uuid NOT NULL,
	"commitment_id" uuid,
	"tier" "waterfall_tier" NOT NULL,
	"amount" "money_cad" NOT NULL,
	CONSTRAINT "one_allocation_per_tier" UNIQUE NULLS NOT DISTINCT("distribution_id","commitment_id","tier"),
	CONSTRAINT "distribution_allocations_nonnegative" CHECK ("distribution_allocations"."amount" >= 0),
	CONSTRAINT "distribution_allocations_gp_tiers" CHECK (("distribution_allocations"."commitment_id" IS NULL) = ("distribution_allocations"."tier" IN ('GP_CATCH_UP', 'CARRIED_INTEREST')))
);
--> statement-breakpoint
CREATE TABLE "distributions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deal_id" uuid NOT NULL,
	"status" "distribution_status" DEFAULT 'DRAFT' NOT NULL,
	"event_date" date NOT NULL,
	"exit_valuation" "money_cad" NOT NULL,
	"ownership_pct" numeric(9, 6) NOT NULL,
	"gross_proceeds" "money_cad" NOT NULL,
	"expenses" "money_cad" DEFAULT 0 NOT NULL,
	"net_proceeds" "money_cad" GENERATED ALWAYS AS (gross_proceeds - expenses) STORED,
	"terms_snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "distributions_ownership_range" CHECK ("distributions"."ownership_pct" > 0 AND "distributions"."ownership_pct" <= 1),
	CONSTRAINT "distributions_amounts" CHECK ("distributions"."exit_valuation" >= 0 AND "distributions"."expenses" >= 0 AND "distributions"."expenses" <= "distributions"."gross_proceeds")
);
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deal_id" uuid,
	"effective_on" date NOT NULL,
	"memo" text NOT NULL,
	"bank_transaction_id" uuid,
	"distribution_id" uuid,
	"reverses_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entries_reverses_id_unique" UNIQUE("reverses_id")
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ledger_entries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"journal_entry_id" uuid NOT NULL,
	"account" "ledger_account" NOT NULL,
	"commitment_id" uuid,
	"amount" "money_cad" NOT NULL,
	CONSTRAINT "ledger_entries_nonzero" CHECK ("ledger_entries"."amount" <> 0)
);
--> statement-breakpoint
ALTER TABLE "accreditation_certifications" ADD CONSTRAINT "accreditation_certifications_investor_id_investors_id_fk" FOREIGN KEY ("investor_id") REFERENCES "public"."investors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitment_events" ADD CONSTRAINT "commitment_events_commitment_id_commitments_id_fk" FOREIGN KEY ("commitment_id") REFERENCES "public"."commitments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_investor_id_investors_id_fk" FOREIGN KEY ("investor_id") REFERENCES "public"."investors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_certification_id_accreditation_certifications_id_fk" FOREIGN KEY ("certification_id") REFERENCES "public"."accreditation_certifications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_import_id_bank_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."bank_imports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_matches" ADD CONSTRAINT "reconciliation_matches_bank_transaction_id_bank_transactions_id_fk" FOREIGN KEY ("bank_transaction_id") REFERENCES "public"."bank_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_matches" ADD CONSTRAINT "reconciliation_matches_commitment_id_commitments_id_fk" FOREIGN KEY ("commitment_id") REFERENCES "public"."commitments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distribution_allocations" ADD CONSTRAINT "distribution_allocations_distribution_id_distributions_id_fk" FOREIGN KEY ("distribution_id") REFERENCES "public"."distributions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distribution_allocations" ADD CONSTRAINT "distribution_allocations_commitment_id_commitments_id_fk" FOREIGN KEY ("commitment_id") REFERENCES "public"."commitments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distributions" ADD CONSTRAINT "distributions_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_bank_transaction_id_bank_transactions_id_fk" FOREIGN KEY ("bank_transaction_id") REFERENCES "public"."bank_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_distribution_id_distributions_id_fk" FOREIGN KEY ("distribution_id") REFERENCES "public"."distributions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reverses_id_journal_entries_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_commitment_id_commitments_id_fk" FOREIGN KEY ("commitment_id") REFERENCES "public"."commitments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "certifications_investor_idx" ON "accreditation_certifications" USING btree ("investor_id");--> statement-breakpoint
CREATE INDEX "commitment_events_commitment_idx" ON "commitment_events" USING btree ("commitment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "one_live_commitment" ON "commitments" USING btree ("deal_id","investor_id") WHERE "commitments"."status" <> 'CANCELLED';--> statement-breakpoint
CREATE INDEX "commitments_investor_idx" ON "commitments" USING btree ("investor_id");--> statement-breakpoint
CREATE INDEX "bank_transactions_import_idx" ON "bank_transactions" USING btree ("import_id");--> statement-breakpoint
CREATE INDEX "reconciliation_matches_commitment_idx" ON "reconciliation_matches" USING btree ("commitment_id");--> statement-breakpoint
CREATE INDEX "distributions_deal_idx" ON "distributions" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "journal_entries_deal_idx" ON "journal_entries" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "journal_entries_bank_transaction_idx" ON "journal_entries" USING btree ("bank_transaction_id");--> statement-breakpoint
CREATE INDEX "ledger_entries_journal_idx" ON "ledger_entries" USING btree ("journal_entry_id");--> statement-breakpoint
CREATE INDEX "ledger_entries_commitment_idx" ON "ledger_entries" USING btree ("commitment_id","account");