import { sql } from 'drizzle-orm';
import { check, index, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, timestamptz } from '../columns.ts';
import { investors } from './investors.ts';

export const userRole = pgEnum('user_role', ['ADMIN', 'INVESTOR']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  /** Null for demo accounts, which cannot sign in with a password. */
  passwordHash: text('password_hash'),
  role: userRole('role').notNull(),
  /** The one investor record this login can see. */
  investorId: uuid('investor_id').unique().references(() => investors.id),
  createdAt: createdAt(),
}, (t) => [check('users_investor_link', sql`(${t.role} = 'INVESTOR') = (${t.investorId} IS NOT NULL)`)]);

/** Only a hash is stored, so a leaked table cannot be used to sign in. */
export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamptz('expires_at').notNull(),
  createdAt: createdAt(),
}, (t) => [index('sessions_user_idx').on(t.userId)]);

/** One-time links that let an investor set a password. At most one per investor. */
export const signInLinks = pgTable('sign_in_links', {
  investorId: uuid('investor_id').primaryKey().references(() => investors.id),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamptz('expires_at').notNull(),
});
