import { type Money, assertIsoDate, isQuarterEnd, money, rate } from '@tranche/engine';
import { z } from 'zod';

const parsed = <T>(parse: (value: string) => T, message: string) =>
  z.string().trim().transform((value, ctx) => {
    try {
      return parse(value);
    } catch {
      ctx.addIssue({ code: 'custom', message });
      return z.NEVER;
    }
  });

/** Money travels as strings like "25000.00"; JSON numbers are floats. */
const amount = parsed(money, 'Enter a dollar amount with at most two decimals');
export const nonNegativeMoney = amount.refine((v: Money) => v.gte(0), 'Amount cannot be negative');
export const positiveMoney = amount.refine((v: Money) => v.gt(0), 'Amount must be greater than zero');

/** Fractions: "0.02" is 2%. Matches NUMERIC(9,6). */
const fraction = parsed(rate, 'Enter a valid rate')
  .refine((v) => v.decimalPlaces() <= 6, 'Rates can have at most four decimals as a percentage')
  .refine((v) => v.lte(1), 'Rate cannot exceed 100%');

export const isoDate = parsed((value) => {
  assertIsoDate(value);
  return value;
}, 'Enter a valid date');

const text = (label: string, max = 200) =>
  z.string().trim().min(1, `${label} is required`).max(max, `${label} is too long`);

export const id = z.object({ id: z.uuid() });

const fee = z.discriminatedUnion('type', [
  z.object({ type: z.literal('NONE') }),
  z.object({ type: z.literal('FLAT'), amount: positiveMoney }),
  z.object({
    type: z.literal('PERCENT'),
    rate: fraction.refine((v) => v.gt(0), 'Fee rate must be greater than zero'),
    years: z.int().min(1, 'Fee must cover at least one year').max(10, 'Fee can cover at most ten years'),
  }),
]);

export const dealInput = z.object({
  name: text('Deal name'),
  companyName: text('Company name'),
  targetAmount: positiveMoney,
  minCommitment: positiveMoney,
  ownershipPct: fraction.refine((v) => v.gt(0), 'Ownership must be greater than zero').nullable(),
  fee,
  prefRate: fraction,
  prefMethod: z.enum(['SIMPLE', 'COMPOUND_ANNUAL']),
  carryRate: fraction,
  catchUpRate: fraction,
}).superRefine((deal, ctx) => {
  if (deal.minCommitment.gt(deal.targetAmount)) {
    ctx.addIssue({ code: 'custom', path: ['minCommitment'], message: 'Minimum commitment cannot exceed the target' });
  }
  if (!deal.catchUpRate.isZero() && deal.catchUpRate.lte(deal.carryRate)) {
    ctx.addIssue({ code: 'custom', path: ['catchUpRate'], message: 'Catch-up must be 0% or higher than the carry rate' });
  }
});
export type DealInput = z.output<typeof dealInput>;

export const emailInput = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email'));
// Demo accounts skip the password, so nobody may sign up under their domain.
const ownEmail = emailInput.refine((email) => !email.endsWith('@demo.example'), 'This address is reserved for the demo');

const province = z.enum(['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'], 'Choose a province or territory');

export const investorInput = z.object({
  type: z.enum(['INDIVIDUAL', 'CORPORATION', 'TRUST']),
  legalName: text('Legal name'),
  email: ownEmail,
  province,
});
export type InvestorInput = z.output<typeof investorInput>;

export const newPassword = z.string().min(12, 'Use at least 12 characters').max(200, 'Password is too long');
export const registerInput = investorInput.extend({ password: newPassword });
export type RegisterInput = z.output<typeof registerInput>;
export const signInInput = z.object({ email: emailInput, password: z.string().min(1, 'Enter your password').max(200, 'Password is too long') });
export const acceptLinkInput = z.object({ token: z.string().max(100), password: newPassword });

export const ownCertificationInput = z.object({
  category: z.string(),
  riskAckSigned: z.boolean(),
  signedName: text('Signature'),
});
export type CertificationInput = z.output<typeof ownCertificationInput> & { investorId: string };

