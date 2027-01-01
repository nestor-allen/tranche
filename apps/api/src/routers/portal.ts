import { detailsInput, ownCertificationInput, ownPledgeInput, signInput } from '../inputs.ts';
import * as commitments from '../services/commitments.ts';
import { listOpenDeals } from '../services/deals.ts';
import { listPayouts } from '../services/exits.ts';
import * as investors from '../services/investors.ts';
import { getDetails, saveDetails } from '../services/compliance.ts';
import { listInvestorReports } from '../services/reporting.ts';
import { investorProcedure, router } from '../trpc.ts';

/** Everything an investor can do. The investor always comes from the session, never from the request. */
export const portalRouter = router({
  me: investorProcedure.query(({ ctx }) => investors.getInvestor(ctx, ctx.investorId)),
  commitments: investorProcedure.query(({ ctx }) => commitments.listByInvestor(ctx, ctx.investorId)),
  payouts: investorProcedure.query(({ ctx }) => listPayouts(ctx, ctx.investorId)),
  /** Published reports only, newest first. */
  reports: investorProcedure.query(({ ctx }) => listInvestorReports(ctx, ctx.investorId)),
  openDeals: investorProcedure.query(({ ctx }) => listOpenDeals(ctx)),
  details: investorProcedure.query(({ ctx }) => getDetails(ctx, ctx.investorId)),
  saveDetails: investorProcedure.input(detailsInput).mutation(({ ctx, input }) => saveDetails(ctx, ctx.investorId, input)),
  submitKyc: investorProcedure.mutation(({ ctx }) => investors.submitKyc(ctx, ctx.investorId)),
  certify: investorProcedure.input(ownCertificationInput)
    .mutation(({ ctx, input }) => investors.certifyInvestor(ctx, { ...input, investorId: ctx.investorId })),
  pledge: investorProcedure.input(ownPledgeInput).mutation(({ ctx, input }) => commitments.pledge(ctx, { ...input, investorId: ctx.investorId })),
  sign: investorProcedure.input(signInput).mutation(async ({ ctx, input }) => {
    await commitments.assertOwner(ctx, input.id, ctx.investorId);
    return commitments.signCommitment(ctx, input.id, input.signedName);
  }),
});
