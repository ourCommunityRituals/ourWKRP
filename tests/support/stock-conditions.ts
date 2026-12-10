/**
 * Stock conditions (OW-240): the standing set every route family is held to,
 * ported from ourSharedEvents. Slow network, a connection dropped mid-action,
 * replay, and races.
 *
 *   atOnce       n copies of an action at the same moment (a race / burst)
 *   replayed     the same action again, one after another
 *   dropAndRetry the action fails part-way once (a lost connection), then is retried
 *   allSame      true when every answer is the same
 *   faultyKv     a KV that can delay or throw on chosen writes and reads
 *
 * A helper that cannot fail counts as absent, so each one has a born-red
 * self-test in tests/unit/stock-conditions.test.ts.
 */

export function atOnce<T>(n: number, action: (i: number) => Promise<T>): Promise<T[]> {
  return Promise.all(Array.from({ length: n }, (_, i) => action(i)));
}

export async function replayed<T>(times: number, action: (i: number) => Promise<T>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < times; i++) out.push(await action(i));
  return out;
}

/**
 * Run `action` with `arm()` first (which makes the next attempt fail), then
 * `disarm()` and run it again. Returns both answers; a throw on the first
 * attempt is the lost-connection case and is kept as `firstError`.
 */
export async function dropAndRetry<T>(
  action: () => Promise<T>,
  arm: () => void,
  disarm: () => void,
): Promise<{ first: T | null; firstError: unknown; retry: T }> {
  let first: T | null = null;
  let firstError: unknown = null;
  arm();
  try {
    first = await action();
  } catch (err) {
    firstError = err;
  }
  disarm();
  const retry = await action();
  return { first, firstError, retry };
}

export function allSame<T>(values: T[], key: (v: T) => unknown = (v) => v): boolean {
  if (values.length === 0) return true;
  const first = JSON.stringify(key(values[0]));
  return values.every((v) => JSON.stringify(key(v)) === first);
}

export interface KvFaults {
  /** Throw on a put when this returns true. */
  failPut?: (key: string) => boolean;
  /** Throw on a get when this returns true. */
  failGet?: (key: string) => boolean;
  /** Throw on a delete when this returns true. */
  failDelete?: (key: string) => boolean;
  /** Wait this long before every put and get (a slow network). */
  delayMs?: number;
}

/** Wrap a real KV namespace; `faults` is read at call time, so a test can arm and disarm it. */
export function faultyKv(real: KVNamespace, faults: KvFaults): KVNamespace {
  const wait = () => (faults.delayMs ? new Promise((r) => setTimeout(r, faults.delayMs)) : undefined);
  return new Proxy(real, {
    get(target, prop, receiver) {
      if (prop === 'put') {
        return async (key: string, ...rest: unknown[]) => {
          await wait();
          if (faults.failPut?.(key)) throw new Error(`injected KV put failure: ${key}`);
          return (target.put as (...a: unknown[]) => Promise<void>)(key, ...rest);
        };
      }
      if (prop === 'get') {
        return async (key: string, ...rest: unknown[]) => {
          await wait();
          if (faults.failGet?.(key)) throw new Error(`injected KV get failure: ${key}`);
          return (target.get as (...a: unknown[]) => Promise<unknown>)(key, ...rest);
        };
      }
      if (prop === 'delete') {
        return async (key: string) => {
          await wait();
          if (faults.failDelete?.(key)) throw new Error(`injected KV delete failure: ${key}`);
          return target.delete(key);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as KVNamespace;
}
