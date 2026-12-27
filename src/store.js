// Settings and the review cache, both in chrome.storage.local. Used by pages and the popup.
(() => {
  const RR = (globalThis.RecentReviews ??= {});

  const HOUR = 3600e3;
  const FRESH_FOR = 24 * HOUR;
  const KEEP_FOR = 90 * 24 * HOUR;
  const DEFAULTS = { reviews: 100, searchReviews: 20 };
  const CACHE_PREFIX = "product:";

  const local = () => chrome.storage.local;
  const cacheKey = (host, asin) => `${CACHE_PREFIX}${host}:${asin}`;

  async function getSettings() {
    const { settings } = await local().get("settings");
    return { ...DEFAULTS, ...settings };
  }

  async function saveSettings(changes) {
    await local().set({ settings: { ...(await getSettings()), ...changes } });
  }

  // Returns a Map of ASIN to cached entry for the products that have one.
  async function getEntries(host, asins) {
    const found = await local().get(asins.map((asin) => cacheKey(host, asin)));
    return new Map(Object.values(found).map((entry) => [entry.asin, entry]));
  }

  const saveEntry = (host, entry) => local().set({ [cacheKey(host, entry.asin)]: entry });

  const hasEnough = (entry, limit) => entry.exhausted || entry.reviews.length >= limit;
  const isFresh = (entry) => Date.now() - entry.fetchedAt < FRESH_FOR;

  // Drops products not refreshed in a long time. Scans the whole cache, so it runs once a day.
  async function prune() {
    const { prunedAt = 0 } = await local().get("prunedAt");
    if (Date.now() - prunedAt < 24 * HOUR) return;
    await local().set({ prunedAt: Date.now() });
    const all = await local().get(null);
    const expired = Object.keys(all).filter(
      (key) => key.startsWith(CACHE_PREFIX) && Date.now() - all[key].fetchedAt > KEEP_FOR,
    );
    await local().remove(expired);
  }

  Object.assign(RR, { getSettings, saveSettings, getEntries, saveEntry, hasEnough, isFresh, prune });
})();
