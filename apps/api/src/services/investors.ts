import { accreditationCertifications, investors } from '@tranche/db';
import { type IsoDate, checkCertification } from '@tranche/engine';
import { asc, desc, eq, inArray } from 'drizzle-orm';
import { type Ctx, businessDate, inTransaction } from '../context.ts';
import { blocked, invalid, notFound, onDuplicate } from '../errors.ts';
import type { CertificationInput, InvestorInput } from '../inputs.ts';

type InvestorRow = typeof investors.$inferSelect;
type CertificationRow = typeof accreditationCertifications.$inferSelect;
export type KycStatus = InvestorRow['kycStatus'];

const CERTIFICATION_ERRORS = {
  CATEGORY_NOT_AVAILABLE: 'That accredited investor category does not apply to this type of investor',
  RISK_ACK_REQUIRED: 'This category requires a signed Form 45-106F9 risk acknowledgement',
} as const;

const KYC_TRANSITIONS: Record<KycStatus, readonly KycStatus[]> = {
  NOT_STARTED: ['PENDING'],
  PENDING: ['APPROVED', 'REJECTED'],
  REJECTED: ['PENDING'],
  APPROVED: ['PENDING'], // periodic re-verification
};

function toDto(row: InvestorRow, certification: CertificationRow | undefined, today: IsoDate) {
  const expiresOn = certification ? businessDate(certification.expiresAt) : null;
  const certified = expiresOn !== null && expiresOn >= today;
  return {
    id: row.id,
    type: row.type,
    legalName: row.legalName,
    email: row.email,
    province: row.province,
    kycStatus: row.kycStatus,
    certification: certification && expiresOn ? {
      category: certification.category,
      signedName: certification.signedName,
      riskAckSigned: certification.riskAckSigned,
      certifiedOn: businessDate(certification.certifiedAt),
      expiresOn,
      expired: !certified,
    } : null,
    canSign: row.kycStatus === 'APPROVED' && certified,
  };
}
export type InvestorDto = ReturnType<typeof toDto>;

/** The certification in force is simply the newest; older ones stay as history. */
export async function latestCertifications(ctx: Ctx, investorIds: string[]): Promise<Map<string, CertificationRow>> {
  if (investorIds.length === 0) return new Map();
  const rows = await ctx.db
    .selectDistinctOn([accreditationCertifications.investorId])
    .from(accreditationCertifications)
    .where(inArray(accreditationCertifications.investorId, investorIds))
    .orderBy(accreditationCertifications.investorId, desc(accreditationCertifications.certifiedAt));
  return new Map(rows.map((row) => [row.investorId, row]));
}

export async function listInvestors(ctx: Ctx): Promise<InvestorDto[]> {
  const rows = await ctx.db.select().from(investors).orderBy(asc(investors.legalName));
  const certifications = await latestCertifications(ctx, rows.map((r) => r.id));
  const today = businessDate(ctx.now());
  return rows.map((row) => toDto(row, certifications.get(row.id), today));
}

export async function getInvestor(ctx: Ctx, id: string): Promise<InvestorDto> {
  const [row] = await ctx.db.select().from(investors).where(eq(investors.id, id));
  if (!row) throw notFound('Investor');
  return toDto(row, (await latestCertifications(ctx, [id])).get(id), businessDate(ctx.now()));
}

export async function createInvestor(ctx: Ctx, input: InvestorInput): Promise<InvestorDto> {
  const [row] = await onDuplicate(
    'investors_email_unique', 'An investor with this email already exists',
    ctx.db.insert(investors).values({ ...input, createdAt: ctx.now() }).returning(),
  );
  return toDto(row!, undefined, businessDate(ctx.now()));
}

/** Mock KYC: a real provider would call this from a webhook. */
export function setKycStatus(ctx: Ctx, id: string, status: KycStatus): Promise<InvestorDto> {
  return inTransaction(ctx, async (tx) => {
    const [row] = await tx.db.select().from(investors).where(eq(investors.id, id)).for('update');
    if (!row) throw notFound('Investor');
    if (!KYC_TRANSITIONS[row.kycStatus].includes(status)) {
      throw blocked(`KYC cannot go from ${row.kycStatus} to ${status}`);
    }
    await tx.db.update(investors).set({ kycStatus: status, kycUpdatedAt: tx.now() }).where(eq(investors.id, id));
    return getInvestor(tx, id);
  });
}

/** An investor asks for an identity check. Only an administrator can reopen one that was approved. */
export async function submitKyc(ctx: Ctx, id: string): Promise<InvestorDto> {
  if ((await getInvestor(ctx, id)).kycStatus === 'APPROVED') throw blocked('Your identity check is already approved');
  return setKycStatus(ctx, id, 'PENDING');
}

/** Appends a self-certification, valid for one year. */
export async function certifyInvestor(ctx: Ctx, input: CertificationInput): Promise<InvestorDto> {
  const investor = await getInvestor(ctx, input.investorId);
  const error = checkCertification(investor.type, input.category, input.riskAckSigned);
  if (error) throw invalid(CERTIFICATION_ERRORS[error]);
  const certifiedAt = ctx.now();
  const expiresAt = new Date(certifiedAt);
  expiresAt.setUTCFullYear(expiresAt.getUTCFullYear() + 1);
  await ctx.db.insert(accreditationCertifications).values({ ...input, certifiedAt, expiresAt });
  return getInvestor(ctx, input.investorId);
}
