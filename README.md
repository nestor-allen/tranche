# Tranche

Angel syndicate and fund administration for Canadian private deals, from investor onboarding to tax summaries. Every financial calculation reconciles to the cent, and PostgreSQL enforces that independently of the application code.

**[Try the live demo](https://tranche-demo.onrender.com)**. No sign-up needed, and your changes stay private to you. It sleeps when unused, so the first load can take a minute or two.

- **Onboarding:** NI 45-106 accredited investor self-certification, Form 45-106F9 risk acknowledgement, mock KYC
- **Syndication:** deal terms, pro-rata allocation, and a `PLEDGED → SIGNED → FUNDED` commitment lifecycle
- **Treasury:** bank CSV import, deduplication, a review queue, and refunds
- **Portfolio reporting:** valuations, company updates, and quarterly investor reports with net multiples and IRR
- **Compliance:** report of exempt distribution data (Form 45-106F1), with filing deadlines
- **Exits:** waterfall simulator, payouts, and mock T5013 summaries

TypeScript throughout: React, Vite and Tailwind CSS; Fastify and tRPC; PostgreSQL 16 with Drizzle ORM.

> **This is a portfolio project, not for real investments.** Its tax documents are mock summaries, and demo mode skips passwords. See [Scope and disclaimers](#scope-and-disclaimers).

## Run it locally

You need Node 22.18 or later, and Docker.

```sh
npm install
npm run db:up        # PostgreSQL 16 on localhost:5433
npm run db:migrate
npm run dev          # app on http://localhost:5173, API on 3001
```

To use a different database, set `DATABASE_URL` in your shell. The default is in `.env.example`, which is not loaded automatically.

## Demo walkthrough

1. **Sign in and load the data.** Open <http://localhost:5173>, click **Enter as syndicate admin**, then **Load Demo Syndicate**. You get eight investors and four deals: one closed, one part-way through raising, one oversubscribed, and one draft.
2. **Scale back an oversubscribed deal.** Open **Maple Grid Energy SPV LP**, which has $325,000 pledged against a $250,000 target, and click **Allocate 4 unsigned pledges**.
3. **Reconcile a messy bank statement.** Open **Treasury** and click **Import Sample Bank CSV**. The [source file](apps/api/samples/dirty-bank-statement.csv) has mangled references, mixed date formats, a short payment, an overpayment, and unreadable rows. Work through the review queue and watch **Unexplained difference** stay at $0.00.
4. **Publish a quarterly report.** Open **Portfolio**, click **Review and publish** on the latest quarter, and publish it. Each investor's value is after carry.
5. **Model an exit.** Open **Northlight Robotics SPV LP** and click **Model an exit**. Move the sale price to see the waterfall change, then finalize it, record the payouts, and download the T5013 summaries.
6. **See the investor's side.** Sign out, then enter as one of the demo investors, such as Raj Patel.

## Architecture

```mermaid
flowchart LR
  web["apps/web<br/>React UI"] -->|tRPC| api["apps/api<br/>Fastify services"]
  web -->|exit simulator| engine["packages/engine<br/>pure financial math"]
  api --> engine
  api --> db["packages/db<br/>Drizzle schema"]
  db --> engine
  db --> pg[("PostgreSQL<br/>constraints and triggers")]
```

| Package | Responsibility |
| --- | --- |
| `packages/engine` | Allocation, fees, reconciliation, ledger postings, waterfall and tax math. No I/O; its only runtime dependency is `decimal.js`. |
| `packages/db` | Schema, migrations, triggers, and the column types that convert `NUMERIC` to `Decimal`. |
| `apps/api` | Input validation, transactions and locking. Services call the engine for financial math. |
| `apps/web` | Syndicate admin and investor portal. |

The exit simulator and the API call the same `calculateExit` function, so the payouts on screen are the payouts that get booked.

## Financial guarantees

### Money is never a float

- In TypeScript, amounts are a branded `Money` type built on `decimal.js`. Passing a JavaScript `number` throws at runtime.
- In PostgreSQL, amounts use `money_cad`, a `NUMERIC(19,4)` domain that rejects fractions of a cent.
- Over the API, amounts travel as strings, because JSON numbers are floats.

### Splits always add up

Pro-rata splits use the largest-remainder method. Each share is rounded down to the cent, then the leftover cents go to the largest remainders, with ties broken by ID. Splitting $100.00 three ways gives $33.34, $33.33 and $33.33.

### The waterfall pays in strict order

1. **Return of capital** to investors, in proportion to what they invested
2. **Preferred return** to investors, accrued from each one's own funding date (Actual/365)
3. **GP catch-up**, if the deal has one
4. **Residual split** between investors and GP carried interest

For example, take $75,000 invested for 365 days at an 8% simple preferred return, 20% carry and no catch-up. If the exit nets $195,000:

| Tier | Investors | GP |
| --- | ---: | ---: |
| Return of capital | $75,000.00 | |
| Preferred return | $6,000.00 | |
| Residual split | $91,200.00 | $22,800.00 |
| **Total** | **$172,200.00** | **$22,800.00** |

### The database enforces the rules too

These hold even if application code has a bug:

| Rule | Enforced by |
| --- | --- |
| Every journal entry balances to zero | Deferred constraint trigger, checked at commit |
| Posted journal entries cannot gain lines | Insert trigger |
| Ledger, commitment events, certifications and bank matches are append-only | Triggers on `UPDATE`, `DELETE` and `TRUNCATE` |
| A commitment's status cannot change without an audit event | Deferred constraint trigger |
| Matches cannot add up to more than the wire | Row-locking trigger |
| A finalized distribution pays out exactly its net proceeds, then freezes | Triggers |
| Imported bank facts cannot be edited or deleted | Trigger |
| Valuations, company updates, published reports and filing records are append-only | Triggers |

### Reported values agree with the waterfall

An investor's reported value is what they would receive if the company were sold at its latest valuation on the report date. It comes from the same waterfall as a real exit, so investor values plus GP carry always equal the value of the whole stake.

- **Returns are net.** Fees count as money paid in, and values are after carry. IRR is money-weighted (Actual/365) and is not shown for less than a year.
- **Reports use only what had happened by their date.** Later valuations, payments and exits are left out.
- **Publishing freezes the figures.** Each statement is stored as sent. A later correction is a new entry and shows up in the next quarter.

### A wire is counted once

- **Files** are identified by SHA-256 hash.
- **Rows** are fingerprinted, so overlapping statements are safe. Identical rows within one file still count as separate payments.
- **Payments recorded by hand** are linked to their statement row when the amount and reference match and the dates are within five days.

Only an exact payment reference is booked automatically. Anything inferred from a name or an amount waits for a person. Advisory and row locks keep simultaneous imports, payments and allocations from interfering with each other.

## Regulatory reporting

Selling units under the accredited investor exemption has to be reported on Form 45-106F1 within 10 days of the distribution. When a deal closes, Tranche:

- works out the deadline and where to file: every purchaser's province, plus the partnership's own
- builds the summary by province (Item 7f) and the purchaser list (Schedule 1), which always add up to the same total
- lists what is missing, such as an investor's address, and will not record a filing until it is complete
- keeps a copy of the report as filed, so later changes to an investor's record do not alter it

It does not file anything. You file on SEDAR+, then record the date and submission number.

The rules come from the text of Form 45-106F1 in [Blanket Order 129 EXT2](https://www.gov.nl.ca/gs/files/Blanket-Order-129EXT2.pdf) (Newfoundland and Labrador, July 2026) and [CSA Staff Notice 45-308](https://asc.ca/-/media/ASC-Documents-part-1/Regulatory-Instruments/2018/10/5405001-CSA-Staff-Notice-45-308.pdf) (July 2018, since revised).

## Accounts and roles

| | Administrator | Investor |
| --- | --- | --- |
| Deals, treasury, portfolio, compliance, exits, identity decisions | Yes | No |
| Certify, pledge and sign | No | Only for themselves |
| Quarterly reports and T5013 summaries | Everyone's | Only their own, once published |

- **The API enforces roles.** Investor endpoints take the investor from the session, never from the request.
- **Passwords** are hashed with scrypt, and repeated sign-in attempts are rate limited.
- **Sessions** last seven days in an `HttpOnly`, `SameSite=Lax` cookie. The database stores only a hash of each token, and signing out ends the session on the server.
- **Investors** register themselves, or an administrator adds them and sends a one-time sign-in link. The same link resets a forgotten password.
- **Administrators** are created from the command line, which prints a generated password. Set `ADMIN_PASSWORD` to choose your own.

```sh
npm run admin:create -- you@example.com
```

**Demo mode** lets anyone enter the demo accounts without a password, including an administrator. `npm run dev` turns it on through `apps/api/.env.development`. It is off everywhere else unless `DEMO_MODE=true`, and turning it off ends demo sessions. Never turn it on where there is real data.

## Public demo

`Dockerfile` builds a self-contained demo: the app, the frontend and a throwaway Postgres in one container. `render.yaml` runs it on Render's free plan.

- Each visitor gets a private copy of a prepared database, made with `CREATE DATABASE ... TEMPLATE` when they enter. Nobody sees anyone else's changes.
- Copies are dropped after 30 minutes without use. Everything is lost when the container restarts.
- Up to 20 visitors fit in 512 MB. When it is full, a newcomer replaces someone who has been away for 5 minutes, or is asked to come back.

To try it locally: `docker build -t tranche-demo . && docker run --rm -p 10000:10000 tranche-demo`, then open http://localhost:10000.

It is for made-up data only, because anyone can sign in as the administrator.

## Testing

```sh
npm test               # all 257 tests; needs the database running
npm run test:engine    # engine only, no database
npm run typecheck
```

| Suite | Tests | Covers |
| --- | ---: | --- |
| Engine | 132 | Unit tests, plus 10 [fast-check](https://fast-check.dev) properties for allocation, reconciliation, waterfall, exit accounting, valuation, IRR and regulatory reporting |
| Database | 24 | Constraints and triggers against real PostgreSQL |
| API | 101 | Services, HTTP responses, sign-in, access control for every endpoint, deduplication, refunds, reporting, compliance, exits, concurrency and the public demo |

Database and API tests create a throwaway database for each test file and drop it afterwards.

**Checking the tests themselves.** During development, 51 bugs were planted by hand in copies of the code, such as removing a lock or skipping the leftover cents. The tests missed five at first: an allocation tie-break, two concurrency locks, the frozen view of a published report, and a cancelled commitment in a regulatory report. Each gap now has a test, and all 51 are caught. This was a manual exercise, so it is not part of `npm test`.

## Scope and disclaimers

- **Not set up for hosting.** Both servers listen on localhost only. To host it, put it behind HTTPS, set `NODE_ENV=production` so cookies are sent over HTTPS only, and keep demo mode off. There is no email verification, two-factor sign-in or email delivery, and rate limits are kept in memory for a single server process.
- **T5013 files are mock summaries, not CRA forms. Do not file them.** They cover a single share sale per partnership and use box numbers from the CRA's 2025 T4068 guide. Box 151 shows the full capital gain, which is this project's reading and has not been confirmed by a tax professional.
- **Compliance steps are simulated.** KYC is a status change, signatures are typed names, and the NI 45-106 and Form 45-106F9 text is summarized. No SINs or identity documents are collected, but home addresses and phone numbers are, because regulators ask for them.
- **Regulatory reports are drafts for a lawyer to review.** They cover Item 7 and Schedule 1 only. They assume every unit is issued on the closing date, leave fees out of the amount paid, and do not extend the deadline for weekends or holidays, because no rule on that was found. Filing fees and anti-money-laundering checks are not covered.
- **Reported values are unaudited estimates.** They are only as good as the valuations entered, and IRR dates each investment when it was fully paid.
- **Not included:** currencies other than CAD, GST/HST on fees, and more than one exit per deal.

Nothing here is legal, tax or investment advice.

## Copyright

All rights reserved. You may read this code to evaluate it, but not reuse it. See [LICENSE](LICENSE).
