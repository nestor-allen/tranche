import { assignInput, statementInput, transactionId } from '../inputs.ts';
import { SAMPLE_FILENAME, buildSampleStatement } from '../services/sample.ts';
import * as treasury from '../services/treasury.ts';
import { procedure, router } from '../trpc.ts';

export const treasuryRouter = router({
  summary: procedure.query(({ ctx }) => treasury.getSummary(ctx)),
  transactions: procedure.query(({ ctx }) => treasury.listTransactions(ctx)),
  imports: procedure.query(({ ctx }) => treasury.listImports(ctx)),
  assignable: procedure.query(({ ctx }) => treasury.assignableCommitments(ctx)),
  importStatement: procedure.input(statementInput).mutation(({ ctx, input }) => treasury.importStatement(ctx, input)),
  importSample: procedure.mutation(async ({ ctx }) =>
    treasury.importStatement(ctx, { filename: SAMPLE_FILENAME, csv: await buildSampleStatement(ctx) })),
  assign: procedure.input(assignInput).mutation(({ ctx, input }) => treasury.assignTransaction(ctx, input)),
  confirmDuplicate: procedure.input(transactionId).mutation(({ ctx, input }) => treasury.confirmDuplicate(ctx, input.transactionId)),
  bookExpense: procedure.input(transactionId).mutation(({ ctx, input }) => treasury.bookExpense(ctx, input.transactionId)),
});
