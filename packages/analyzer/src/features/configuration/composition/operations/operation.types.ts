/** Keep the remaining argument tuple and result after supplying a private dependency. */
export type BoundOperation<F> = F extends (dependency: never, ...args: infer A) => infer R ? (...args: A) => R : never;
