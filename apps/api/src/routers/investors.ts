import { z } from 'zod';
import { certificationInput, id, investorInput } from '../inputs.ts';
import * as investors from '../services/investors.ts';
import { procedure, router } from '../trpc.ts';

export const investorsRouter = router({
  list: procedure.query(({ ctx }) => investors.listInvestors(ctx)),
  get: procedure.input(id).query(({ ctx, input }) => investors.getInvestor(ctx, input.id)),
  create: procedure.input(investorInput).mutation(({ ctx, input }) => investors.createInvestor(ctx, input)),
  setKycStatus: procedure.input(z.object({ id: z.uuid(), status: z.enum(['PENDING', 'APPROVED', 'REJECTED']) }))
    .mutation(({ ctx, input }) => investors.setKycStatus(ctx, input.id, input.status)),
  certify: procedure.input(certificationInput).mutation(({ ctx, input }) => investors.certifyInvestor(ctx, input)),
});
