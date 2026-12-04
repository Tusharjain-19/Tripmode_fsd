/** Bounded sliding-window per-socket / per-user rate limiter with expired-bucket eviction. */
export class RateBucket {
  constructor(maxKeys = 5000) {
    this.buckets = new Map();
    this.maxKeys = maxKeys;
  }

  allow(key, maxCount, windowMs, now = Date.now()) {
    const raw = this.buckets.get(key) || [];
    const list = raw.filter((ts) => now - ts < windowMs);

    if (list.length >= maxCount) {
      this.buckets.delete(key);
      this.buckets.set(key, list);
      return false;
    }

    list.push(now);
    this.buckets.delete(key);
    this.buckets.set(key, list);

    if (this.buckets.size > this.maxKeys) {
      for (const [k, tsList] of this.buckets.entries()) {
        const latest = tsList[tsList.length - 1] ?? 0;
        if (now - latest >= windowMs || this.buckets.size > this.maxKeys) {
          this.buckets.delete(k);
        }
        if (this.buckets.size <= this.maxKeys) break;
      }
    }

    return true;
  }
}
