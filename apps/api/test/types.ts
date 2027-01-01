import type { inferRouterInputs } from '@trpc/server';
import type { AppRouter } from '../src/router.ts';

export type RouterInputs = inferRouterInputs<AppRouter>;
