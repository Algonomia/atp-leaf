// A pool worker: receives the input once, then evaluates target vectors one at a time.
import {parentPort, workerData} from 'node:worker_threads';
import type {IAtpInput} from '../compute.ts';
import {setLogger} from '../logger.ts';
import {evaluateTargets} from './evaluate.ts';

export interface IWorkerTask {
    id: number;
    targets: number[];
}

export type TWorkerReply = {id: number; value: number} | {id: number; error: string};

const input = workerData as IAtpInput;
// The engine's messages (unmatched counterparts...) repeat on every evaluation: only the main thread logs.
setLogger({info: () => undefined, warn: () => undefined, error: () => undefined});

parentPort?.on('message', (task: IWorkerTask) => {
    let reply: TWorkerReply;
    try {
        reply = {id: task.id, value: evaluateTargets(input, task.targets)};
    } catch (e) {
        reply = {id: task.id, error: e instanceof Error ? e.message : String(e)};
    }
    parentPort?.postMessage(reply);
});
