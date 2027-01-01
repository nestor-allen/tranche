import { authRouter } from './routers/auth.ts';
import { commitmentsRouter } from './routers/commitments.ts';
import { complianceRouter } from './routers/compliance.ts';
import { dealsRouter } from './routers/deals.ts';
import { investorsRouter } from './routers/investors.ts';
import { exitsRouter } from './routers/exits.ts';
import { portalRouter } from './routers/portal.ts';
import { reportingRouter } from './routers/reporting.ts';
import { treasuryRouter } from './routers/treasury.ts';
import { isDemoLoaded, loadDemo } from './services/demo.ts';
import { createCallerFactory, demoAdminProcedure, router } from './trpc.ts';

export const appRouter = router({
  auth: authRouter,
  portal: portalRouter,
  reporting: reportingRouter,
  compliance: complianceRouter,
  deals: dealsRouter,
  investors: investorsRouter,
  commitments: commitmentsRouter,
  treasury: treasuryRouter,
  exits: exitsRouter,
  demo: router({
    isLoaded: demoAdminProcedure.query(({ ctx }) => isDemoLoaded(ctx)),
    load: demoAdminProcedure.mutation(({ ctx }) => loadDemo(ctx)),
  }),
});
export type AppRouter = typeof appRouter;
export const createCaller = createCallerFactory(appRouter);
