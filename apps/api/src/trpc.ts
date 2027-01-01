import { initTRPC } from '@trpc/server';
import { ZodError } from 'zod';
import type { Ctx } from './context.ts';

const t = initTRPC.context<Ctx>().create({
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
export const procedure = t.procedure;
export const createCallerFactory = t.createCallerFactory;
