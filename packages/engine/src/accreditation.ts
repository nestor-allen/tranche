/**
 * Accredited investor categories from section 1.1 of NI 45-106, limited to the
 * ones an angel syndicate normally sees. Summaries, not legal wording.
 */
export type InvestorType = 'INDIVIDUAL' | 'CORPORATION' | 'TRUST';

export interface AccreditationCategory {
  code: string;
  investorTypes: readonly InvestorType[];
  summary: string;
  /** Form 45-106F9 is required from individuals relying on (j), (k) or (l), but not (j.1). */
  requiresRiskAck: boolean;
}

export const ACCREDITATION_CATEGORIES: readonly AccreditationCategory[] = [
  {
    code: 'j', investorTypes: ['INDIVIDUAL'], requiresRiskAck: true,
    summary: 'Financial assets above $1,000,000 before taxes, net of related liabilities, alone or with a spouse',
  },
  {
    code: 'j.1', investorTypes: ['INDIVIDUAL'], requiresRiskAck: false,
    summary: 'Financial assets above $5,000,000 before taxes, net of related liabilities',
  },
  {
    code: 'k', investorTypes: ['INDIVIDUAL'], requiresRiskAck: true,
    summary: 'Net income before taxes above $200,000 (or $300,000 with a spouse) in each of the last two years, and expected again this year',
  },
  {
    code: 'l', investorTypes: ['INDIVIDUAL'], requiresRiskAck: true,
    summary: 'Net assets of at least $5,000,000, alone or with a spouse',
  },
  {
    code: 'm', investorTypes: ['CORPORATION', 'TRUST'], requiresRiskAck: false,
    summary: 'Net assets of at least $5,000,000 on the most recent financial statements (not an investment fund)',
  },
  {
    code: 't', investorTypes: ['CORPORATION'], requiresRiskAck: false,
    summary: 'Every owner of the entity is an accredited investor',
  },
  {
    code: 'w', investorTypes: ['TRUST'], requiresRiskAck: false,
    summary: 'Family trust set up by an accredited investor, with a majority of accredited trustees',
  },
];

export const categoriesFor = (type: InvestorType): AccreditationCategory[] =>
  ACCREDITATION_CATEGORIES.filter((c) => c.investorTypes.includes(type));

export type CertificationError = 'CATEGORY_NOT_AVAILABLE' | 'RISK_ACK_REQUIRED';

/** Returns what is wrong with a self-certification, or null if it can be accepted. */
export function checkCertification(type: InvestorType, code: string, riskAckSigned: boolean): CertificationError | null {
  const category = categoriesFor(type).find((c) => c.code === code);
  if (!category) return 'CATEGORY_NOT_AVAILABLE';
  return category.requiresRiskAck && !riskAckSigned ? 'RISK_ACK_REQUIRED' : null;
}
