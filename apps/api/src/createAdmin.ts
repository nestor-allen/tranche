import { randomBytes } from 'node:crypto';
import { createDb } from '@tranche/db';
import { emailInput, newPassword } from './inputs.ts';
import { setAdminPassword } from './services/auth.ts';

const email = emailInput.safeParse(process.argv[2] ?? '');
const chosen = process.env['ADMIN_PASSWORD'];
const password = newPassword.safeParse(chosen ?? randomBytes(18).toString('base64url'));
if (!email.success || !password.success) {
  console.error(email.success ? `ADMIN_PASSWORD: ${password.error?.issues[0]?.message}` : 'Usage: npm run admin:create -- you@example.com');
  process.exit(1);
}
const { db, pool } = createDb(process.env['DATABASE_URL'] ?? 'postgres://tranche:tranche@localhost:5433/tranche');
try {
  await setAdminPassword({ db, now: () => new Date() }, email.data, password.data);
  console.log(`Administrator ${email.data} is ready.${chosen ? '' : `\nPassword: ${password.data}\nIt is not shown again. Run this command again to replace it.`}`);
} finally {
  await pool.end();
}
