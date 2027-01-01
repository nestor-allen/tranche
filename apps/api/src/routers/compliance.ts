import { filingInput, id, issuerInput } from '../inputs.ts';
import * as compliance from '../services/compliance.ts';
import { adminProcedure, router } from '../trpc.ts';

export const complianceRouter = router({
  filings: adminProcedure.query(({ ctx }) => compliance.listFilings(ctx)),
  /** Takes a deal id. */
  filing: adminProcedure.input(id).query(({ ctx, input }) => compliance.getFiling(ctx, input.id)),
  saveIssuer: adminProcedure.input(issuerInput).mutation(({ ctx, input }) => compliance.saveIssuer(ctx, input)),
  recordFiling: adminProcedure.input(filingInput).mutation(({ ctx, input }) => compliance.recordFiling(ctx, input)),
});
