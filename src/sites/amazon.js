// Amazon: finds ratings on its pages, and reads a product's reviews from its review pages, which
// need the user to be signed in.
//
// Amazon serves the review list in more than one form, each with its own way to get page 2+:
//   - HTML with a "show more" button, which posts a form and returns a `&&&`-separated stream
//   - HTML with numbered page links
//   - JSON embedded in a script, with the path of the next JSON page
(() => {
  const RR = (globalThis.RecentReviews ??= {});
  const { ReviewError, parseHtml, parseJson, parseRating, parseCount, request } = RR;

  const AJAX_PATH = "/portal/customer-reviews/ajax/";
  const JSON_TYPE = "application/vnd.customer-reviews.react+json";
  const JSON_VERSION = "&arpContractVersion=13&arpMobileDetails=1";

  const textOf = (root, selector) => root.querySelector(selector)?.textContent.trim() ?? "";

  const productId = () =>
    location.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d|product-reviews)\/([A-Z0-9]{10})/)?.[1] ??
    document.querySelector("#averageCustomerReviews[data-asin]")?.dataset.asin;

  // The page can repeat its rating further down; the first one is by the title.
  const productRating = () => document.querySelector("#acrPopover");

  function placeBadge(badge) {
    const block = productRating().closest("#averageCustomerReviews");
    if (block) return block.append(badge);
    const count = document.querySelector("#acrCustomerReviewText");
    (count?.closest("a") ?? count ?? productRating()).after(badge);
  }

  const searchCards = () => [...document.querySelectorAll('[data-component-type="s-search-result"][data-asin]')];

  function cardRating(card) {
    const row = card.querySelector('[data-cy="reviews-block"] .a-row');
    return row?.querySelector(".a-icon-alt") ? row : null;
  }

  function storeRating(root) {
    const count =
      root.querySelector("#acrCustomerReviewText")?.getAttribute("aria-label") ??
      root.querySelector('[data-cy="reviews-block"] a[aria-label$="ratings"]')?.getAttribute("aria-label");
    return {
      rating: parseRating(root.querySelector("#acrPopover .a-icon-alt, [data-cy] .a-icon-alt")?.textContent),
      count: parseCount(count),
    };
  }

  // Reads "Reviewed in Canada on December 4, 2026" or "... on 4 December 2026".
  function parseDate(text) {
    const date = Date.parse(`${text?.match(/ on (.+)$/)?.[1]} UTC`);
    return Number.isNaN(date) ? null : date;
  }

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
      store: {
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
      store: { rating: data.ratings?.rating || null, count: data.ratings?.ratingCount || null },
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

  function refusal(url, text) {
    if (url.pathname.startsWith("/ap/") || /<form[^>]+name="signIn"/.test(text)) return "signin";
    return text.includes("validateCaptcha") ? "blocked" : null;
  }

  // Loads the page after `page`, or returns null when there is none. `first` holds the token
  // and endpoint that all later pages use.
  async function nextPage(asin, first, page) {
    const headers = { "anti-csrftoken-a2z": page.csrf || first.csrf || "" };
    if (page.nextJson) {
      if (!page.nextJson.startsWith(AJAX_PATH)) throw new ReviewError("layout");
      headers.Accept = JSON_TYPE;
      const body = parseJson(await request(page.nextJson + JSON_VERSION, { headers, refusal }));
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
      return parseStream(await request(`${first.ajaxUrl}ref=${reftag}`, { method: "POST", headers, body, refusal }));
    }
    if (page.nextLink) return parseHtmlPage(parseHtml(await request(page.nextLink, { refusal })));
    return null;
  }

  // Yields pages of about 10 reviews, newest first, until Amazon has no more.
  async function* reviewPages(asin) {
    const first = parseFirstPage(await request(`/product-reviews/${asin}?sortBy=recent`, { refusal }));
    for (let page = first; page; page = await nextPage(asin, first, page)) yield page;
  }

  RR.site = {
    name: "Amazon",
    productId,
    productTitle: () => document.querySelector("#productTitle")?.textContent.trim(),
    productRating,
    placeBadge,
    searchCards,
    cardId: (card) => card.dataset.asin,
    cardTitle: (card) => card.querySelector('[data-cy="title-recipe"] h2')?.textContent.trim(),
    cardRating,
    storeRating,
    reviewPages,
  };
})();
