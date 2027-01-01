import { commitmentsRouter } from './routers/commitments.ts';
import { dealsRouter } from './routers/deals.ts';
import { investorsRouter } from './routers/investors.ts';
import { exitsRouter } from './routers/exits.ts';
import { treasuryRouter } from './routers/treasury.ts';
import { isDemoLoaded, loadDemo } from './services/demo.ts';
import { createCallerFactory, procedure, router } from './trpc.ts';

export const appRouter = router({
  deals: dealsRouter,
  investors: investorsRouter,
  commitments: commitmentsRouter,
  treasury: treasuryRouter,
  exits: exitsRouter,
  demo: router({
    isLoaded: procedure.query(({ ctx }) => isDemoLoaded(ctx)),
    load: procedure.mutation(({ ctx }) => loadDemo(ctx)),
  }),
});
export type AppRouter = typeof appRouter;
export const createCaller = createCallerFactory(appRouter);
