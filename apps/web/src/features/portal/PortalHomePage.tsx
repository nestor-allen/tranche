import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Badge, PageHeader, Pending, buttonClass } from '../../components/ui.tsx';
import { trpc } from '../../lib/trpc.ts';

export function PortalHomePage() {
  const investors = useQuery(trpc.investors.list.queryOptions());
  if (!investors.data) return <Pending error={investors.error} />;
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Investor portal" subtitle="There is no login in this demo. Choose who to act as."
        actions={<Link to="/invest/new" className={buttonClass('primary')}>New investor</Link>} />
      {investors.data.length > 0 && (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
          {investors.data.map((i) => (
            <li key={i.id}>
              <Link to={`/invest/${i.id}`} className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-brand-wash/50">
                <span className="font-semibold">{i.legalName}</span>
                {i.canSign ? <Badge tone="progress">Ready to invest</Badge> : <Badge tone="warn">Steps to finish</Badge>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
