import assert from "node:assert/strict";
import { test } from "node:test";
import "../src/stats.js";

const { summarize, trailingAverage, verdict } = globalThis.RecentReviews;
const reviews = (ratings) => ratings.map((rating, i) => ({ id: `R${i}`, rating, date: 1e12 - i * 864e5 }));
const repeat = (count, pattern) => Array.from({ length: count }, (_, i) => pattern[i % pattern.length]);

test("averages only the newest reviews up to the limit", () => {
  const summary = summarize(reviews([5, 3, 1, 1]), 2);
  assert.equal(summary.count, 2);
  assert.equal(summary.average, 4);
});

test("reports no average without reviews", () => {
  assert.equal(summarize([], 100).average, null);
});

test("finds a clear drop and a clear rise", () => {
  const low = repeat(50, [1, 3, 4, 5]);
  const high = repeat(50, [5, 5, 5, 4]);
  assert.equal(summarize(reviews([...low, ...high]), 100).trend.direction, "down");
  assert.equal(summarize(reviews([...high, ...low]), 100).trend.direction, "up");
});

test("does not call a difference within the noise a trend", () => {
  const newer = repeat(10, [1, 5, 5, 5, 5]);
  const older = repeat(10, [5, 5, 5, 5, 3]);
  assert.equal(summarize(reviews([...newer, ...older]), 100).trend.direction, "flat");
  assert.equal(summarize(reviews([1, 5, 5]), 100).trend, null);
});

test("stops on a low average or a big drop, using the displayed numbers", () => {
  const sign = (average, store) => verdict(average, store, "Amazon").sign;
  assert.equal(sign(3.9, 4.0), "stop");
  assert.equal(sign(4.1, 4.7), "stop");
  assert.equal(sign(4.2, 4.7), "check"); // exactly 0.5 is not more than 0.5
  assert.equal(sign(3.96, 4.2), "check"); // shown as 4.0
  assert.equal(sign(4.8, 4.3), "check");
  assert.equal(sign(4.5, null), "check");
  assert.match(verdict(3.2, 4.6, "Amazon").text, /below 4 stars and 1\.4 under Amazon's rating/);
});

test("trailing average runs oldest to newest over full windows", () => {
  const points = trailingAverage(reviews([1, 3, 5]), 2);
  assert.deepEqual(
    points.map((p) => p.value),
    [4, 2],
  );
  assert.ok(points[0].date < points[1].date);
});
