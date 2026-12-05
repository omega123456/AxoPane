export type Deferred<Value> = {
  promise: Promise<Value>
  resolve: (value: Value) => void
  reject: (reason: unknown) => void
}

export function createDeferred<Value>(): Deferred<Value> {
  let resolveWith: (value: Value) => void = () => {}
  let rejectWith: (reason: unknown) => void = () => {}
  const promise = new Promise<Value>((resolve, reject) => {
    resolveWith = resolve
    rejectWith = reject
  })
  return { promise: promise, resolve: resolveWith, reject: rejectWith }
}
