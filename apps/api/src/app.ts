import { type FastifyTRPCPluginOptions, fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Ctx } from './context.ts';
import { registerDownloads } from './downloads.ts';
import { type AppRouter, appRouter } from './router.ts';

export function buildApp(ctx: Ctx, { logger = false } = {}): FastifyInstance {
  // Batched tRPC calls put every procedure name in one path segment.
  const app = Fastify({ logger, bodyLimit: 2 * 1024 * 1024, routerOptions: { maxParamLength: 5000 } });
  app.get('/health', () => ({ ok: true }));
  registerDownloads(app, ctx);
  app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: appRouter,
      createContext: () => ctx,
      onError: ({ error, path }) => {
        if (error.code === 'INTERNAL_SERVER_ERROR') app.log.error({ err: error, path }, 'Unhandled error');
      },
    } satisfies FastifyTRPCPluginOptions<AppRouter>['trpcOptions'],
  });
  return app;
}
