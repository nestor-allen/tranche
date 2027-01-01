import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/** Serves the built frontend. Unknown paths get the app, which does its own routing. */
export function registerWeb(app: FastifyInstance, root: string): void {
  app.addHook('onSend', async (_req, res) => {
    res.headers({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin' });
  });
  app.register(fastifyStatic, {
    root,
    wildcard: false,
    cacheControl: false,
    // Built assets have a hash in their name, so they never change.
    setHeaders: (res, path) => void res.header('cache-control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'),
  });
  app.setNotFoundHandler((req, res) =>
    req.method === 'GET' && !/^\/(trpc|files|assets)\//.test(req.url) ? res.sendFile('index.html') : res.code(404).type('text/plain').send('Not found'));
}
