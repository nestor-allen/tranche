import { useMutation } from '@tanstack/react-query';
import { Decimal, type ExitResult, calculateExit, money, rate, sum, toAmountString } from '@tranche/engine';
import { useState } from 'react';
import { Button, Card, Cell, ErrorNote, Modal, Row, Table, TextField } from '../../components/ui.tsx';
import { cad, cleanMoney, multiple, percent, toFraction, toPercentInput, today } from '../../lib/format.ts';
import { type Commitment, type Deal, trpc } from '../../lib/trpc.ts';
import { WaterfallBar } from './WaterfallBar.tsx';

const STEP = '100000';

export function Simulator({ deal, commitments }: { deal: Deal; commitments: Commitment[] }) {
  const capital = sum(commitments.map((c) => money(c.allocated!)));
  const startingStake = deal.ownershipPct ?? '0.05';
  // Open at three times cost, rounded to the slider's step; let it run to ten times.
  const atMultiple = (times: number) => new Decimal(capital).times(times).div(startingStake).div(STEP).ceil().times(STEP).toFixed(0);
  const [form, setForm] = useState(() => ({
    valuation: atMultiple(3), ownershipPct: toPercentInput(startingStake), expenses: '0', eventDate: today(),
  }));
  const [confirming, setConfirming] = useState(false);
  const [sliderMax] = useState(() => atMultiple(10));
  const bind = (key: keyof typeof form) => ({
    value: form[key], onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })),
  });

  const input = {
    valuation: cleanMoney(form.valuation), ownershipPct: toFraction(form.ownershipPct), expenses: cleanMoney(form.expenses) || '0', eventDate: form.eventDate,
  };
  let result: ExitResult | null = null;
  let problem = '';
  const notNumbers = [input.valuation, input.ownershipPct, input.expenses].some((value) => !/^\d+(\.\d+)?$/.test(value));
  if (notNumbers) problem = 'Enter the sale price, ownership and expenses as numbers';
  else try {
    // The same engine the server runs, so what you see here is what gets booked.
    result = calculateExit({
      valuation: money(input.valuation), ownershipPct: rate(input.ownershipPct), expenses: money(input.expenses), eventDate: input.eventDate,
      terms: { prefRate: rate(deal.prefRate), prefMethod: deal.prefMethod, carryRate: rate(deal.carryRate), catchUpRate: rate(deal.catchUpRate) },
      lps: commitments.map((c) => ({ commitmentId: c.id, capital: money(c.allocated!), fundedOn: c.fundedOn! })),
    });
  } catch (error) {
    problem = (error as Error).message;
  }
  const slider = /^\d+(\.\d+)?$/.test(input.valuation) ? input.valuation : '0';

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[20rem_1fr]">
      <Card title="Scenario">
        <div className="space-y-4">
          <div>
            <TextField label="Company sale price (CAD)" inputMode="decimal" {...bind('valuation')} />
            <input type="range" aria-label="Company sale price" min="0" max={sliderMax} step={STEP} value={slider} onChange={bind('valuation').onChange} className="w-full accent-brand" />
          </div>
          <TextField label="Ownership at exit (%)" inputMode="decimal" hint="After any dilution." {...bind('ownershipPct')} />
          <TextField label="Deal expenses (CAD)" inputMode="decimal" {...bind('expenses')} />
          <TextField label="Exit date" type="date" {...bind('eventDate')} />
          <p className="text-sm text-muted">
            {percent(deal.prefRate)} {deal.prefMethod === 'SIMPLE' ? 'simple' : 'compounding'} preferred return, {percent(deal.carryRate)} carry,{' '}
            {deal.catchUpRate === '0' ? 'no GP catch-up' : `${percent(deal.catchUpRate)} GP catch-up`}.
          </p>
        </div>
      </Card>
      {!result ? <Card><p role="alert" className="text-sm text-danger">{problem}.</p></Card> : (
        <div className="space-y-5">
          <Card title="Where the money goes">
            <WaterfallBar net={toAmountString(result.netProceeds)} totals={tierTotals(result)} />
            {result.unreturnedCapital.gt(0) && <p className="mt-4 text-sm text-danger">Investors lose {cad(toAmountString(result.unreturnedCapital))} of their capital.</p>}
            {result.unreturnedCapital.isZero() && result.unpaidPref.gt(0) && <p className="mt-4 text-sm text-warn">The preferred return falls {cad(toAmountString(result.unpaidPref))} short.</p>}
          </Card>
          <Card title="Payout per partner">
            <Table columns={[{ label: 'Partner' }, { label: 'Invested', right: true }, { label: 'Capital back', right: true }, { label: 'Preferred', right: true }, { label: 'Profit share', right: true }, { label: 'Total', right: true }, { label: 'Multiple', right: true }]}>
              {result.lps.map((lp, i) => {
                const c = commitments[i]!;
                return (
                  <Row key={lp.commitmentId}>
                    <Cell wide><span className="font-semibold">{c.investorName}</span></Cell>
                    <Cell label="Invested" right>{cad(c.allocated!)}</Cell>
                    <Cell label="Capital back" right>{cad(toAmountString(lp.returnOfCapital))}</Cell>
                    <Cell label="Preferred" right>{cad(toAmountString(lp.preferredReturn))}</Cell>
                    <Cell label="Profit share" right>{cad(toAmountString(lp.residual))}</Cell>
                    <Cell label="Total" right><strong>{cad(toAmountString(lp.total))}</strong></Cell>
                    <Cell label="Multiple" right>{multiple(toAmountString(lp.total), c.allocated!)}</Cell>
                  </Row>
                );
              })}
              <Row>
                <Cell wide><span className="font-semibold">General partner</span></Cell>
                <Cell label="Invested" right>—</Cell><Cell label="Capital back" right>—</Cell><Cell label="Preferred" right>—</Cell>
                <Cell label="Profit share" right>{cad(toAmountString(result.gp.total))}</Cell>
                <Cell label="Total" right><strong>{cad(toAmountString(result.gp.total))}</strong></Cell><Cell label="Multiple" right>—</Cell>
              </Row>
            </Table>
          </Card>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" disabled={!deal.deployedOn} onClick={() => setConfirming(true)}>Finalize this exit</Button>
            <p className="text-sm text-muted">{deal.deployedOn ? 'Nothing is saved until you finalize.' : 'Invest the capital first. You can still model outcomes.'}</p>
          </div>
        </div>
      )}
      {confirming && result && <FinalizeModal dealId={deal.id} input={input} net={toAmountString(result.netProceeds)} onClose={() => setConfirming(false)} />}
    </div>
  );
}

const tierTotals = ({ totals: t }: ExitResult) => ({
  returnOfCapital: toAmountString(t.returnOfCapital), preferredReturn: toAmountString(t.preferredReturn), gpCatchUp: toAmountString(t.gpCatchUp),
  residualLp: toAmountString(t.residualLp), carriedInterest: toAmountString(t.carriedInterest),
});

function FinalizeModal({ dealId, input, net, onClose }: {
  dealId: string; input: { valuation: string; ownershipPct: string; expenses: string; eventDate: string }; net: string; onClose: () => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  // On success the page reloads the deal and swaps the simulator for the final result.
  const finalize = useMutation(trpc.exits.finalize.mutationOptions({ onSuccess: onClose }));
  return (
    <Modal title="Finalize this exit?" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm">This books the sale and fixes what each partner is owed from <strong className="tabular-nums">{cad(net)}</strong>. It cannot be undone.</p>
        <ErrorNote error={finalize.error} />
        <Button variant="primary" busy={finalize.isPending} onClick={() => finalize.mutate({ dealId, ...input, requestId })}>Finalize exit</Button>
      </div>
    </Modal>
  );
}
