// Walmart: finds ratings on its pages, and reads a product's reviews from its public review pages,
// which embed them as JSON and need no sign-in.
(() => {
  const RR = (globalThis.RecentReviews ??= {});
  const { ReviewError, parseHtml, parseJson, parseRating, parseCount, request } = RR;

  const productId = () => location.pathname.match(/^\/(?:ip\/(?:[^/]+\/)?|reviews\/product\/)(\d+)/)?.[1];

  const productRating = () => document.querySelector('[data-testid="reviews-and-ratings"]');

  const searchCards = () =>
    /^\/(search|browse)\b/.test(location.pathname) ? [...document.querySelectorAll("[data-item-id]")] : [];

  // `data-item-id` is often an internal code, so this reads the product number from the card's
  // link. Sponsored results carry that link URL-encoded inside a redirect.
  function cardId(card) {
    for (const link of card.querySelectorAll("a[href]")) {
      const href = link.getAttribute("href").replaceAll(/%2F/gi, "/");
      const id = href.match(/\/ip\/(?:[^/?&]+\/)?(\d+)/)?.[1];
      if (id) return id;
    }
    return null;
  }

  const cardRating = (card) => card.querySelector('[data-testid="product-ratings"]')?.parentElement;

  function storeRating(root) {
    const label = root.querySelector('[data-testid="reviews-and-ratings"] [aria-label*="out of 5"]');
    if (label) {
      const text = label.getAttribute("aria-label");
      return { rating: parseRating(text), count: parseCount(text.match(/[\d,]+(?= rating)/)?.[0]) };
    }
    return {
      rating: parseRating(root.querySelector('[data-testid="product-ratings"]')?.textContent),
      count: parseCount(root.querySelector('[data-testid="product-reviews"]')?.dataset.value),
    };
  }

  // Reads the "11/7/2026" form.
  function parseDate(text) {
    const [, month, day, year] = text?.match(/^(\d+)\/(\d+)\/(\d{4})$/) ?? [];
    return year ? Date.UTC(year, month - 1, day) : null;
  }

  const refusal = (url, text) =>
    url.pathname.startsWith("/blocked") || /<title>\s*Robot or human/i.test(text) ? "blocked" : null;

  // Yields pages of 10 reviews, newest first. Stops at the last page Walmart reports, because it
  // answers later page numbers with the first page again.
  async function* reviewPages(id) {
    for (let number = 1, more = true; more; number++) {
      const html = await request(`/reviews/product/${id}?sort=submission-desc&page=${number}`, { refusal });
      const script = parseHtml(html).querySelector("script#__NEXT_DATA__");
      const data = parseJson(script?.textContent ?? "")?.props?.pageProps?.initialData?.data;
      if (!data?.reviews) throw new ReviewError("layout");
      more = Boolean(data.reviews.pagination?.next);
      yield {
        reviews: (data.reviews.customerReviews ?? [])
          .filter((r) => r.reviewId && r.rating)
          .map((r) => ({ id: r.reviewId, rating: r.rating, date: parseDate(r.reviewSubmissionTime) })),
        title: data.product?.name,
        store: { rating: data.reviews.averageOverallRating || null, count: data.reviews.totalReviewCount || null },
      };
    }
  }

  RR.site = {
    name: "Walmart",
    // Walmart renders again while it loads, which would drop badges added before then.
    waitForLoad: true,
    productId,
    productTitle: () => document.querySelector("#main-title")?.textContent.trim(),
    productRating,
    placeBadge: (badge) => productRating().append(badge),
    searchCards,
    cardId,
    cardTitle: (card) => card.querySelector('[data-automation-id="product-title"]')?.textContent.trim(),
    cardRating,
    storeRating,
    reviewPages,
  };
})();
