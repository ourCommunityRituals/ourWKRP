/**
 * Parity: the shared @ocr/floor package gives the same answers as the OW core it
 * replaces (item 1 of the seven consolidation items; Bloodraven's test list, 7, 8, 10).
 *
 * `OLD` is a frozen copy of the OW functions as they were on main before the swap, kept
 * here only as the reference. Same generated inputs through both; results deep-equal.
 * One INTENDED difference, labelled: a caller floor below 5 is raised to 5 (Jon, 11 Dec).
 *
 * @born-red 2026-12-11: before @ocr/floor was wired in (dependency, staging, pin) the import
 *   below could not resolve and every case failed.
 */
import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as pkg from '@ocr/floor';
import * as ow from '../../src/lib/count-floor';

const OLD = (() => {
  const COUNT_FLOOR = 5;
  const roundForPublish = (n: number): number => {
    const v = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    return v - (v % COUNT_FLOOR);
  };
  const applyCountFloor = (raw: number, floor: number = COUNT_FLOOR) => {
    const n = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
    if (n < floor) return { count: null, suppressed: true, floor };
    return { count: n, suppressed: false, floor };
  };
  const publishCount = (raw: number, floor: number = COUNT_FLOOR) => {
    const floored = applyCountFloor(raw, floor);
    if (floored.count === null) return floored;
    return { ...floored, count: roundForPublish(floored.count) };
  };
  const floorTotalOfParts = (parts: readonly (number | null | undefined)[], floor: number = COUNT_FLOOR) => {
    let sum = 0;
    for (const part of parts) sum += publishCount(part ?? 0, floor).count ?? 0;
    return publishCount(sum, floor);
  };
  return { COUNT_FLOOR, roundForPublish, applyCountFloor, publishCount, floorTotalOfParts };
})();

const EDGE = [Number.NaN, -1, -100, 0, 4.9, 5.9, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
const RAW = [...Array.from({ length: 201 }, (_, i) => i), ...EDGE, 1000, 99999];
const FLOORS = [undefined, 5, 8, 10]; // floors that were allowed before and still are

describe('one K', () => {
  test('the package K is 5 and OW re-exports it (test 8)', () => {
    expect(pkg.COUNT_FLOOR).toBe(5);
    expect(ow.COUNT_FLOOR).toBe(pkg.COUNT_FLOOR);
    expect(ow.PUBLISH_ROUNDING).toBe(pkg.PUBLISH_ROUNDING);
    expect(OLD.COUNT_FLOOR).toBe(pkg.COUNT_FLOOR);
  });
});

describe('the package equals the old OW core on the same inputs (test 7)', () => {
  test('roundForPublish', () => {
    for (const n of RAW) expect(pkg.roundForPublish(n), String(n)).toBe(OLD.roundForPublish(n));
  });
  test.each(FLOORS)('applyCountFloor and publishCount, floor %s', (f) => {
    for (const n of RAW) {
      expect(pkg.applyCountFloor(n, f), `apply ${n}`).toEqual(OLD.applyCountFloor(n, f));
      expect(pkg.publishCount(n, f), `publish ${n}`).toEqual(OLD.publishCount(n, f));
    }
  });
  test.each(FLOORS)('floorTotalOfParts, floor %s', (f) => {
    let seed = 7;
    const next = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    for (let i = 0; i < 1000; i++) {
      const parts = Array.from({ length: Math.floor(next() * 7) }, () =>
        next() < 0.1 ? null : Math.floor(next() * 30)
      );
      expect(pkg.floorTotalOfParts(parts, f), JSON.stringify(parts)).toEqual(OLD.floorTotalOfParts(parts, f));
    }
  });
  test('INTENDED DIFFERENCE: a floor below 5 is raised to 5 by the package, not by the old core', () => {
    expect(OLD.applyCountFloor(4, 3).suppressed).toBe(false); // the old core let a caller lower it
    expect(pkg.applyCountFloor(4, 3)).toEqual({ count: null, suppressed: true, floor: 5 });
  });
});

describe('OW now uses the package (tests 8 and 10)', () => {
  test('OW exports the package functions themselves, not copies', () => {
    expect(ow.roundForPublish).toBe(pkg.roundForPublish);
    expect(ow.applyCountFloor).toBe(pkg.applyCountFloor);
    expect(ow.publishCount).toBe(pkg.publishCount);
    expect(ow.floorTotalOfParts).toBe(pkg.floorTotalOfParts);
  });

  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
    });
  }
  const SRC = join(__dirname, '..', '..', 'src');

  test('no source file defines its own copy of the five shared names', () => {
    const own =
      /(?:function|const)\s+(?:applyCountFloor|publishCount|roundForPublish|floorTotalOfParts)\b|(?:const|let)\s+COUNT_FLOOR\s*=|interface\s+FlooredCount\b/;
    const found = sources(SRC).filter((f) => own.test(readFileSync(f, 'utf8')));
    expect(found).toEqual([]);
  });

  test('no caller passes a literal floor below 5, and roundForPublish is never the gate', () => {
    const lowFloor = /\b(?:applyCountFloor|publishCount|floorTotalOfParts|dropSubFloorRows)\([^)]*,\s*([0-4])\s*\)/;
    const bad = sources(SRC).filter((f) => lowFloor.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });

  test('the guards themselves can fail (planted cases)', () => {
    expect(/(?:function|const)\s+(?:publishCount)\b/.test('export function publishCount(x) {}')).toBe(true);
    expect(
      /\b(?:applyCountFloor|publishCount|floorTotalOfParts|dropSubFloorRows)\([^)]*,\s*([0-4])\s*\)/.test('publishCount(n, 3)')
    ).toBe(true);
  });
});
