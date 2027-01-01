import { allocationInput, cancelInput, id, paymentInput, refundInput } from '../inputs.ts';
import * as commitments from '../services/commitments.ts';
import { adminProcedure, router } from '../trpc.ts';

export const commitmentsRouter = router({
  byDeal: adminProcedure.input(id).query(({ ctx, input }) => commitments.listByDeal(ctx, input.id)),
  byInvestor: adminProcedure.input(id).query(({ ctx, input }) => commitments.listByInvestor(ctx, input.id)),
  history: adminProcedure.input(id).query(({ ctx, input }) => commitments.getHistory(ctx, input.id)),
  allocateDeal: adminProcedure.input(id).mutation(({ ctx, input }) => commitments.allocatePledges(ctx, input.id)),
  setAllocation: adminProcedure.input(allocationInput).mutation(({ ctx, input }) => commitments.setAllocation(ctx, input.id, input.amount)),
  recordPayment: adminProcedure.input(paymentInput).mutation(({ ctx, input }) => commitments.recordPayment(ctx, input)),
  refund: adminProcedure.input(refundInput).mutation(({ ctx, input }) => commitments.recordRefund(ctx, input)),
  cancel: adminProcedure.input(cancelInput).mutation(({ ctx, input }) => commitments.cancelCommitment(ctx, input.id, input.reason)),
});
