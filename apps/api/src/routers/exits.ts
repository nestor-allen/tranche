import { deployInput, exitInput, id, payoutInput } from '../inputs.ts';
import * as exits from '../services/exits.ts';
import { procedure, router } from '../trpc.ts';

export const exitsRouter = router({
  byDeal: procedure.input(id).query(({ ctx, input }) => exits.getExit(ctx, input.id)),
  byInvestor: procedure.input(id).query(({ ctx, input }) => exits.listPayouts(ctx, input.id)),
  deploy: procedure.input(deployInput).mutation(({ ctx, input }) => exits.deployCapital(ctx, input)),
  finalize: procedure.input(exitInput).mutation(({ ctx, input }) => exits.finalizeExit(ctx, input)),
  pay: procedure.input(payoutInput).mutation(({ ctx, input }) => exits.payDistribution(ctx, input)),
});
