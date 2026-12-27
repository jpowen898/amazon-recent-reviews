// Pure rating math shared by the page badges and the popup.
// Reviews are {id, rating, date} with `date` in epoch ms (or null), sorted newest first.
(() => {
  const RR = (globalThis.RecentReviews ??= {});

  const MIN_TREND_REVIEWS = 20;
  const MIN_TREND_DELTA = 0.2;
  const TREND_Z = 1.64; // 90% confidence
  const MIN_GOOD_AVERAGE = 4;
  const MAX_DROP = 0.5;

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

  // Rates a recent average: a stop sign when it is low or well under the shop's rating, otherwise
  // a check. Works in tenths of a star, as displayed, so the sign always agrees with the numbers.
  function verdict(average, storeRating, storeName) {
    const tenths = (rating) => Math.round(Number(rating.toFixed(1)) * 10);
    const drop = storeRating ? tenths(storeRating) - tenths(average) : 0;
    const reasons = [];
    if (tenths(average) < MIN_GOOD_AVERAGE * 10) reasons.push(`below ${MIN_GOOD_AVERAGE} stars`);
    if (drop > MAX_DROP * 10) reasons.push(`${(drop / 10).toFixed(1)} under ${storeName}'s rating`);
    if (reasons.length) return { sign: "stop", text: `Recent reviews are ${reasons.join(" and ")}` };
    return { sign: "check", text: "Recent reviews are holding up" };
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

  Object.assign(RR, { mean, summarize, trailingAverage, verdict });
})();
