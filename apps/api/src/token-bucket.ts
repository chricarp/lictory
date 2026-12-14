// Token buckets kept in this process: a burst of up to `capacity`, refilled
// at `refillPerSecond`. Each API replica limits independently, so with N
// replicas a client can reach N times the rate; the limit stops runaway
// loops, it is not a quota.
export type BucketRule = { capacity: number; refillPerSecond: number };

export function tokenBuckets(rule: BucketRule) {
  const buckets = new Map<string, { tokens: number; at: number }>();
  return {
    rule,
    // Takes `cost` tokens, at most the capacity (callers refuse larger
    // requests outright). When refused, nothing is taken and `retryAfter` is
    // the whole seconds until it would pass.
    take(
      key: string,
      { cost = 1, now = Date.now() }: { cost?: number; now?: number } = {},
    ): { ok: true } | { ok: false; retryAfter: number } {
      const bucket = buckets.get(key) ?? { tokens: rule.capacity, at: now };
      bucket.tokens = Math.min(
        rule.capacity,
        bucket.tokens +
          (Math.max(0, now - bucket.at) / 1000) * rule.refillPerSecond,
      );
      bucket.at = now;
      buckets.set(key, bucket);
      if (buckets.size > 10_000)
        for (const [k, b] of buckets)
          if (now - b.at > 10 * 60_000) buckets.delete(k);
      if (cost > rule.capacity)
        throw new Error(
          `A cost of ${cost} never fits a bucket of ${rule.capacity}.`,
        );
      const needed = Math.max(cost, 1);
      if (bucket.tokens < needed)
        return {
          ok: false,
          retryAfter: Math.max(
            1,
            Math.ceil((needed - bucket.tokens) / rule.refillPerSecond),
          ),
        };
      bucket.tokens -= needed;
      return { ok: true };
    },
  };
}
