export function createLimiter(max: number) {
  let active = 0;
  const queue: Array<() => void> = [];

  const runNext = () => {
    if (max <= 0) return;
    if (active >= max) return;
    const next = queue.shift();
    if (!next) return;
    active++;
    next();
  };

  return async function limit<T>(fn: () => Promise<T>): Promise<T> {
    if (!max || max <= 0) return fn();

    return new Promise<T>((resolve, reject) => {
      queue.push(async () => {
        try {
          resolve(await fn());
        } catch (e) {
          reject(e);
        } finally {
          active--;
          runNext();
        }
      });
      runNext();
    });
  };
}