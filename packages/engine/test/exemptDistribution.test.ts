import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { filingStatus, reportDueOn, sum, summarizeDistribution, unitsFor } from '../src/index.ts';
import { arbMoney, m } from './helpers.ts';

describe('report of exempt distribution', () => {
  it('is due ten calendar days after the distribution', () => {
    expect(reportDueOn('2026-06-10')).toBe('2026-06-20'); // a Saturday: not extended
    expect(reportDueOn('2026-12-25')).toBe('2027-01-04');
    expect(reportDueOn('2028-02-20')).toBe('2028-03-01'); // leap year
  });

  it('counts the due date itself as on time', () => {
    expect(filingStatus('2026-06-20', null, '2026-06-18')).toEqual({ status: 'DUE', days: 2 });
    expect(filingStatus('2026-06-20', null, '2026-06-20')).toEqual({ status: 'DUE', days: 0 });
    expect(filingStatus('2026-06-20', null, '2026-06-21')).toEqual({ status: 'OVERDUE', days: 1 });
    expect(filingStatus('2026-06-20', '2026-06-20', '2026-09-01').status).toBe('FILED');
    expect(filingStatus('2026-06-20', '2026-06-23', '2026-09-01')).toEqual({ status: 'FILED_LATE', days: 3 });
  });

  it('covers every purchaser province and the issuer’s own', () => {
    const report = summarizeDistribution('AB', [
      { investorId: 'a', province: 'ON', amount: m('100') }, { investorId: 'b', province: 'BC', amount: m('50') }, { investorId: 'c', province: 'ON', amount: m('25.50') },
    ]);
    expect(report.jurisdictions).toEqual(['AB', 'BC', 'ON']);
    expect(report.lines.map((l) => [l.province, l.exemption, l.purchasers, l.amount.toFixed(2)])).toEqual([
      ['BC', 'NI 45-106 2.3', 1, '50.00'], ['ON', 'Securities Act (Ontario) 73.3(2)', 2, '125.50'],
    ]);
    expect([report.totalPurchasers, report.totalAmount.toFixed(2)]).toEqual([3, '175.50']);
  });

  it('property: the summary reconciles with the purchaser list', async () => {
    const purchaser = fc.record({ investorId: fc.uuid(), province: fc.constantFrom('AB', 'BC', 'ON', 'QC'), amount: arbMoney(1n, 1_000_000_000n) });
    await fc.assert(fc.property(fc.array(purchaser, { maxLength: 30 }), (purchasers) => {
      const report = summarizeDistribution('NS', purchasers);
      expect(report.totalAmount.eq(sum(purchasers.map((p) => p.amount)))).toBe(true);
      expect(report.lines.reduce((n, l) => n + l.purchasers, 0)).toBe(report.totalPurchasers);
    }));
  });

  it('works out units only when they come out even', () => {
    expect(unitsFor(m('25000'), m('10'))?.toFixed()).toBe('2500');
    expect(unitsFor(m('100'), m('3'))).toBeNull();
  });
});
