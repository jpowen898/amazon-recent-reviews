// Pure rating math shared by the page badges and the popup.
// Reviews are {id, rating, date} with `date` in epoch ms (or null), sorted newest first.
(() => {
  const RR = (globalThis.RecentReviews ??= {});

  const MIN_TREND_REVIEWS = 20;
  const MIN_TREND_DELTA = 0.2;
  const TREND_Z = 1.64; // 90% confidence

  const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;

  const variance = (values) => {
    const m = mean(values);
    return values.reduce((sum, v) => sum + (v - m) ** 2, 0) / (values.length - 1);
  };

  // Compares the newer half of the reviews with the older half. The direction is "flat" unless
  // the difference is both noticeable and larger than chance alone would explain.
  function trend(reviews) {
    if (reviews.length < MIN_TREND_REVIEWS) return null;
    const half = Math.floor(reviews.length / 2);
    const newer = reviews.slice(0, half).map((r) => r.rating);
    const older = reviews.slice(half, half * 2).map((r) => r.rating);
    const delta = mean(newer) - mean(older);
    const error = Math.sqrt((variance(newer) + variance(older)) / half);
    const real = Math.abs(delta) >= MIN_TREND_DELTA && Math.abs(delta) > TREND_Z * error;
    const direction = !real ? "flat" : delta < 0 ? "down" : "up";
    return { direction, delta, half, newer: mean(newer), older: mean(older) };
  }

  function summarize(reviews, limit) {
    const used = reviews.slice(0, limit);
    if (!used.length) return { used, count: 0, average: null, trend: null };
    return { used, count: used.length, average: mean(used.map((r) => r.rating)), trend: trend(used) };
  }

  // Average of each review and the `window - 1` before it, oldest first. Points start once a
  // full window is available.
  function trailingAverage(reviews, window) {
    const oldestFirst = reviews.filter((r) => r.date).reverse();
    const points = [];
    for (let i = window - 1; i < oldestFirst.length; i++) {
      const slice = oldestFirst.slice(i - window + 1, i + 1);
      points.push({ date: oldestFirst[i].date, value: mean(slice.map((r) => r.rating)) });
    }
    return points;
  }

  Object.assign(RR, { mean, summarize, trailingAverage });
})();
