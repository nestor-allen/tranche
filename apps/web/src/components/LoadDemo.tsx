import { useMutation, useQuery } from '@tanstack/react-query';
import { useSession } from '../lib/session.ts';
import { trpc } from '../lib/trpc.ts';
import { Button, ErrorNote } from './ui.tsx';

export function LoadDemo({ primary = false }: { primary?: boolean }) {
  const demoMode = useSession().data?.demoMode ?? false;
  const loaded = useQuery({ ...trpc.demo.isLoaded.queryOptions(), enabled: demoMode });
  const load = useMutation(trpc.demo.load.mutationOptions());
  if (loaded.data !== false) return null;
  return (
    <>
      <Button variant={primary ? 'primary' : 'secondary'} busy={load.isPending} onClick={() => load.mutate()}>Load Demo Syndicate</Button>
      <ErrorNote error={load.error} />
    </>
  );
}