export const ownPledgeInput = z.object({ dealId: z.uuid(), amount: positiveMoney });
export const allocationInput = z.object({ id: z.uuid(), amount: nonNegativeMoney });
export const signInput = z.object({ id: z.uuid(), signedName: text('Signature') });
export const cancelInput = z.object({ id: z.uuid(), reason: text('Reason', 500) });
export const paymentInput = z.object({
  commitmentId: z.uuid(),
  amount: positiveMoney,
  receivedOn: isoDate,
  /** Generated once per form, so a retry or double click cannot book the wire twice. */
  requestId: z.uuid(),
});
export type PaymentInput = z.output<typeof paymentInput>;

export const refundInput = z.object({ commitmentId: z.uuid(), amount: positiveMoney, paidOn: isoDate, requestId: z.uuid() });
export type RefundInput = z.output<typeof refundInput>;

export const statementInput = z.object({
  filename: text('File name'),
  csv: z.string().min(1, 'The file is empty').max(1_000_000, 'The file is larger than 1 MB'),
});
export const assignInput = z.object({
  transactionId: z.uuid(),
  commitmentId: z.uuid(),
  /** Leave out to assign everything that is left on the wire. */
  amount: positiveMoney.optional(),
});
export const transactionId = z.object({ transactionId: z.uuid() });

export const deployInput = z.object({ dealId: z.uuid(), on: isoDate, requestId: z.uuid() });
export const exitInput = z.object({
  dealId: z.uuid(),
  valuation: nonNegativeMoney,
  ownershipPct: fraction.refine((v) => v.gt(0), 'Ownership must be greater than zero'),
  expenses: nonNegativeMoney,
  eventDate: isoDate,
  requestId: z.uuid(),
});
export type ExitInput = z.output<typeof exitInput>;
export const payoutInput = z.object({ distributionId: z.uuid(), paidOn: isoDate, requestId: z.uuid() });

export const valuationInput = z.object({
  dealId: z.uuid(),
  asOf: isoDate,
  companyValue: nonNegativeMoney,
  ownershipPct: fraction.refine((v) => v.gt(0), 'Ownership must be greater than zero'),
  basis: z.enum(['PRICED_ROUND', 'ESTIMATE', 'WRITE_DOWN']),
  note: text('Reason', 1000),
});
export type ValuationInput = z.output<typeof valuationInput>;

const quarterEnd = isoDate.refine(isQuarterEnd, 'Choose the last day of a quarter');
export const periodInput = z.object({ periodEnd: quarterEnd });
export const companyUpdateInput = z.object({
  dealId: z.uuid(),
  periodEnd: quarterEnd,
  revenue: nonNegativeMoney,
  cash: nonNegativeMoney,
  monthlyBurn: nonNegativeMoney,
  headcount: z.int('Enter a whole number').min(0, 'Headcount cannot be negative').max(1_000_000, 'Headcount is too large').nullable(),
  highlights: text('Highlights', 2000),
});
export type CompanyUpdateInput = z.output<typeof companyUpdateInput>;

const optionalText = (label: string) => z.string().trim().max(200, `${label} is too long`).transform((v) => v || null);
/** Schedule 1 details. The service requires the name parts for individuals and drops them for everyone else. */
export const detailsInput = z.object({
  familyName: optionalText('Family name'),
  givenName: optionalText('First given name'),
  otherNames: optionalText('Other given names'),
  street: text('Street address'),
  municipality: text('City or town'),
  postalCode: z.string().trim().toUpperCase().regex(/^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d$/, 'Enter a postal code like T5J 0N3')
    .transform((v) => `${v.slice(0, 3)} ${v.slice(-3)}`),
  phone: z.string().transform((v) => v.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')).pipe(z.string().length(10, 'Enter a ten-digit phone number'))
    .transform((v) => `${v.slice(0, 3)}-${v.slice(3, 6)}-${v.slice(6)}`),
  isRegistrant: z.boolean(),
  isInsider: z.boolean(),
});
export type DetailsInput = z.output<typeof detailsInput>;

export const issuerInput = z.object({ dealId: z.uuid(), headOffice: province, unitPrice: positiveMoney });
export type IssuerInput = z.output<typeof issuerInput>;
export const filingInput = z.object({ dealId: z.uuid(), filedOn: isoDate, reference: text('SEDAR+ submission number', 100) });
export type FilingInput = z.output<typeof filingInput>;
