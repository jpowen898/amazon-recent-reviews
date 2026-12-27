// Toolbar popup: asks the shop's tab for its products, then shows one product's recent average,
// trend and plot. On a search page it starts with a list of the results.
(() => {
  const RR = globalThis.RecentReviews;
  const $ = (id) => document.getElementById(id);

  const DAY = 864e5;

  let settings;
  let port;
  let page;
  let selected; // product being shown
  let entry; // its reviews, once some have arrived

  function showMessage(text) {
    $("message").textContent = text;
    $("message").hidden = !text;
    $("progress").hidden = true;
  }

  function showProgress(count) {
    showMessage(count === null ? "" : `Loading… ${count} of ${settings.reviews} reviews`);
    $("progress").hidden = count === null;
    $("progress-bar").style.width = `${(100 * count) / settings.reviews}%`;
  }

  function showView(name) {
    $("list").hidden = name !== "list";
    $("detail").hidden = name !== "detail";
  }

  function element(tag, className, text = "") {
    const created = document.createElement(tag);
    created.className = className;
    created.textContent = text;
    return created;
  }

  const productTitle = (product) => product.title || product.id;

  function renderTrend(trend) {
    const change = trend && Math.abs(trend.delta).toFixed(1);
    const [value, label] = !trend
      ? ["–", "Too few for a trend"]
      : {
          down: [`▼ ${change}`, `vs the ${trend.half} before`],
          up: [`▲ ${change}`, `vs the ${trend.half} before`],
          flat: ["Steady", "No clear trend"],
        }[trend.direction];
    $("trend").textContent = value;
    $("trend-label").textContent = label;
    $("trend").parentElement.title = trend
      ? `Newest ${trend.half} average ${trend.newer.toFixed(1)}, the ${trend.half} before ${trend.older.toFixed(1)}`
      : "";
  }

  function renderVerdict(average, storeRating, loading) {
    const { sign, text } = RR.verdict(average, storeRating, page.site);
    $("verdict").className = loading ? "" : sign;
    $("verdict").querySelector(".headline").hidden = loading;
    $("sign").replaceChildren(RR.icon(sign, "sign-large"));
    $("verdict-text").textContent = text;
  }

  // Groups by week for short histories and by month or year for longer ones.
  function periodRows(reviews) {
    const dated = reviews.filter((r) => r.date);
    if (!dated.length) return [];
    const span = dated[0].date - dated.at(-1).date;
    const groups = new Map();
    for (const { date, rating } of dated) {
      let label;
      if (span <= 90 * DAY) {
        const monday = date - ((new Date(date).getUTCDay() + 6) % 7) * DAY;
        label = `Week of ${RR.formatDate(monday, { month: "short", day: "numeric" })}`;
      } else if (span <= 3 * 365 * DAY) {
        label = RR.formatDate(date, { month: "long", year: "numeric" });
      } else {
        label = RR.formatDate(date, { year: "numeric" });
      }
      groups.set(label, [...(groups.get(label) ?? []), rating]);
    }
    return [...groups].map(([label, ratings]) => [label, ratings.length, RR.mean(ratings).toFixed(1)]);
  }

  function age(time) {
    const minutes = Math.round((Date.now() - time) / 60e3);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    return `${Math.round(minutes / 60)} h ago`;
  }

  function renderEntry(loading) {
    const summary = RR.summarize(entry.reviews, settings.reviews);
    if (!summary.count) {
      showView(null);
      return showMessage("This product has no written reviews.");
    }
    showProgress(loading ? summary.count : null);
    showView("detail");
    $("back").hidden = page.kind !== "search";
    $("title").textContent = productTitle({ ...selected, title: selected.title || entry.title });

    const store = selected.store?.rating ? selected.store : (entry.store ?? {});
    $("recent").textContent = summary.average.toFixed(1);
    $("recent-label").textContent = `Latest ${summary.count} reviews`;
    $("store").textContent = store.rating?.toFixed(1) ?? "–";
    $("store-label").textContent = store.count ? `${page.site} (${store.count.toLocaleString()})` : page.site;
    renderVerdict(summary.average, store.rating, loading);
    renderTrend(summary.trend);

    const window = RR.drawChart($("chart"), summary.used, store.rating);
    $("legend").hidden = !window;
    if (!window) $("chart").textContent = "Not enough dated reviews to plot.";
    $("legend-average").textContent = `Average of last ${window}`;
    $("legend-store").hidden = !store.rating;
    $("legend-store-text").textContent = `${page.site} ${store.rating?.toFixed(1)}`;
    $("rows").replaceChildren(
      ...periodRows(summary.used).map((cells) => {
        const row = document.createElement("tr");
        for (const cell of cells) row.insertCell().textContent = cell;
        return row;
      }),
    );
    $("updated").textContent = `Updated ${age(entry.fetchedAt)}.`;
  }

  function select(product, force = false) {
    selected = product;
    if (!force) {
      entry = null;
      showView(null);
    }
    showMessage("Loading reviews…");
    port.postMessage({ id: product.id, force });
  }

  async function renderList() {
    selected = null;
    showMessage(page.products.length ? "" : "No rated products on this page.");
    showView(page.products.length ? "list" : null);
    const entries = await RR.getEntries(
      page.host,
      page.products.map((p) => p.id),
    );
    $("products").replaceChildren(
      ...page.products.map((product) => {
        const cached = entries.get(product.id);
        const { average, count } = RR.summarize(cached?.reviews ?? [], settings.reviews);
        const button = document.createElement("button");
        const sign = count
          ? RR.icon(RR.verdict(average, product.store.rating, page.site).sign, "sign-small")
          : element("span", "no-sign");
        const scores = element("span", "scores", ` · ${page.site} ${product.store.rating.toFixed(1)}`);
        scores.prepend(element("b", "", count ? average.toFixed(1) : "–"));
        button.append(sign, element("span", "name", productTitle(product)), scores);
        button.addEventListener("click", () => select(product));
        const item = document.createElement("li");
        item.append(button);
        return item;
      }),
    );
  }

  function onMessage(message) {
    if (message.type === "page") {
      page = message;
      return page.kind === "product" ? select(page.products[0]) : renderList();
    }
    if (message.type === "entry" && message.entry.id === selected?.id) {
      entry = message.entry;
      renderEntry(message.loading);
    }
    if (message.type === "error" && message.id === selected?.id) showMessage(`${message.text}.`);
  }

  function bindSettings() {
    $("reviews").value = settings.reviews;
    $("searchReviews").value = settings.searchReviews;
    $("reviews").addEventListener("change", ({ target }) => {
      const value = Math.min(500, Math.max(10, Math.round(target.value) || 100));
      target.value = value;
      change({ reviews: value });
    });
    $("searchReviews").addEventListener("change", ({ target }) => change({ searchReviews: Number(target.value) }));
  }

  async function change(changes) {
    settings = { ...settings, ...changes };
    await RR.saveSettings(changes);
    if (selected && changes.reviews) select(selected);
  }

  async function start() {
    settings = await RR.getSettings();
    bindSettings();
    $("back").addEventListener("click", renderList);
    $("refresh").addEventListener("click", () => select(selected, true));

    // `tab` lets the popup be opened as a normal page for a given tab, which the tests use.
    const requested = Number(new URLSearchParams(location.search).get("tab"));
    const [tab] = requested ? [{ id: requested }] : await chrome.tabs.query({ active: true, currentWindow: true });
    port = chrome.tabs.connect(tab.id);
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      showView(null);
      showMessage(
        "Open an Amazon or Walmart product or search page to see its recent reviews. If this is one, reload it.",
      );
    });
  }

  start();
})();
