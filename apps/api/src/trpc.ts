import { TRPCError, initTRPC } from '@trpc/server';
import { ZodError } from 'zod';
import type { RequestCtx } from './context.ts';

const t = initTRPC.context<RequestCtx>().create({
  isDev: false, // never send stack traces to the browser
  errorFormatter({ shape, error }) {
    if (error.cause instanceof ZodError) {
      const { issues } = error.cause;
      return {
        ...shape,
        message: issues[0]?.message ?? 'Invalid input',
        data: { ...shape.data, fields: Object.fromEntries(issues.map((i) => [i.path.join('.'), i.message])) },
      };
    }
    // Driver errors carry SQL and parameters; those belong in the server log only.
    if (error.code === 'INTERNAL_SERVER_ERROR') return { ...shape, message: 'Something went wrong on the server' };
    return shape;
  },
});

export const router = t.router;
/** Anyone, signed in or not. Everything else must use one of the procedures below. */
export const publicProcedure = t.procedure;

const unauthorized = () => new TRPCError({ code: 'UNAUTHORIZED', message: 'Sign in to continue' });
const forbidden = () => new TRPCError({ code: 'FORBIDDEN', message: 'Your account cannot do that' });

export const adminProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.user) throw unauthorized();
  if (ctx.user.role !== 'ADMIN') throw forbidden();
  return next();
});

export const investorProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.user) throw unauthorized();
  if (ctx.user.role !== 'INVESTOR' || !ctx.user.investorId) throw forbidden();
  return next({ ctx: { investorId: ctx.user.investorId } });
});

const requireDemoMode = t.middleware(({ ctx, next }) => {
  if (!ctx.demoMode) throw new TRPCError({ code: 'NOT_FOUND', message: 'Demo mode is off' });
  return next();
});
export const demoProcedure = t.procedure.use(requireDemoMode);
export const demoAdminProcedure = adminProcedure.use(requireDemoMode);
export const createCallerFactory = t.createCallerFactory;
