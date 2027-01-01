import { z } from 'zod';
import { RateLimit } from '../auth/rateLimit.ts';
import { acceptLinkInput, registerInput, signInInput } from '../inputs.ts';
import * as auth from '../services/auth.ts';
import { demoProcedure, publicProcedure, router } from '../trpc.ts';

const WINDOW_MS = 15 * 60_000;
const perAccount = new RateLimit(10, WINDOW_MS);
const perAddress = new RateLimit(100, WINDOW_MS);

export const authRouter = router({
  session: publicProcedure.query(({ ctx }) => ({
    user: ctx.user && { email: ctx.user.email, role: ctx.user.role },
    demoMode: ctx.demoMode,
  })),
  signIn: publicProcedure.input(signInInput).mutation(async ({ ctx, input }) => {
    const now = ctx.now().getTime();
    const key = `${ctx.ip}|${input.email}`;
    perAddress.hit(ctx.ip, now);
    perAccount.hit(key, now);
    ctx.setSessionCookie(await auth.signIn(ctx, input.email, input.password));
    perAccount.clear(key);
  }),
  register: publicProcedure.input(registerInput).mutation(async ({ ctx, input }) => {
    perAddress.hit(ctx.ip, ctx.now().getTime());
    ctx.setSessionCookie(await auth.register(ctx, input));
  }),
  acceptLink: publicProcedure.input(acceptLinkInput).mutation(async ({ ctx, input }) => {
    perAddress.hit(ctx.ip, ctx.now().getTime());
    ctx.setSessionCookie(await auth.acceptSignInLink(ctx, input.token, input.password));
  }),
  signOut: publicProcedure.mutation(async ({ ctx }) => {
    if (ctx.sessionToken) await auth.endSession(ctx, ctx.sessionToken);
    ctx.setSessionCookie(null);
  }),
  demoInvestors: demoProcedure.query(({ ctx }) => auth.listDemoInvestors(ctx)),
  demoSignIn: demoProcedure.input(z.object({ investorId: z.uuid().nullable() })).mutation(async ({ ctx, input }) => {
    ctx.setSessionCookie(await auth.signInToDemo(ctx, input.investorId));
  }),
});
