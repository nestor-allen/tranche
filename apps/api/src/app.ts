import cookie from '@fastify/cookie';
import { type FastifyTRPCPluginOptions, fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import type { Executor } from '@tranche/db';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { Ctx, RequestCtx } from './context.ts';
import { registerDownloads } from './downloads.ts';
import { registerWeb } from './web.ts';
import { type AppRouter, appRouter } from './router.ts';
import { SESSION_DAYS, findSessionUser } from './services/auth.ts';

export const SESSION_COOKIE = 'tranche_session';

export interface AppOptions {
  logger?: boolean;
  /** Lets anyone use the demo accounts without a password. Never combine with real data. */
  demoMode?: boolean;
  /** Send the session cookie over HTTPS only. */
  secureCookies?: boolean;
  /** Chooses the database for each request. The public demo gives every visitor their own. */
  dbFor?: (req: FastifyRequest, res: FastifyReply) => Promise<Executor>;
  /** Folder with the built frontend, to serve it from here too. */
  webRoot?: string;
}

export function buildApp(baseCtx: Ctx, { logger = false, demoMode = false, secureCookies = false, dbFor, webRoot }: AppOptions = {}): FastifyInstance {
  // Batched tRPC calls put every procedure name in one path segment.
  // Forwarded addresses are believed only from a proxy on this machine, so rate limits see the real client.
  const app = Fastify({ logger, trustProxy: 'loopback', bodyLimit: 2 * 1024 * 1024, routerOptions: { maxParamLength: 5000 } });
  app.register(cookie);

  // SameSite=Lax keeps other sites from sending the cookie with a POST, and every change is a POST.
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/' } as const;
  const requestContext = async (req: FastifyRequest, res: FastifyReply): Promise<RequestCtx> => {
    const ctx: Ctx = dbFor ? { ...baseCtx, db: await dbFor(req, res) } : baseCtx;
    const sessionToken = req.cookies[SESSION_COOKIE] ?? null;
    return {
      ...ctx,
      demoMode,
      ip: req.ip,
      sessionToken,
      user: sessionToken ? await findSessionUser(ctx, sessionToken, demoMode) : null,
      setSessionCookie: (token) => {
        if (token) res.setCookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_DAYS * 86_400 });
        else res.clearCookie(SESSION_COOKIE, cookieOptions);
      },
    };
  };

  app.get('/health', () => ({ ok: true }));
  if (webRoot) registerWeb(app, webRoot);
  registerDownloads(app, requestContext);
  app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: appRouter,
      createContext: ({ req, res }) => requestContext(req, res),
      onError: ({ error, path }) => {
        if (error.code === 'INTERNAL_SERVER_ERROR') app.log.error({ err: error, path }, 'Unhandled error');
      },
    } satisfies FastifyTRPCPluginOptions<AppRouter>['trpcOptions'],
  });
  return app;
}
