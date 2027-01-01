import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { LoadDemo } from '../../components/LoadDemo.tsx';
import { Badge, Button, Card, Cell, ErrorNote, PageHeader, Pending, Row, StatusBadge, Table } from '../../components/ui.tsx';
import { day } from '../../lib/format.ts';
import { type Investor, trpc } from '../../lib/trpc.ts';
import { AddInvestorModal, SignInLinkModal } from './AccountModals.tsx';

export const INVESTOR_TYPES = { INDIVIDUAL: 'Individual', CORPORATION: 'Corporation', TRUST: 'Trust' };

export function InvestorsPage() {
  const investors = useQuery(trpc.investors.list.queryOptions());
  const setKyc = useMutation(trpc.investors.setKycStatus.mutationOptions());
  const [adding, setAdding] = useState(false);
  const [linkFor, setLinkFor] = useState<Investor | null>(null);
  if (!investors.data) return <Pending error={investors.error} />;
  const waiting = investors.data.filter((i) => i.kycStatus === 'PENDING').length;
  return (
    <>
      <PageHeader title="Investors" subtitle={waiting > 0 ? `${waiting} waiting for an identity decision` : undefined}
        actions={<><LoadDemo /><Button variant="primary" onClick={() => setAdding(true)}>Add investor</Button></>} />
      <ErrorNote error={setKyc.error} />
      <Card>
        {investors.data.length === 0 ? <p className="py-6 text-center text-sm text-muted">No investors yet.</p> : (
          <Table columns={[{ label: 'Investor' }, { label: 'Type' }, { label: 'Identity' }, { label: 'Accreditation' }, { label: 'Actions', right: true }]}>
            {investors.data.map((i) => (
              <Row key={i.id}>
                <Cell wide>
                  <span className="font-semibold">{i.legalName}</span>
                  <span className="block text-xs break-all text-muted">{i.email}</span>
                </Cell>
                <Cell label="Type">{INVESTOR_TYPES[i.type]}, {i.province}</Cell>
                <Cell label="Identity"><StatusBadge status={i.kycStatus} /></Cell>
                <Cell label="Accreditation"><Accreditation investor={i} /></Cell>
                <Cell wide>
                  <div className="flex flex-wrap gap-2 lg:justify-end">
                    {i.kycStatus === 'PENDING' && <>
                      <Button small variant="primary" disabled={setKyc.isPending} onClick={() => setKyc.mutate({ id: i.id, status: 'APPROVED' })}>Approve</Button>
                      <Button small disabled={setKyc.isPending} onClick={() => setKyc.mutate({ id: i.id, status: 'REJECTED' })}>Reject</Button>
                    </>}
                    <Button small onClick={() => setLinkFor(i)}>Sign-in link</Button>
                  </div>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Card>
      {adding && <AddInvestorModal onClose={() => setAdding(false)} />}
      {linkFor && <SignInLinkModal investor={linkFor} onClose={() => setLinkFor(null)} />}
    </>
  );
}

function Accreditation({ investor: { certification } }: { investor: Investor }) {
  if (!certification) return <Badge tone="neutral">None on file</Badge>;
  return (
    <>
      <Badge tone={certification.expired ? 'danger' : 'progress'}>{certification.expired ? 'Expired' : `Category (${certification.category})`}</Badge>
      <span className="mt-1 block text-xs text-muted">{certification.expired ? 'Lapsed' : 'Valid to'} {day(certification.expiresOn)}</span>
    </>
  );
}
