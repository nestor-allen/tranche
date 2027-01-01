ALTER TYPE "public"."recon_status" ADD VALUE 'DUPLICATE';--> statement-breakpoint
ALTER TABLE "reconciliation_matches" DROP CONSTRAINT "reconciliation_matches_positive";--> statement-breakpoint
ALTER TABLE "bank_imports" ADD COLUMN "summary" jsonb;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "match_key" text;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "duplicate_of_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "review_reason" text;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "suggested_commitment_ids" uuid[];--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "suggested_duplicate_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_duplicate_of_id_bank_transactions_id_fk" FOREIGN KEY ("duplicate_of_id") REFERENCES "public"."bank_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_suggested_duplicate_id_bank_transactions_id_fk" FOREIGN KEY ("suggested_duplicate_id") REFERENCES "public"."bank_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_exit_per_deal" ON "distributions" USING btree ("deal_id") WHERE "distributions"."status" <> 'DRAFT';--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_duplicate_of_id_unique" UNIQUE("duplicate_of_id");--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_duplicate" CHECK (("bank_transactions"."status"::text = 'DUPLICATE') = ("bank_transactions"."duplicate_of_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_duplicate_source" CHECK ("bank_transactions"."duplicate_of_id" IS NULL OR "bank_transactions"."match_key" IS NULL);--> statement-breakpoint
ALTER TABLE "reconciliation_matches" ADD CONSTRAINT "reconciliation_matches_nonzero" CHECK ("reconciliation_matches"."amount" <> 0);