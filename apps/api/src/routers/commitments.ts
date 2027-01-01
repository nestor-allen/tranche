import { allocationInput, cancelInput, id, paymentInput, pledgeInput, refundInput, signInput } from '../inputs.ts';
import * as commitments from '../services/commitments.ts';
import { procedure, router } from '../trpc.ts';

export const commitmentsRouter = router({
  byDeal: procedure.input(id).query(({ ctx, input }) => commitments.listByDeal(ctx, input.id)),
  byInvestor: procedure.input(id).query(({ ctx, input }) => commitments.listByInvestor(ctx, input.id)),
  history: procedure.input(id).query(({ ctx, input }) => commitments.getHistory(ctx, input.id)),
  pledge: procedure.input(pledgeInput).mutation(({ ctx, input }) => commitments.pledge(ctx, input)),
  allocateDeal: procedure.input(id).mutation(({ ctx, input }) => commitments.allocatePledges(ctx, input.id)),
  setAllocation: procedure.input(allocationInput).mutation(({ ctx, input }) => commitments.setAllocation(ctx, input.id, input.amount)),
  sign: procedure.input(signInput).mutation(({ ctx, input }) => commitments.signCommitment(ctx, input.id, input.signedName)),
  recordPayment: procedure.input(paymentInput).mutation(({ ctx, input }) => commitments.recordPayment(ctx, input)),
  refund: procedure.input(refundInput).mutation(({ ctx, input }) => commitments.recordRefund(ctx, input)),
  cancel: procedure.input(cancelInput).mutation(({ ctx, input }) => commitments.cancelCommitment(ctx, input.id, input.reason)),
});
