import {availableParallelism} from 'node:os';
import {Worker} from 'node:worker_threads';
import type {IAtpInput} from '../compute.ts';
import type {IScoringOptions} from './evaluate.ts';
import type {IWorkerTask, TWorkerReply} from './worker.ts';

export const DEFAULT_WORKERS = 8;

interface IPending {
    resolve: (value: number) => void;
    reject: (error: Error) => void;
}

// Built: worker.js next to this file. From the sources (tests): worker.ts, run with type transformation (enums).
function workerUrl(url = new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url)):
    {url: URL; execArgv: string[]} {
    return {url, execArgv: url.pathname.endsWith('.ts') ? ['--experimental-transform-types', '--disable-warning=ExperimentalWarning'] : []};
}

/** Worker threads that each hold the input and evaluate target vectors in parallel. */
export class EvaluationPool {
    private readonly _workers: Worker[] = [];
    private readonly _idle: Worker[] = [];
    private readonly _queue: IWorkerTask[] = [];
    private readonly _pending = new Map<number, IPending>();
    private _nextId = 0;
    private _failure: Error | undefined;

    /** worker: the worker module (by default worker.ts), which answers each IWorkerTask with a TWorkerReply. */
    constructor(input: IAtpInput & IScoringOptions, size = DEFAULT_WORKERS, worker?: URL) {
        const count = Math.max(1, Math.min(size, availableParallelism()));
        const {url, execArgv} = workerUrl(worker);
        for (let i = 0; i < count; i++) {
            const worker = new Worker(url, {workerData: input, execArgv});
            worker.on('message', (reply: TWorkerReply) => this._onReply(worker, reply));
            worker.on('error', (error: unknown) => this._fail(error instanceof Error ? error : new Error(String(error))));
            worker.on('exit', code => {
                if (code !== 0) {
                    this._fail(new Error(`Evaluation worker exited with code ${code}`));
                }
            });
            this._workers.push(worker);
            this._idle.push(worker);
        }
    }

    get size(): number {
        return this._workers.length;
    }

    /**
     * The objective for each vector, in the vectors' order whatever order the workers finish in (each
     * task carries its index). Rejects with the first evaluation error.
     */
    evaluate(vectors: number[][]): Promise<number[]> {
        return Promise.all(vectors.map(targets => this._submit(targets)));
    }

    async close(): Promise<void> {
        this._fail(new Error('Evaluation pool closed'));
        await Promise.all(this._workers.map(worker => worker.terminate()));
    }

    private _submit(targets: number[]): Promise<number> {
        if (this._failure) {
            return Promise.reject(this._failure);
        }
        const id = this._nextId++;
        const promise = new Promise<number>((resolve, reject) => this._pending.set(id, {resolve, reject}));
        this._queue.push({id, targets});
        this._dispatch();
        return promise;
    }

    private _dispatch(): void {
        while (this._idle.length > 0 && this._queue.length > 0) {
            const worker = this._idle.pop();
            const task = this._queue.shift();
            if (worker && task) {
                worker.postMessage(task);
            }
        }
    }

    private _onReply(worker: Worker, reply: TWorkerReply): void {
        const pending = this._pending.get(reply.id);
        this._pending.delete(reply.id);
        this._idle.push(worker);
        if (pending) {
            if ('error' in reply) {
                pending.reject(new Error(reply.error));
            } else {
                pending.resolve(reply.value);
            }
        }
        this._dispatch();
    }

    private _fail(error: Error): void {
        this._failure ??= error;
        this._queue.length = 0;
        for (const pending of this._pending.values()) {
            pending.reject(this._failure);
        }
        this._pending.clear();
    }
}
