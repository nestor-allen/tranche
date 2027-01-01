import { describe, expect, it } from 'vitest';
import { categoriesFor, checkCertification } from '../src/index.ts';

describe('accreditation', () => {
  it('offers only the categories open to each investor type', () => {
    expect(categoriesFor('INDIVIDUAL').map((c) => c.code)).toEqual(['j', 'j.1', 'k', 'l']);
    expect(categoriesFor('CORPORATION').map((c) => c.code)).toEqual(['m', 't']);
    expect(categoriesFor('TRUST').map((c) => c.code)).toEqual(['m', 'w']);
  });
  it.each(['j', 'k', 'l'])('requires Form 45-106F9 for (%s)', (code) => {
    expect(checkCertification('INDIVIDUAL', code, false)).toBe('RISK_ACK_REQUIRED');
    expect(checkCertification('INDIVIDUAL', code, true)).toBeNull();
  });
  it('does not require it for (j.1) or entities', () => {
    expect(checkCertification('INDIVIDUAL', 'j.1', false)).toBeNull();
    expect(checkCertification('CORPORATION', 'm', false)).toBeNull();
  });
  it('rejects a category that belongs to another investor type', () => {
    expect(checkCertification('INDIVIDUAL', 'm', true)).toBe('CATEGORY_NOT_AVAILABLE');
    expect(checkCertification('TRUST', 'zz', true)).toBe('CATEGORY_NOT_AVAILABLE');
  });
});
