import { assignInput, statementInput, transactionId } from '../inputs.ts';
import { SAMPLE_FILENAME, buildSampleStatement } from '../services/sample.ts';
import * as treasury from '../services/treasury.ts';
import { adminProcedure, demoAdminProcedure, router } from '../trpc.ts';

export const treasuryRouter = router({
  summary: adminProcedure.query(({ ctx }) => treasury.getSummary(ctx)),
  transactions: adminProcedure.query(({ ctx }) => treasury.listTransactions(ctx)),
  imports: adminProcedure.query(({ ctx }) => treasury.listImports(ctx)),
  assignable: adminProcedure.query(({ ctx }) => treasury.assignableCommitments(ctx)),
  importStatement: adminProcedure.input(statementInput).mutation(({ ctx, input }) => treasury.importStatement(ctx, input)),
  importSample: demoAdminProcedure.mutation(async ({ ctx }) =>
    treasury.importStatement(ctx, { filename: SAMPLE_FILENAME, csv: await buildSampleStatement(ctx) })),
  assign: adminProcedure.input(assignInput).mutation(({ ctx, input }) => treasury.assignTransaction(ctx, input)),
  confirmDuplicate: adminProcedure.input(transactionId).mutation(({ ctx, input }) => treasury.confirmDuplicate(ctx, input.transactionId)),
  bookExpense: adminProcedure.input(transactionId).mutation(({ ctx, input }) => treasury.bookExpense(ctx, input.transactionId)),
});
