// Combines the cache with requests to the shop: serves cached reviews when fresh, and otherwise
// fetches only the pages that are missing.
(() => {
  const RR = (globalThis.RecentReviews ??= {});

  const PAUSE_AFTER_BLOCK = 10 * 60e3;
  const PAUSE_KEY = `pausedUntil:${location.host}`;
  const MAX_PAGES = 60;

  const running = new Map();
  const listeners = new Set();
  let signedOut = false;

  async function checkAllowed() {
    if (signedOut) throw new RR.ReviewError("signin");
    const paused = await chrome.storage.local.get(PAUSE_KEY);
    if (Date.now() < paused[PAUSE_KEY]) throw new RR.ReviewError("blocked");
  }

  async function noteFailure(error) {
    if (error.code === "signin") signedOut = true;
    if (error.code === "blocked") {
      await chrome.storage.local.set({ [PAUSE_KEY]: Date.now() + PAUSE_AFTER_BLOCK });
    }
  }

  // Calls `listener(entry, loading)` for every partial and finished entry in this tab.
  function onUpdate(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  const notify = (entry, loading) => listeners.forEach((listener) => listener(entry, loading));

  const byNewest = (a, b) => (b.date ?? 0) - (a.date ?? 0);

  // Fetches pages until there are `limit` reviews. Once a page overlaps with the cached
  // reviews, those fill in the rest, so refreshing a known product usually takes one request.
  async function fetchEntry(id, limit, cached) {
    await checkAllowed();
    const reviews = new Map();
    const fetched = new Set();
    const entry = { id, title: cached?.title, store: cached?.store, exhausted: true };
    const snapshot = () => ({ ...entry, reviews: [...reviews.values()].sort(byNewest), fetchedAt: Date.now() });
    let pages = 0;
    try {
      for await (const page of RR.site.reviewPages(id)) {
        if (pages === 0) {
          entry.title = page.title || entry.title;
          entry.store = page.store.rating ? page.store : entry.store;
        }
        const before = fetched.size;
        for (const review of page.reviews) {
          fetched.add(review.id);
          reviews.set(review.id, review);
        }
        if (fetched.size === before) break;

        if (cached?.reviews.some((r) => fetched.has(r.id))) {
          for (const review of cached.reviews) if (!reviews.has(review.id)) reviews.set(review.id, review);
          if (cached.exhausted) break;
        }
        if (reviews.size >= limit || ++pages >= MAX_PAGES) {
          entry.exhausted = false;
          break;
        }
        notify(snapshot(), true);
      }
    } catch (error) {
      await noteFailure(error);
      // The newest reviews are still useful when a later page fails.
      if (cached || !reviews.size) throw error;
      entry.exhausted = false;
    }
    return snapshot();
  }

  // Returns a product's entry with at least `limit` reviews, or all there are. `force` skips
  // the freshness check.
  async function load(id, limit, { force = false } = {}) {
    if (force) signedOut = false;
    const active = running.get(id);
    if (active) {
      const entry = await active.catch(() => null);
      if (entry && RR.hasEnough(entry, limit)) return entry;
    }
    const cached = (await RR.getEntries(location.host, [id])).get(id);
    if (!force && cached && RR.isFresh(cached) && RR.hasEnough(cached, limit)) return cached;

    const job = fetchEntry(id, limit, cached);
    running.set(id, job);
    try {
      const entry = await job;
      await RR.saveEntry(location.host, entry);
      notify(entry, false);
      return entry;
    } finally {
      if (running.get(id) === job) running.delete(id);
    }
  }

  Object.assign(RR, { load, onUpdate });
})();
