// Where the engine's messages go. Defaults to the console; replace it with setLogger().
// Process-wide: the engine has no per-call logging context.
export interface ILogger {
    info(message: string): void;
    warn(message: string): void;
    error(error: unknown): void;
}

const consoleLogger: ILogger = {
    // eslint-disable-next-line no-console -- the default destination, replaceable with setLogger()
    info: message => console.log(message),
    warn: message => console.warn(message),
    error: error => console.error(error),
};

let current: ILogger = consoleLogger;

export const logger: ILogger = {
    info: message => current.info(message),
    warn: message => current.warn(message),
    error: error => current.error(error),
};

export function setLogger(replacement: Partial<ILogger>): void {
    current = {...consoleLogger, ...replacement};
}
