import { useQuery } from '@tanstack/react-query';
import { trpc } from './trpc.ts';

export const useSession = () => useQuery({ ...trpc.auth.session.queryOptions(), staleTime: 60_000 });

/** Reloads the app, so nothing cached for the last person is left for the next one. */
export const restart = () => window.location.assign('/');
