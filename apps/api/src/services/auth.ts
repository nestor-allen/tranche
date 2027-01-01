import { createHash, randomBytes } from 'node:crypto';
import { investors, sessions, signInLinks, users } from '@tranche/db';
import { TRPCError } from '@trpc/server';
import { and, asc, eq, gt, isNotNull, like, lte } from 'drizzle-orm';
import { hashPassword, verifyPassword } from '../auth/password.ts';
import { type Ctx, type SessionUser, inTransaction } from '../context.ts';
import { conflict, notFound, onDuplicate } from '../errors.ts';
import type { RegisterInput } from '../inputs.ts';
import { DEMO_DOMAIN } from './demo.ts';
import { createInvestor } from './investors.ts';

const DAY_MS = 86_400_000;
export const SESSION_DAYS = 7;
const LINK_DAYS = 7;
const DEMO_ADMIN = `admin@${DEMO_DOMAIN}`;

const newToken = () => randomBytes(32).toString('base64url');
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const inDays = (ctx: Ctx, days: number) => new Date(ctx.now().getTime() + days * DAY_MS);

/** Starts a session and returns the token for the cookie. */
export async function createSession(ctx: Ctx, userId: string): Promise<string> {
  const token = newToken();
  await ctx.db.delete(sessions).where(lte(sessions.expiresAt, ctx.now()));
  await ctx.db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt: inDays(ctx, SESSION_DAYS), createdAt: ctx.now() });
  return token;
}

/** Accounts without a password exist only for the demo, so their sessions end when demo mode is turned off. */
export async function findSessionUser(ctx: Ctx, token: string, demoMode: boolean): Promise<SessionUser | null> {
  const [row] = await ctx.db.select({ id: users.id, email: users.email, role: users.role, investorId: users.investorId })
    .from(sessions).innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, ctx.now()), demoMode ? undefined : isNotNull(users.passwordHash)));
  return row ?? null;
}

export async function endSession(ctx: Ctx, token: string): Promise<void> {
  await ctx.db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}

export async function signIn(ctx: Ctx, email: string, password: string): Promise<string> {
  const [user] = await ctx.db.select().from(users).where(eq(users.email, email));
  if (!(await verifyPassword(password, user?.passwordHash ?? null))) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'That email and password do not match' });
  }
  return createSession(ctx, user!.id);
}

/**
 * Creates an investor and their login together. An email that already has an
 * investor record is refused: its owner needs a link from the administrator,
 * otherwise anyone who knew the address could take the record over.
 */
export async function register(ctx: Ctx, { password, ...profile }: RegisterInput): Promise<string> {
  const passwordHash = await hashPassword(password);
  return inTransaction(ctx, async (tx) => {
    const investor = await createInvestor(tx, profile);
    const [user] = await onDuplicate('users_email_unique', 'An account with this email already exists',
      tx.db.insert(users).values({ email: investor.email, passwordHash, role: 'INVESTOR', investorId: investor.id, createdAt: tx.now() }).returning());
    return createSession(tx, user!.id);
  });
}

/** Makes a one-time link for an investor to set or reset a password. Any earlier link stops working. */
export async function createSignInLink(ctx: Ctx, investorId: string): Promise<{ token: string }> {
  const [investor] = await ctx.db.select({ id: investors.id }).from(investors).where(eq(investors.id, investorId));
  if (!investor) throw notFound('Investor');
  const token = newToken();
  const values = { tokenHash: hashToken(token), expiresAt: inDays(ctx, LINK_DAYS) };
  await ctx.db.insert(signInLinks).values({ investorId, ...values }).onConflictDoUpdate({ target: signInLinks.investorId, set: values });
  return { token };
}

/** Uses up the link, sets the password, and signs every other device out. */
export async function acceptSignInLink(ctx: Ctx, token: string, password: string): Promise<string> {
  const passwordHash = await hashPassword(password);
  return inTransaction(ctx, async (tx) => {
    // Deleting first means two simultaneous uses cannot both succeed.
    const [link] = await tx.db.delete(signInLinks)
      .where(and(eq(signInLinks.tokenHash, hashToken(token)), gt(signInLinks.expiresAt, tx.now()))).returning();
    if (!link) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'This link has expired or was already used. Ask for a new one.' });
    const [investor] = await tx.db.select().from(investors).where(eq(investors.id, link.investorId));
    const [user] = await onDuplicate('users_email_unique', 'Another account already uses this email',
      tx.db.insert(users).values({ email: investor!.email, passwordHash, role: 'INVESTOR', investorId: investor!.id, createdAt: tx.now() })
        .onConflictDoUpdate({ target: users.investorId, set: { passwordHash } }).returning());
    await tx.db.delete(sessions).where(eq(sessions.userId, user!.id));
    return createSession(tx, user!.id);
  });
}

/** Creates an administrator, or resets the password of an existing one. Only reachable from the command line. */
export async function setAdminPassword(ctx: Ctx, email: string, password: string): Promise<void> {
  const passwordHash = await hashPassword(password);
  await inTransaction(ctx, async (tx) => {
    const [existing] = await tx.db.select().from(users).where(eq(users.email, email));
    if (existing && existing.role !== 'ADMIN') throw conflict('This email belongs to an investor account');
    const [user] = await tx.db.insert(users).values({ email, passwordHash, role: 'ADMIN', createdAt: tx.now() })
      .onConflictDoUpdate({ target: users.email, set: { passwordHash } }).returning();
    await tx.db.delete(sessions).where(eq(sessions.userId, user!.id));
  });
}

// ── Demo mode ─────────────────────────────────────────────────────────

/** Only the made-up investors: real sign-ups never appear here. */
export function listDemoInvestors(ctx: Ctx) {
  return ctx.db.select({ id: investors.id, name: investors.legalName }).from(investors)
    .where(like(investors.email, `%@${DEMO_DOMAIN}`)).orderBy(asc(investors.legalName));
}

/** Signs in without a password, as the demo administrator or one of the demo investors. */
export async function signInToDemo(ctx: Ctx, investorId: string | null): Promise<string> {
  let account: typeof users.$inferInsert = { email: DEMO_ADMIN, role: 'ADMIN' };
  if (investorId) {
    const [investor] = await ctx.db.select().from(investors).where(and(eq(investors.id, investorId), like(investors.email, `%@${DEMO_DOMAIN}`)));
    if (!investor) throw notFound('Demo investor');
    account = { email: investor.email, role: 'INVESTOR', investorId };
  }
  await ctx.db.insert(users).values({ ...account, createdAt: ctx.now() }).onConflictDoNothing({ target: users.email });
  const [user] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.email, account.email));
  return createSession(ctx, user!.id);
}
