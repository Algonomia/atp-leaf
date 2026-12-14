// A pool worker that answers late tasks first: within each run of 8 tasks, the first waits longest.
// It announces each answer on the 'completion-order' channel, for the test to check the order.
// With a `barrier` in the input ({size, count: a shared counter}), the waits start only once `size` tasks
// are evaluated: each worker's start-up, which varies with the machine's load, then no longer changes the order.
import {BroadcastChannel, parentPort, workerData} from 'node:worker_threads';
import type {IAtpInput} from '../../src/compute.ts';
import {setLogger} from '../../src/logger.ts';
import {evaluateTargets} from '../../src/optimization/evaluate.ts';
import type {IWorkerTask, TWorkerReply} from '../../src/optimization/worker.ts';

export interface IBarrier {
    size: number;
    count: Int32Array;
}

const input = workerData as IAtpInput & {barrier?: IBarrier};
const completions = new BroadcastChannel('completion-order');
completions.unref();
setLogger({info: () => undefined, warn: () => undefined, error: () => undefined});

// Blocks this worker until `size` tasks are evaluated, by all workers together.
function awaitBarrier({size, count}: IBarrier): void {
    Atomics.add(count, 0, 1);
    Atomics.notify(count, 0);
    for (let seen = Atomics.load(count, 0); seen < size; seen = Atomics.load(count, 0)) {
        Atomics.wait(count, 0, seen, 10_000);
    }
}

parentPort?.on('message', (task: IWorkerTask) => {
    const reply: TWorkerReply = {id: task.id, value: evaluateTargets(input, task.targets)};
    if (input.barrier) {
        awaitBarrier(input.barrier);
    }
    setTimeout(() => {
        completions.postMessage(task.id);
        parentPort?.postMessage(reply);
    }, (input.barrier ? 100 : 40) * (8 - (task.id % 8)));
});
