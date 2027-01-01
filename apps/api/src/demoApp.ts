import type { FastifyInstance } from 'fastify';
import { type AppOptions, buildApp } from './app.ts';
import type { DemoDatabases } from './demoDatabases.ts';

export const VISITOR_COOKIE = 'tranche_visitor';

/** The app as a public demo, with a private database for each visitor. */
export function buildDemoApp(databases: DemoDatabases, now: () => Date, options: Omit<AppOptions, 'demoMode' | 'dbFor'> = {}): FastifyInstance {
  return buildApp({ db: databases.lobby, now }, {
    ...options,
    demoMode: true,
    async dbFor(req, res) {
      const token = req.cookies[VISITOR_COOKIE];
      const own = token ? await databases.find(token) : null;
      if (own) return own;
      // Only POST can change data. Looking at the sign-in page, as crawlers do, does not earn a database.
      if (req.method !== 'POST') return databases.lobby;
      const visitor = await databases.create();
      res.setCookie(VISITOR_COOKIE, visitor.token, { httpOnly: true, sameSite: 'lax', secure: options.secureCookies ?? false, path: '/' });
      return visitor.db;
    },
  });
}
