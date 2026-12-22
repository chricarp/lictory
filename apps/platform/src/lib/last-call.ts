// The last result of a pure function, shared by every caller: a value that
// several always-mounted surfaces derive from the same workspace state (the
// sidebar's badges, Home, the Inbox) is computed once per change instead of
// once per surface. Arguments compare by identity.
export function lastCall<A extends readonly unknown[], R>(
  fn: (...args: A) => R,
): (...args: A) => R {
  let last: { args: A; result: R } | undefined;
  return (...args: A) => {
    if (
      last?.args.length === args.length &&
      last.args.every((value, index) => Object.is(value, args[index]))
    )
      return last.result;
    const result = fn(...args);
    last = { args, result };
    return result;
  };
}
