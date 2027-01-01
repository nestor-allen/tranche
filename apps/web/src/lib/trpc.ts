import type { AppRouter } from '@tranche/api';
import { MutationCache, QueryClient } from '@tanstack/react-query';
import { type TRPCClientErrorLike, createTRPCClient, httpBatchLink } from '@trpc/client';
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';
import { createTRPCOptionsProxy } from '@trpc/tanstack-react-query';

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 5_000 } },
  // One payment can change a commitment, its deal and an investor, so refetch whatever is on screen.
  mutationCache: new MutationCache({ onSuccess: () => queryClient.invalidateQueries() }),
});

const client = createTRPCClient<AppRouter>({ links: [httpBatchLink({ url: '/trpc' })] });
export const trpc = createTRPCOptionsProxy<AppRouter>({ client, queryClient });

type Outputs = inferRouterOutputs<AppRouter>;
export type Inputs = inferRouterInputs<AppRouter>;
export type Deal = Outputs['deals']['get'];
export type Investor = Outputs['investors']['get'];
export type Exit = NonNullable<Outputs['exits']['byDeal']>;
export type BankTransaction = Outputs['treasury']['transactions'][number];
export type ImportSummary = Outputs['treasury']['importStatement'];
export type Commitment = Outputs['commitments']['byDeal'][number];

export type ApiError = TRPCClientErrorLike<AppRouter> | null;

/** Message for one form field, if the server rejected it. */
export function fieldError(error: ApiError, field: string): string | undefined {
  const fields = (error?.data as { fields?: Record<string, string> } | null | undefined)?.fields;
  return fields?.[field];
}
