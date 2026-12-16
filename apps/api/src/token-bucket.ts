// Token buckets kept in this process: a burst of up to `capacity`, refilled
// at `refillPerSecond`. Each API replica limits independently, so with N
// replicas a client can reach N times the rate; the limit stops runaway
// loops, it is not a quota.
export type BucketRule = { capacity: number; refillPerSecond: number };

// At most this many keys are kept. Past it the least recently used bucket
// is dropped: a full bucket is what that key would have after resting, so
// only keys idle the longest lose state, in constant time per request.
const MAX_KEYS = 10_000;

export function tokenBuckets(rule: BucketRule, maxKeys = MAX_KEYS) {
  // Insertion order is use order: each take moves its key to the end.
  const buckets = new Map<string, { tokens: number; at: number }>();
  return {
    rule,
    get size() {
      return buckets.size;
    },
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
      buckets.delete(key);
      buckets.set(key, bucket);
      if (buckets.size > maxKeys) buckets.delete(buckets.keys().next().value!);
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
