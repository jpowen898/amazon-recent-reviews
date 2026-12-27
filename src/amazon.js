// Reads a product's reviews, newest first, from Amazon's own review pages. Requests run in the
// Amazon tab, so they use the browser's existing Amazon session.
//
// Amazon serves the review list in more than one form, each with its own way to get page 2+:
//   - HTML with a "show more" button, which posts a form and returns a `&&&`-separated stream
//   - HTML with numbered page links
//   - JSON embedded in a script, with the path of the next JSON page
(() => {
  const RR = (globalThis.RecentReviews ??= {});

  const AJAX_PATH = "/portal/customer-reviews/ajax/";
  const JSON_TYPE = "application/vnd.customer-reviews.react+json";
  const JSON_VERSION = "&arpContractVersion=13&arpMobileDetails=1";

  // `code` is one of: signin, blocked, layout, network.
  class ReviewError extends Error {
    constructor(code) {
      super(code);
      this.code = code;
    }
  }

  const parseHtml = (html) => new DOMParser().parseFromString(html, "text/html");
  const textOf = (root, selector) => root.querySelector(selector)?.textContent.trim() ?? "";

  function parseJson(text) {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  // Reads "Reviewed in Canada on December 4, 2026" or "... on 4 December 2026".
  function parseDate(text) {
    const date = Date.parse(`${text?.match(/ on (.+)$/)?.[1]} UTC`);
    return Number.isNaN(date) ? null : date;
  }

  const parseRating = (text) => parseFloat(text) || null;
  const parseCount = (text) => parseInt(text?.replace(/[^\d]/g, ""), 10) || null;

  function parseReviewElements(root) {
    return [...root.querySelectorAll('[data-hook="review"][id]')].flatMap((element) => {
      const stars = element.querySelector('[data-hook="review-star-rating"], [data-hook="cmps-review-star-rating"]');
      const rating = Number(stars?.className.match(/a-star-(\d)/)?.[1]) || parseRating(stars?.textContent);
      if (!rating) return [];
      return [{ id: element.id, rating, date: parseDate(textOf(element, '[data-hook="review-date"]')) }];
    });
  }

  function moreButton(root) {
    const button = root.querySelector('[data-hook="show-more-button"]');
    const state = parseJson(button?.getAttribute("data-reviews-state-param") ?? "");
    if (!state?.nextPageToken) return null;
    return { ...state, reftag: button.getAttribute("data-reftag") };
  }

  function parseHtmlPage(doc) {
    const list = doc.querySelector("#cm_cr-review_list");
    if (!list) throw new ReviewError("layout");
    const state = parseJson(doc.querySelector("#cr-state-object")?.getAttribute("data-state") ?? "");
    return {
      reviews: parseReviewElements(list),
      title: textOf(doc, '[data-hook="product-link"]'),
      amazon: {
        rating: parseRating(textOf(doc, '[data-hook="rating-out-of-text"]')),
        count: parseCount(textOf(doc, '[data-hook="total-review-count"]')),
      },
      csrf: state?.reviewsCsrfToken,
      ajaxUrl: state?.reviewsAjaxUrl,
      more: moreButton(doc),
      nextLink: doc.querySelector(".a-pagination li.a-last:not(.a-disabled) a")?.getAttribute("href"),
    };
  }

  function parseStream(text) {
    const page = { reviews: [], more: null };
    for (const chunk of text.split("&&&")) {
      const [action, target, html] = parseJson(chunk) ?? [];
      if (!html) continue;
      if (action === "append" && target === "#cm_cr-review_list") {
        page.reviews.push(...parseReviewElements(parseHtml(html)));
      } else if (target === "#cm_cr-pagination_bar") {
        page.more = moreButton(parseHtml(html));
      }
    }
    return page;
  }

  function parseJsonPage(data, host) {
    if (!Array.isArray(data?.reviewList?.reviews)) throw new ReviewError("layout");
    return {
      reviews: data.reviewList.reviews
        .filter((r) => r.id && r.rating)
        .map((r) => ({ id: r.id, rating: r.rating, date: parseDate(r.dateText) })),
      title: data.product?.productTitle,
      amazon: { rating: data.ratings?.rating || null, count: data.ratings?.ratingCount || null },
      csrf: host?.csrfToken,
      nextJson: data.pagination?.nextAjaxUrl,
    };
  }

  function parseFirstPage(html) {
    const doc = parseHtml(html);
    const script = (id) => parseJson(doc.querySelector(`script#${id}`)?.textContent ?? "");
    const data = script("arp-bootstrap");
    return data ? parseJsonPage(data, script("arp-host-bootstrap")) : parseHtmlPage(doc);
  }

  async function request(path, init) {
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin) throw new ReviewError("layout");
    let response;
    let text;
    try {
      response = await fetch(url, { credentials: "same-origin", ...init });
      text = await response.text();
    } catch {
      throw new ReviewError("network");
    }
    if (new URL(response.url || url).pathname.startsWith("/ap/") || /<form[^>]+name="signIn"/.test(text)) {
      throw new ReviewError("signin");
    }
    if ([403, 429, 503].includes(response.status) || text.includes("validateCaptcha")) {
      throw new ReviewError("blocked");
    }
    if (!response.ok) throw new ReviewError("network");
    return text;
  }

  // Loads the page after `page`, or returns null when there is none. `first` holds the token
  // and endpoint that all later pages use.
  async function nextPage(asin, first, page) {
    const headers = { "anti-csrftoken-a2z": page.csrf || first.csrf || "" };
    if (page.nextJson) {
      if (!page.nextJson.startsWith(AJAX_PATH)) throw new ReviewError("layout");
      headers.Accept = JSON_TYPE;
      const body = parseJson(await request(page.nextJson + JSON_VERSION, { headers }));
      return parseJsonPage(body?.payload, body?.host);
    }
    if (page.more) {
      if (!first.ajaxUrl?.startsWith(AJAX_PATH)) throw new ReviewError("layout");
      const { reftag, pageNumber, nextPageToken } = page.more;
      const body = new URLSearchParams({
        sortBy: "recent",
        reviewerType: "",
        formatType: "",
        mediaType: "",
        filterByStar: "",
        filterByAge: "",
        filterByLanguage: "",
        filterByKeyword: "",
        shouldAppend: "true",
        deviceType: "desktop",
        canShowIntHeader: "true",
        pageSize: "10",
        scope: "reviewsAjax1",
        asin,
        reftag,
        pageNumber,
        nextPageToken,
      });
      return parseStream(await request(`${first.ajaxUrl}ref=${reftag}`, { method: "POST", headers, body }));
    }
    if (page.nextLink) return parseHtmlPage(parseHtml(await request(page.nextLink)));
    return null;
  }

  // Yields pages of about 10 reviews, newest first, until Amazon has no more.
  async function* reviewPages(asin) {
    const first = parseFirstPage(await request(`/product-reviews/${asin}?sortBy=recent`));
    for (let page = first; page; page = await nextPage(asin, first, page)) yield page;
  }

  Object.assign(RR, { ReviewError, reviewPages, parseDate, parseRating, parseCount, parseFirstPage, parseStream });
})();
