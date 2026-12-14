import type { Clock, Logger } from './contract.ts';

// Одна операція сховища в лозі: тривалість і кількість рядків або код помилки (AC-19).
export function createOperation(logger: Logger, clock: Clock, message: string) {
  return <T>(op: string, fn: () => T, rowsOf: (result: T) => number): T => {
    const started = clock();
    const ms = () => +(clock() - started).toFixed(3);
    try {
      const result = fn();
      logger.debug({ op, rows: rowsOf(result), ms: ms() }, message);
      return result;
    } catch (err) {
      logger.debug({ op, error: errorCode(err), ms: ms() }, `${message} failed`);
      throw err;
    }
  };
}

const field = (err: unknown, name: string): string | undefined => {
  const value = (err as Record<string, unknown> | null | undefined)?.[name];
  return typeof value === 'string' ? value : undefined;
};

export const errorCode = (err: unknown) => field(err, 'code') ?? field(err, 'name');
export const errorMessage = (err: unknown) => field(err, 'message');

export const one = () => 1;
export const oneOrNone = (result: unknown) => (result ? 1 : 0);
export const many = (result: readonly unknown[]) => result.length;
