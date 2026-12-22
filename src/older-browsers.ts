// Must load first: the Matrix library needs this, and phones with an older web view don't have it.
const promises = Promise as unknown as { withResolvers?: unknown };
if (!promises.withResolvers) {
  promises.withResolvers = function <T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
    return { promise, resolve, reject };
  };
}
export {};
