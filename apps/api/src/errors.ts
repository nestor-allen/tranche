import { TRPCError } from '@trpc/server';

export const notFound = (what: string) => new TRPCError({ code: 'NOT_FOUND', message: `${what} not found` });
export const conflict = (message: string) => new TRPCError({ code: 'CONFLICT', message });
/** The request is well-formed but the record is not in a state that allows it. */
export const blocked = (message: string) => new TRPCError({ code: 'PRECONDITION_FAILED', message });
export const invalid = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });

/** Turns one specific unique violation into a readable error; anything else propagates. */
export async function onDuplicate<T>(constraint: string, message: string, query: PromiseLike<T>): Promise<T> {
  try {
    return await query;
  } catch (error) {
    const cause = (error as { cause?: { code?: string; constraint?: string } }).cause;
    if (cause?.code === '23505' && cause.constraint === constraint) throw conflict(message);
    throw error;
  }
}
