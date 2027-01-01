# tranche

Canadian angel syndicate and fund administration platform (portfolio project, not legal or tax advice).

- `packages/engine`: pure TypeScript financial engine. Its only runtime dependency is `decimal.js`.
- `packages/db`: Drizzle schema, migrations and Postgres triggers.
- `apps/api`: Fastify + tRPC. Routers validate input; services own transactions and call the engine for all math.
- `apps/web`: React + Vite + Tailwind. Syndicate admin at `/deals` and `/investors`, investor portal at `/invest`.

## Setup

Requires Node 22.18+ and Docker.

```sh
npm install
npm run db:up        # Postgres 16 on localhost:5433
npm run db:migrate
npm run dev          # http://localhost:5173, then click "Load Demo Syndicate"
npm test             # db tests create and drop their own database
npm run typecheck
```

`npm run test:engine` needs no database.

There is no login yet: anyone who can reach the app can act as the admin or any investor. The API listens on localhost only.

## Money rules

- Amounts are `Money` (whole cents, `decimal.js`) in TypeScript and `money_cad` (`NUMERIC(19,4)`, whole cents enforced) in Postgres. JavaScript numbers are rejected at runtime.
- Splits use the largest-remainder method, so parts always sum to the total.
- The ledger is double-entry and append-only. Postgres rejects unbalanced entries at commit.
