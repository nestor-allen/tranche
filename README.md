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

## Trying the treasury and exit features

1. Load the demo, open **Treasury**, and click **Import Sample Bank CSV**. The source file is `apps/api/samples/dirty-bank-statement.csv`; its dates and references are adjusted to match your demo.
2. Work through the review queue. The difference between the books and the bank should stay at $0.00.
3. Open **Northlight Robotics SPV LP** and choose **Model an exit**.

T5013 files are mock summaries, not CRA forms. They cover one share sale per partnership and use box numbers from the CRA T4068 guide (2025).

## Money rules

- Amounts are `Money` (whole cents, `decimal.js`) in TypeScript and `money_cad` (`NUMERIC(19,4)`, whole cents enforced) in Postgres. JavaScript numbers are rejected at runtime.
- Splits use the largest-remainder method, so parts always sum to the total.
- The ledger is double-entry and append-only. Postgres rejects unbalanced entries at commit.
