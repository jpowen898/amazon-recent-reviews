// Runs on Amazon pages: adds a recent-average badge beside each rating and answers the popup.
(() => {
  const RR = globalThis.RecentReviews;

  const SEARCH_CONCURRENCY = 2;
  const ERROR_TEXT = {
    signin: "Sign in to Amazon to see recent reviews",
    blocked: "Amazon is limiting requests. Paused for a few minutes",
    layout: "Couldn't read Amazon's review page",
    network: "Couldn't reach Amazon's review page",
  };

  let settings;
  let active = 0;
  const badges = new Map(); // badge element -> { asin, limit, card }
  const visible = new Set(); // search badges on screen
  const waiting = new Set(); // search badges still to load

  const productAsin = () =>
    location.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d|product-reviews)\/([A-Z0-9]{10})/)?.[1] ??
    document.querySelector("#averageCustomerReviews[data-asin]")?.dataset.asin;

  const searchCards = () =>
    [...document.querySelectorAll('[data-component-type="s-search-result"][data-asin]')].filter(
      (card) => card.dataset.asin,
    );

  function describe({ count, average, trend }) {
    const lines = [`Average of the ${count} most recent written reviews: ${average.toFixed(2)}`];
    if (trend) {
      const label = { down: "Trending down", up: "Trending up", flat: "No clear trend" }[trend.direction];
      lines.push(
        `${label}: newest ${trend.half} average ${trend.newer.toFixed(1)}, ` +
          `the ${trend.half} before average ${trend.older.toFixed(1)}`,
      );
    }
    return lines.join("\n");
  }

  function setBadge(badge, state, text, title, arrow) {
    badge.className = `rr-badge rr-${state}`;
    badge.title = title;
    badge.textContent = text;
    if (arrow) {
      const mark = document.createElement("span");
      mark.className = `rr-${arrow}`;
      mark.textContent = arrow === "down" ? " ▼" : " ▲";
      badge.append(mark);
    }
  }

  function showEntry(badge, entry, loading) {
    const summary = RR.summarize(entry.reviews, badges.get(badge).limit);
    if (!summary.count) return setBadge(badge, "empty", "No recent reviews", "No written reviews found");
    const direction = summary.trend?.direction;
    const arrow = !loading && direction !== "flat" ? direction : null;
    const text = `Recent ${summary.average.toFixed(1)} (${summary.count}${loading ? "…" : ""})`;
    setBadge(badge, loading ? "loading" : "ready", text, describe(summary), arrow);
  }

  function showError(badge, error) {
    if (badge.classList.contains("rr-ready")) return;
    if (!error.code) console.error("[Recent Reviews]", error);
    setBadge(badge, "error", "Recent n/a", ERROR_TEXT[error.code] ?? "Something went wrong");
  }

  async function loadBadge(badge) {
    const { asin, limit } = badges.get(badge);
    try {
      const entry = await RR.load(asin, limit);
      if (badges.has(badge)) showEntry(badge, entry, false);
    } catch (error) {
      if (badges.has(badge)) showError(badge, error);
    }
  }

  // Loads search results a few at a time, and only those on screen, to keep requests low.
  function pump() {
    for (const badge of waiting) {
      if (active >= SEARCH_CONCURRENCY) return;
      if (!visible.has(badge)) continue;
      waiting.delete(badge);
      active++;
      loadBadge(badge).finally(() => {
        active--;
        pump();
      });
    }
  }

  const observer = new IntersectionObserver((changes) => {
    for (const { target, isIntersecting } of changes) {
      const badge = target.querySelector(".rr-badge");
      if (isIntersecting && badge) visible.add(badge);
      else visible.delete(badge);
    }
    pump();
  });

  function addBadge(asin, limit, card) {
    const badge = document.createElement("span");
    badges.set(badge, { asin, limit, card });
    setBadge(badge, "loading", "Recent …", "Loading recent reviews");
    return badge;
  }

  function removeBadge(badge) {
    const { card } = badges.get(badge);
    if (card) observer.unobserve(card);
    badges.delete(badge);
    visible.delete(badge);
    waiting.delete(badge);
    badge.remove();
  }

  // The page can repeat its rating further down; the first one is by the title.
  function placeByRating(badge) {
    const rating = document.querySelector("#acrPopover");
    const block = rating.closest("#averageCustomerReviews");
    if (block) return block.append(badge);
    const count = document.querySelector("#acrCustomerReviewText");
    (count?.closest("a") ?? count ?? rating).after(badge);
  }

  function scanProduct() {
    const asin = productAsin();
    if (!asin || !document.querySelector("#acrPopover")) return;
    const current = [...badges].find(([, info]) => !info.card);
    if (current?.[1].asin === asin && current[0].isConnected) return;
    if (current) removeBadge(current[0]);
    const badge = addBadge(asin, settings.reviews);
    placeByRating(badge);
    loadBadge(badge);
  }

  async function scanSearch() {
    if (!settings.searchReviews) return;
    const added = [];
    for (const card of searchCards()) {
      const row = card.querySelector('[data-cy="reviews-block"] .a-row');
      if (!row?.querySelector(".a-icon-alt") || card.querySelector(".rr-badge")) continue;
      const badge = addBadge(card.dataset.asin, settings.searchReviews, card);
      row.append(badge);
      added.push(badge);
    }
    if (!added.length) return;

    const entries = await RR.getEntries(
      location.host,
      added.map((badge) => badges.get(badge).asin),
    );
    for (const badge of added) {
      const info = badges.get(badge);
      if (!info) continue;
      const entry = entries.get(info.asin);
      if (entry) {
        // A product already opened has more reviews cached than a search result needs.
        info.limit = Math.max(info.limit, Math.min(entry.reviews.length, settings.reviews));
        showEntry(badge, entry, false);
        if (RR.isFresh(entry) && RR.hasEnough(entry, info.limit)) continue;
      }
      waiting.add(badge);
      observer.observe(info.card);
    }
  }

  function scan() {
    for (const badge of [...badges.keys()]) if (!badge.isConnected) removeBadge(badge);
    scanProduct();
    scanSearch();
  }

  function amazonRating(root) {
    const count =
      root.querySelector("#acrCustomerReviewText")?.getAttribute("aria-label") ??
      root.querySelector('[data-cy="reviews-block"] a[aria-label$="ratings"]')?.getAttribute("aria-label");
    return {
      rating: RR.parseRating(root.querySelector("#acrPopover .a-icon-alt, [data-cy] .a-icon-alt")?.textContent),
      count: RR.parseCount(count),
    };
  }

  // What the popup needs to know about this tab: one product, or the rated search results.
  function describePage() {
    const asin = productAsin();
    if (asin) {
      const title = document.querySelector("#productTitle")?.textContent.trim();
      return { kind: "product", products: [{ asin, title, amazon: amazonRating(document) }] };
    }
    const products = new Map();
    for (const card of searchCards()) {
      const amazon = amazonRating(card);
      const title = card.querySelector('[data-cy="title-recipe"] h2')?.textContent.trim();
      if (amazon.rating) products.set(card.dataset.asin, { asin: card.dataset.asin, title, amazon });
    }
    return { kind: "search", products: [...products.values()] };
  }

  // The popup holds a port open while it is showing. It asks for a product, and receives the
  // entry as pages arrive, then the final entry or an error code.
  function servePopup(port) {
    const post = (message) => {
      try {
        port.postMessage(message);
      } catch {
        // The popup closed; the load still finishes and fills the cache.
      }
    };
    const stop = RR.onUpdate((entry, loading) => post({ type: "entry", entry, loading }));
    port.onDisconnect.addListener(stop);
    port.onMessage.addListener(async ({ asin, force }) => {
      try {
        post({ type: "entry", entry: await RR.load(asin, settings.reviews, { force }), loading: false });
      } catch (error) {
        post({ type: "error", asin, text: ERROR_TEXT[error.code] ?? String(error) });
      }
    });
    post({ type: "page", host: location.host, ...describePage() });
  }

  async function start() {
    settings = await RR.getSettings();
    RR.onUpdate((entry, loading) => {
      for (const [badge, info] of badges) if (info.asin === entry.asin) showEntry(badge, entry, loading);
    });
    chrome.runtime.onConnect.addListener(servePopup);
    chrome.storage.onChanged.addListener(async (changes) => {
      if (!changes.settings) return;
      settings = await RR.getSettings();
      [...badges.keys()].forEach(removeBadge);
      scan();
    });

    // Amazon swaps page content in place when changing variants, filters or result pages.
    let timer = null;
    new MutationObserver(() => {
      timer ??= setTimeout(() => {
        timer = null;
        scan();
      }, 300);
    }).observe(document.body, { childList: true, subtree: true });
    scan();
    RR.prune();
  }

  start();
})();
