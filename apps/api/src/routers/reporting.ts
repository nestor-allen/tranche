import { companyUpdateInput, id, periodInput, valuationInput } from '../inputs.ts';
import * as reporting from '../services/reporting.ts';
import { adminProcedure, router } from '../trpc.ts';

export const reportingRouter = router({
  portfolio: adminProcedure.query(({ ctx }) => reporting.getPortfolio(ctx)),
  /** Takes a deal id. */
  history: adminProcedure.input(id).query(({ ctx, input }) => reporting.getHistory(ctx, input.id)),
  addValuation: adminProcedure.input(valuationInput).mutation(({ ctx, input }) => reporting.addValuation(ctx, input)),
  addUpdate: adminProcedure.input(companyUpdateInput).mutation(({ ctx, input }) => reporting.addCompanyUpdate(ctx, input)),
  periods: adminProcedure.query(({ ctx }) => reporting.listPeriods(ctx)),
  report: adminProcedure.input(periodInput).query(({ ctx, input }) => reporting.getReport(ctx, input.periodEnd)),
  publish: adminProcedure.input(periodInput).mutation(({ ctx, input }) => reporting.publishReport(ctx, input.periodEnd)),
});
