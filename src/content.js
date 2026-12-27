// Runs on shop pages, after the module for that shop has set RR.site: adds a recent-average badge beside each rating and answers the popup.
(() => {
  const RR = globalThis.RecentReviews;
  const { site } = RR;

  const SEARCH_CONCURRENCY = 2;
  const ERROR_TEXT = {
    signin: `Sign in to ${site.name} to see recent reviews`,
    blocked: `${site.name} is limiting requests. Paused for a few minutes`,
    layout: `Couldn't read ${site.name}'s review page`,
    network: `Couldn't reach ${site.name}'s review page`,
  };

  let settings;
  let active = 0;
  const badges = new Map(); // badge element -> { id, limit, card }
  const visible = new Set(); // search badges on screen
  const waiting = new Set(); // search badges still to load

  function describe({ count, average, trend }, verdict) {
    const lines = [verdict.text, `Average of the ${count} most recent written reviews: ${average.toFixed(2)}`];
    if (trend) {
      const label = { down: "Trending down", up: "Trending up", flat: "No clear trend" }[trend.direction];
      lines.push(
        `${label}: newest ${trend.half} average ${trend.newer.toFixed(1)}, ` +
          `the ${trend.half} before average ${trend.older.toFixed(1)}`,
      );
    }
    return lines.join("\n");
  }

  function setBadge(badge, state, content, title) {
    badge.className = `rr-badge rr-${state}`;
    badge.title = title;
    badge.replaceChildren(...[content].flat());
  }

  function part(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = text;
    return element;
  }

  function showEntry(badge, entry, loading) {
    const { limit, card } = badges.get(badge);
    const summary = RR.summarize(entry.reviews, limit);
    if (!summary.count) return setBadge(badge, "empty", "No recent reviews", "No written reviews found");
    const average = summary.average.toFixed(1);
    if (loading) return setBadge(badge, "loading", `Recent ${average} (${summary.count}…)`, "Loading recent reviews");

    const storeRating = site.storeRating(card ?? document).rating ?? entry.store?.rating;
    const verdict = RR.verdict(summary.average, storeRating, site.name);
    const content = [
      RR.icon(verdict.sign),
      part("span", "", "Recent "),
      part("b", "", average),
      part("span", "rr-count", ` (${summary.count})`),
    ];
    const arrow = { down: " ▼", up: " ▲" }[summary.trend?.direction];
    if (arrow) content.push(part("span", "rr-arrow", arrow));
    setBadge(badge, `ready rr-${verdict.sign}`, content, describe(summary, verdict));
  }

  function showError(badge, error) {
    if (badge.classList.contains("rr-ready")) return;
    if (!error.code) console.error("[Recent Reviews]", error);
    setBadge(badge, "error", "Recent n/a", ERROR_TEXT[error.code] ?? "Something went wrong");
  }

  async function loadBadge(badge) {
    const { id, limit } = badges.get(badge);
    try {
      const entry = await RR.load(id, limit);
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

  function addBadge(id, limit, card) {
    const badge = document.createElement("span");
    badges.set(badge, { id, limit, card });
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

  function scanProduct() {
    const id = site.productId();
    if (!id || !site.productRating()) return;
    const current = [...badges].find(([, info]) => !info.card);
    if (current?.[1].id === id && current[0].isConnected) return;
    if (current) removeBadge(current[0]);
    const badge = addBadge(id, settings.reviews);
    site.placeBadge(badge);
    loadBadge(badge);
  }

  async function scanSearch() {
    if (!settings.searchReviews) return;
    const added = [];
    for (const card of site.searchCards()) {
      const id = site.cardId(card);
      const row = site.cardRating(card);
      if (!id || !row || card.querySelector(".rr-badge")) continue;
      const badge = addBadge(id, settings.searchReviews, card);
      row.append(badge);
      added.push(badge);
    }
    if (!added.length) return;

    const entries = await RR.getEntries(
      location.host,
      added.map((badge) => badges.get(badge).id),
    );
    for (const badge of added) {
      const info = badges.get(badge);
      if (!info) continue;
      const entry = entries.get(info.id);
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
    for (const [badge, { id, card }] of [...badges]) {
      // Shops can reuse a card's element for a different product.
      if (!badge.isConnected || (card && site.cardId(card) !== id)) removeBadge(badge);
    }
    scanProduct();
    scanSearch();
  }

  // What the popup needs to know about this tab: one product, or the rated search results.
  function describePage() {
    const id = site.productId();
    if (id) {
      return { kind: "product", products: [{ id, title: site.productTitle(), store: site.storeRating(document) }] };
    }
    const products = new Map();
    for (const card of site.searchCards()) {
      const id = site.cardId(card);
      const store = site.storeRating(card);
      if (id && store.rating) products.set(id, { id, title: site.cardTitle(card), store });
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
    port.onMessage.addListener(async ({ id, force }) => {
      try {
        post({ type: "entry", entry: await RR.load(id, settings.reviews, { force }), loading: false });
      } catch (error) {
        post({ type: "error", id, text: ERROR_TEXT[error.code] ?? String(error) });
      }
    });
    post({ type: "page", host: location.host, site: site.name, ...describePage() });
  }

  async function start() {
    settings = await RR.getSettings();
    RR.onUpdate((entry, loading) => {
      for (const [badge, info] of badges) if (info.id === entry.id) showEntry(badge, entry, loading);
    });
    chrome.runtime.onConnect.addListener(servePopup);
    chrome.storage.onChanged.addListener(async (changes) => {
      if (!changes.settings) return;
      settings = await RR.getSettings();
      [...badges.keys()].forEach(removeBadge);
      scan();
    });

    if (site.waitForLoad && document.readyState !== "complete") {
      await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
    }

    // Shops swap page content in place when changing variants, filters or result pages.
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
