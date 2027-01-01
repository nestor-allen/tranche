import type { AppRouter } from '@tranche/api';
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { type TRPCClientErrorLike, createTRPCClient, httpBatchLink } from '@trpc/client';
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';
import { createTRPCOptionsProxy } from '@trpc/tanstack-react-query';

const httpStatus = (error: unknown) => (error as { data?: { httpStatus?: number } | null }).data?.httpStatus ?? 0;
/** The session ended or changed in another tab: ask who is signed in, and the app shows the right screens. */
const onError = (error: unknown) => {
  if ([401, 403].includes(httpStatus(error))) void queryClient.invalidateQueries({ queryKey: trpc.auth.session.queryKey() });
};

export const queryClient: QueryClient = new QueryClient({
  defaultOptions: { queries: { retry: (count, error) => count < 1 && !(httpStatus(error) >= 400 && httpStatus(error) < 500), staleTime: 5_000 } },
  // One payment can change a commitment, its deal and an investor, so refetch whatever is on screen.
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError, onSuccess: () => queryClient.invalidateQueries() }),
});

const client = createTRPCClient<AppRouter>({ links: [httpBatchLink({ url: '/trpc' })] });
export const trpc = createTRPCOptionsProxy<AppRouter>({ client, queryClient });

type Outputs = inferRouterOutputs<AppRouter>;
export type Inputs = inferRouterInputs<AppRouter>;
export type Deal = Outputs['deals']['get'];
/** A deal as investors see it, without what others have put in. */
export type OpenDealTerms = Outputs['portal']['openDeals'][number];
export type Investor = Outputs['investors']['get'];
export type Holding = Outputs['reporting']['portfolio']['holdings'][number];
export type InvestorReport = Outputs['portal']['reports'][number];
export type Details = Outputs['portal']['details'];
export type DetailsInput = Inputs['portal']['saveDetails'];
export type Filing = Outputs['compliance']['filing'];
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
