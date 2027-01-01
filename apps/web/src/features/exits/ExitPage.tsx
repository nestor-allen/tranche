import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { PageHeader, Pending } from '../../components/ui.tsx';
import { trpc } from '../../lib/trpc.ts';
import { ExitResult } from './ExitResult.tsx';
import { Simulator } from './Simulator.tsx';

export function ExitPage() {
  const { id = '' } = useParams();
  const deal = useQuery(trpc.deals.get.queryOptions({ id }));
  const commitments = useQuery(trpc.commitments.byDeal.queryOptions({ id }));
  const exit = useQuery(trpc.exits.byDeal.queryOptions({ id }));
  if (!deal.data || !commitments.data || exit.data === undefined) {
    return <Pending error={deal.error ?? commitments.error ?? exit.error} />;
  }
  const funded = commitments.data.filter((c) => c.status === 'FUNDED');
  return (
    <div className="space-y-5">
      <PageHeader title={exit.data ? 'Exit' : 'Exit simulator'} subtitle={<Link to={`/deals/${id}`} className="font-semibold text-brand hover:underline">{deal.data.name}</Link>} />
      {exit.data ? <ExitResult exit={exit.data} />
        : funded.length === 0 ? <p className="text-muted">There is nothing to model until an investor has funded this deal.</p>
        : <Simulator key={id} deal={deal.data} commitments={funded} />}
    </div>
  );
}
