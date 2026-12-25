// A read that failed on the way (no connection, a timeout), not one the
// database answered with an error: only those are worth asking again.
const ON_THE_WAY = /fetch failed|timeout|timed out|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR|socket/i;

export const failedOnTheWay = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  const cause = (error as { cause?: { code?: unknown; message?: unknown } }).cause;
  return ON_THE_WAY.test(`${error.message} ${String(cause?.code ?? "")} ${String(cause?.message ?? "")}`);
};

/** Ask up to three times when the connection drops; anything else throws at once. For reads only. */
export async function retryRead<T>(read: () => Promise<T>, waits: readonly number[] = [250, 900]): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      if (attempt >= waits.length || !failedOnTheWay(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, waits[attempt]));
    }
  }
}
