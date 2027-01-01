import { z } from 'zod';
import { dealInput, id } from '../inputs.ts';
import * as deals from '../services/deals.ts';
import { adminProcedure, router } from '../trpc.ts';

export const dealsRouter = router({
  list: adminProcedure.query(({ ctx }) => deals.listDeals(ctx)),
  get: adminProcedure.input(id).query(({ ctx, input }) => deals.getDeal(ctx, input.id)),
  create: adminProcedure.input(dealInput).mutation(({ ctx, input }) => deals.createDeal(ctx, input)),
  update: adminProcedure.input(z.object({ id: z.uuid(), deal: dealInput }))
    .mutation(({ ctx, input }) => deals.updateDeal(ctx, input.id, input.deal)),
  open: adminProcedure.input(id).mutation(({ ctx, input }) => deals.openDeal(ctx, input.id)),
  close: adminProcedure.input(id).mutation(({ ctx, input }) => deals.closeDeal(ctx, input.id)),
  cancel: adminProcedure.input(id).mutation(({ ctx, input }) => deals.cancelDeal(ctx, input.id)),
});
