// Each value goes back to its candidate whatever order the workers finish in: here every pool's workers
// answer the late tasks of each run of 8 first (fixtures/reversing-worker.ts).
import {readFileSync} from 'node:fs';
import {availableParallelism} from 'node:os';
import {BroadcastChannel} from 'node:worker_threads';
import {gunzipSync} from 'node:zlib';
import {afterAll, beforeAll, expect, it, vi} from 'vitest';
import {evaluateTargets, optimizeAtp, setLogger, type IAtpInput, type IOptimizationResult} from '../src/index.ts';
import {EvaluationPool} from '../src/optimization/pool.ts';
import type {IBarrier} from './fixtures/reversing-worker.ts';

vi.mock('../src/optimization/pool.ts', async importOriginal => {
    const actual = await importOriginal<typeof import('../src/optimization/pool.ts')>();
    class ReversingPool extends actual.EvaluationPool {
        constructor(input: IAtpInput, size?: number) {
            super(input, size, new URL('fixtures/reversing-worker.ts', import.meta.url));
        }
    }
    return {...actual, EvaluationPool: ReversingPool};
});

const {data, rules, exchangeRates} = JSON.parse(gunzipSync(readFileSync(new URL('golden/inputs/gen-c6-n5.json.gz', import.meta.url)))
    .toString('utf8')) as IAtpInput;
const INPUT: IAtpInput = {data, rules, exchangeRates};
const SETTINGS = {maxTime: 60, maxIterations: 4, improvementThreshold: -1, seed: 42};

const completions: number[] = [];
const channel = new BroadcastChannel('completion-order');
channel.onmessage = (event: unknown) => completions.push((event as {data: number}).data);

beforeAll(() => setLogger({info: () => undefined, warn: () => undefined, error: () => undefined}));
afterAll(() => channel.close());

const comparable = ({summary, state: _state, ...rest}: IOptimizationResult): unknown => {
    const {time_elapsed: _time, timestamp: _timestamp, ...stable} = summary;
    return {...rest, summary: stable};
};

it('puts each value at its vector\'s index, though the workers finish in reverse', async () => {
    const lower = rules.flatMap(rule => {
        const quartile = (rule as Record<string, unknown>).atp_benchmark_first_quartil;
        return typeof quartile === 'number' ? [quartile] : [];
    });
    // 8 different vectors: the first target moves.
    const vectors = Array.from({length: 8}, (_, i) => lower.flatMap(q => [q + 0.001 * i, q, q]));
    // The workers (at most one per core) wait for one another before answering: their start-up does not
    // change the order, and the first tasks, one per worker, finish exactly in reverse.
    const barrier: IBarrier = {size: Math.min(8, availableParallelism()), count: new Int32Array(new SharedArrayBuffer(4))};
    const pool = new EvaluationPool({...INPUT, barrier} as IAtpInput, 8);
    completions.length = 0;
    try {
        expect(await pool.evaluate(vectors)).toEqual(vectors.map(vector => evaluateTargets(INPUT, vector)));
    } finally {
        await pool.close();
    }
    await vi.waitFor(() => expect(completions).toHaveLength(8));
    expect(completions.slice(0, barrier.size)).toEqual(Array.from({length: barrier.size}, (_, i) => barrier.size - 1 - i));
});

it('optimizes alike with 8 workers finishing in reverse and with a single worker', async () => {
    completions.length = 0;
    const reversed = await optimizeAtp({...INPUT, ...SETTINGS, numWorkers: 8});
    await vi.waitFor(() => expect(completions.length).toBeGreaterThan(0));
    expect(completions.some((id, i) => i > 0 && id < completions[i - 1])).toBe(true);
    const single = await optimizeAtp({...INPUT, ...SETTINGS, numWorkers: 1});
    expect(comparable(reversed)).toEqual(comparable(single));
    expect(reversed.iterations).toBe(4);
});
