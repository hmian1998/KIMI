import { Prisma } from '@prisma/client';

/** Prisma error codes that indicate a transient conflict safe to retry. */
const RETRYABLE_PRISMA_CODES = new Set([
  'P2034', // transaction conflict / write conflict
  'P2002'  // unique constraint — only retry when caused by concurrent inserts
]);

function isRetryable(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    RETRYABLE_PRISMA_CODES.has(error.code)
  );
}

/**
 * Retries an async operation on transient Prisma conflicts.
 *
 * @param fn          The operation to run (typically a prisma.$transaction callback).
 * @param maxAttempts Maximum number of total attempts (default 3).
 * @param baseDelayMs Base delay in ms — each retry waits `attempt * baseDelayMs` (default 80).
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 3,
  baseDelayMs = 80
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (!isRetryable(error) || attempt === maxAttempts - 1) {
        throw error;
      }
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
    }
  }

  throw lastError;
}
