// The previous array for a name when the next one holds the same elements
// in the same order, so what is derived from a list (and memoized readers of
// it) stays as it was when a change touched something else.
export class StableLists {
  private previous = new Map<string, readonly unknown[]>();
  keep<T>(name: string, next: T[]): T[] {
    const before = this.previous.get(name) as T[] | undefined;
    if (
      before?.length === next.length &&
      before.every((value, index) => value === next[index])
    )
      return before;
    this.previous.set(name, next);
    return next;
  }
}
