/**
 * Self-tests for the stock-condition helpers (OW-240).
 *
 * @born-red OW-240 | method: injected-fault, each removed after: atOnce run in
 *   sequence (the "at the same moment" case red), replayed returning one answer
 *   (the count case red), dropAndRetry skipping disarm (the retry case red),
 *   allSame always true (the differing case red), faultyKv ignoring failPut
 *   (the throw case red) | date: 2026-12-10
 */
import { describe, it, expect } from 'vitest';
import { atOnce, replayed, dropAndRetry, allSame, faultyKv } from '../support/stock-conditions';

function memoryKv(): KVNamespace {
  const m = new Map<string, string>();
  return {
    put: async (k: string, v: string) => void m.set(k, v),
    get: async (k: string) => m.get(k) ?? null,
    delete: async (k: string) => void m.delete(k),
  } as unknown as KVNamespace;
}

describe('stock-condition helpers', () => {
  it('atOnce starts every copy before any finishes', async () => {
    let running = 0;
    let peak = 0;
    await atOnce(5, async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
    });
    expect(peak).toBe(5);
  });

  it('replayed runs the action the stated number of times, in order', async () => {
    const seen: number[] = [];
    await replayed(3, async (i) => void seen.push(i));
    expect(seen).toEqual([0, 1, 2]);
  });

  it('dropAndRetry arms for the first try only', async () => {
    let armed = false;
    const result = await dropAndRetry(
      async () => {
        if (armed) throw new Error('dropped');
        return 'ok';
      },
      () => (armed = true),
      () => (armed = false),
    );
    expect(result.firstError).toBeInstanceOf(Error);
    expect(result.first).toBeNull();
    expect(result.retry).toBe('ok');
  });

  it('allSame tells equal answers from differing ones', () => {
    expect(allSame([1, 1, 1])).toBe(true);
    expect(allSame([1, 2, 1])).toBe(false);
    expect(allSame([{ a: 1, b: 2 }, { a: 1, b: 3 }], (v) => v.a)).toBe(true);
  });

  it('faultyKv throws on a chosen put and delays when asked', async () => {
    const faults = { failPut: (k: string) => k === 'bad', delayMs: 0 } as Parameters<typeof faultyKv>[1];
    const kv = faultyKv(memoryKv(), faults);
    await kv.put('good', 'x');
    expect(await kv.get('good')).toBe('x');
    await expect(kv.put('bad', 'x')).rejects.toThrow(/injected/);
    const kv2 = faultyKv(memoryKv(), { failDelete: (k) => k === 'bad' });
    await kv2.delete('good');
    await expect(kv2.delete('bad')).rejects.toThrow(/injected KV delete/);
    faults.delayMs = 30;
    const t = Date.now();
    await kv.get('good');
    expect(Date.now() - t).toBeGreaterThanOrEqual(25);
  });
});
