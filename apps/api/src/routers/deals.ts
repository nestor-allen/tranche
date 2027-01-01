import { z } from 'zod';
import { dealInput, id } from '../inputs.ts';
import * as deals from '../services/deals.ts';
import { procedure, router } from '../trpc.ts';

export const dealsRouter = router({
  list: procedure.query(({ ctx }) => deals.listDeals(ctx)),
  get: procedure.input(id).query(({ ctx, input }) => deals.getDeal(ctx, input.id)),
  create: procedure.input(dealInput).mutation(({ ctx, input }) => deals.createDeal(ctx, input)),
  update: procedure.input(z.object({ id: z.uuid(), deal: dealInput }))
    .mutation(({ ctx, input }) => deals.updateDeal(ctx, input.id, input.deal)),
  open: procedure.input(id).mutation(({ ctx, input }) => deals.openDeal(ctx, input.id)),
  close: procedure.input(id).mutation(({ ctx, input }) => deals.closeDeal(ctx, input.id)),
  cancel: procedure.input(id).mutation(({ ctx, input }) => deals.cancelDeal(ctx, input.id)),
});
