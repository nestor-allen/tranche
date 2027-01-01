import { deployInput, exitInput, id, payoutInput } from '../inputs.ts';
import * as exits from '../services/exits.ts';
import { adminProcedure, router } from '../trpc.ts';

export const exitsRouter = router({
  byDeal: adminProcedure.input(id).query(({ ctx, input }) => exits.getExit(ctx, input.id)),
  byInvestor: adminProcedure.input(id).query(({ ctx, input }) => exits.listPayouts(ctx, input.id)),
  deploy: adminProcedure.input(deployInput).mutation(({ ctx, input }) => exits.deployCapital(ctx, input)),
  finalize: adminProcedure.input(exitInput).mutation(({ ctx, input }) => exits.finalizeExit(ctx, input)),
  pay: adminProcedure.input(payoutInput).mutation(({ ctx, input }) => exits.payDistribution(ctx, input)),
});
