import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { LoadDemo } from '../../components/LoadDemo.tsx';
import { RaiseBar } from '../../components/RaiseBar.tsx';
import { PageHeader, Pending, StatusBadge, buttonClass } from '../../components/ui.tsx';
import { cad } from '../../lib/format.ts';
import { useSession } from '../../lib/session.ts';
import { trpc } from '../../lib/trpc.ts';

export function DealsPage() {
  const deals = useQuery(trpc.deals.list.queryOptions());
  const demoMode = useSession().data?.demoMode;
  if (!deals.data) return <Pending error={deals.error} />;

  if (deals.data.length === 0) {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <title>Deals · Tranche</title>
        <h1 className="text-2xl font-bold tracking-tight">No deals yet</h1>
        <p className="mt-2 mb-6 text-muted">
          Create your first deal{demoMode && ', or load a sample syndicate with eight investors and four deals at different stages'}.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <LoadDemo primary />
          <Link to="/deals/new" className={buttonClass()}>New deal</Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHeader title="Deals" actions={<><LoadDemo /><Link to="/deals/new" className={buttonClass('primary')}>New deal</Link></>} />
      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
        {deals.data.map((deal) => (
          <li key={deal.id}>
            <Link to={`/deals/${deal.id}`} className="grid gap-x-8 gap-y-3 px-5 py-4 hover:bg-brand-wash/50 md:grid-cols-[1fr_1.2fr] md:items-center">
              <div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h2 className="font-semibold">{deal.name}</h2><StatusBadge status={deal.status} />
                </div>
                <p className="text-sm text-muted">{deal.companyName}</p>
              </div>
              <div>
                <RaiseBar deal={deal} />
                <p className="mt-1.5 flex flex-wrap justify-between gap-x-4 text-sm text-muted tabular-nums">
                  <span>{cad(deal.totals.pledged)} pledged of {cad(deal.targetAmount)}</span>
                  <span>{deal.totals.investors} {deal.totals.investors === 1 ? 'investor' : 'investors'}</span>
                </p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
