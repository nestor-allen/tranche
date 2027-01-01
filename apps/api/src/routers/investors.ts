import { z } from 'zod';
import { detailsInput, id, investorInput } from '../inputs.ts';
import { createSignInLink } from '../services/auth.ts';
import { getDetails, saveDetails } from '../services/compliance.ts';
import * as investors from '../services/investors.ts';
import { adminProcedure, router } from '../trpc.ts';

export const investorsRouter = router({
  list: adminProcedure.query(({ ctx }) => investors.listInvestors(ctx)),
  get: adminProcedure.input(id).query(({ ctx, input }) => investors.getInvestor(ctx, input.id)),
  create: adminProcedure.input(investorInput).mutation(({ ctx, input }) => investors.createInvestor(ctx, input)),
  setKycStatus: adminProcedure.input(z.object({ id: z.uuid(), status: z.enum(['PENDING', 'APPROVED', 'REJECTED']) }))
    .mutation(({ ctx, input }) => investors.setKycStatus(ctx, input.id, input.status)),
  details: adminProcedure.input(id).query(({ ctx, input }) => getDetails(ctx, input.id)),
  saveDetails: adminProcedure.input(detailsInput.extend({ id: z.uuid() })).mutation(({ ctx, input: { id: investorId, ...details } }) => saveDetails(ctx, investorId, details)),
  /** For investors an administrator added, and for forgotten passwords. */
  createSignInLink: adminProcedure.input(id).mutation(({ ctx, input }) => createSignInLink(ctx, input.id)),
});
