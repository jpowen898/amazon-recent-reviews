// A stand-in for amazon.com that answers every request of the test browser. Its markup follows
// the parts of Amazon's pages that the extension reads.
const DAY = 864e5;
const NEWEST = Date.UTC(2026, 11, 20);

const longDate = (date) =>
  new Date(date).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });

// `ratingAt(i)` gives the rating of the i-th newest review.
export function makeReviews(count, ratingAt, prefix = "R") {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${i}`,
    rating: ratingAt(i),
    dateText: `Reviewed in the United States on ${longDate(NEWEST - i * 2 * DAY)}`,
  }));
}

const reviewHtml = ({ id, rating, dateText }) => `
  <li class="review" data-hook="review" id="${id}">
    <i class="a-icon a-icon-star a-star-${rating} review-rating" data-hook="review-star-rating">
      <span class="a-icon-alt">${rating}.0 out of 5 stars</span></i>
    <span data-hook="review-date">${dateText}</span>
  </li>`;

const escape = (value) => JSON.stringify(value).replaceAll('"', "&quot;");

export class MockAmazon {
  constructor() {
    this.products = {};
    this.requests = [];
    this.mode = "ok"; // or "signin", "blocked"
    this.failFromPage = Infinity;
  }

  add(asin, reviews, { layout = "stream", rating = 4.6, count = 11722 } = {}) {
    this.products[asin] = { asin, reviews, layout, rating, count, title: `Test product ${asin}` };
  }

  handle = async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== "www.amazon.com") return route.abort();
    const html = (body) => route.fulfill({ contentType: "text/html", body: `<!doctype html><body>${body}</body>` });

    if (url.pathname === "/s") return html(Object.values(this.products).map(searchCard).join(""));
    const dp = url.pathname.match(/^\/dp\/(\w+)/);
    if (dp) return html(productPage(this.products[dp[1]]));

    const isList = url.pathname.startsWith("/product-reviews/");
    if (!isList && !url.pathname.startsWith("/portal/customer-reviews/ajax/")) return route.fulfill({ status: 404 });
    const form = new URLSearchParams(request.postData() ?? "");
    const asin = isList ? url.pathname.split("/")[2] : (form.get("asin") ?? url.searchParams.get("asin"));
    const number = Number(form.get("pageNumber") ?? url.searchParams.get("pageNumber") ?? 1);
    this.requests.push({ asin, number, sort: form.get("sortBy") ?? url.searchParams.get("sortBy") });

    if (this.mode === "signin") return html('<form method="post" name="signIn"></form>');
    if (this.mode === "blocked" || number >= this.failFromPage) return route.fulfill({ status: 503, body: "busy" });
    if (!isList && request.headers()["anti-csrftoken-a2z"] !== "csrf") return route.fulfill({ status: 403 });

    const product = this.products[asin];
    const reviews = product.reviews.slice((number - 1) * 10, number * 10);
    const next = product.reviews.length > number * 10 ? number + 1 : null;
    if (product.layout === "json") {
      const data = jsonPage(product, reviews, next);
      if (!isList) return route.fulfill({ contentType: "application/json", body: JSON.stringify(data) });
      return html(
        `<script type="application/json" id="arp-bootstrap">${JSON.stringify(data.payload)}</script>
         <script type="application/json" id="arp-host-bootstrap">${JSON.stringify(data.host)}</script>`,
      );
    }
    if (!isList) {
      const stream = [
        ["update", "#cm_cr-pagination_bar", ""],
        ...reviews.map((review) => ["append", "#cm_cr-review_list", reviewHtml(review)]),
        ["update", "#cm_cr-pagination_bar", moreButton(next)],
      ];
      return route.fulfill({ contentType: "text/html", body: stream.map((c) => JSON.stringify(c)).join("\n&&&\n") });
    }
    return html(listPage(product, reviews, next));
  };
}

const moreButton = (next) =>
  next
    ? `<a data-hook="show-more-button" data-reftag="cm_cr_arp_d_paging_btm_${next}" data-reviews-state-param="${escape({
        pageNumber: String(next),
        nextPageToken: `token-${next}`,
      })}">Show 10 more reviews</a>`
    : "";

const pageLink = ({ asin }, next) =>
  next
    ? `<ul class="a-pagination"><li class="a-last"><a href="/product-reviews/${asin}?sortBy=recent&pageNumber=${next}">Next</a></li></ul>`
    : `<ul class="a-pagination"><li class="a-disabled a-last">Next</li></ul>`;

const listPage = (product, reviews, next) => `
  <a data-hook="product-link">${product.title}</a>
  <span data-hook="rating-out-of-text">${product.rating} out of 5</span>
  <div data-hook="total-review-count">${product.count.toLocaleString("en-US")} global ratings</div>
  <ul id="cm_cr-review_list">${reviews.map(reviewHtml).join("")}</ul>
  <div id="cm_cr-pagination_bar">${product.layout === "links" ? pageLink(product, next) : moreButton(next)}</div>
  <span id="cr-state-object" data-state="${escape({
    reviewsCsrfToken: "csrf",
    reviewsAjaxUrl: "/portal/customer-reviews/ajax/reviews/get/",
  })}"></span>`;

const jsonPage = (product, reviews, next) => ({
  payload: {
    product: { productTitle: product.title },
    ratings: { summaryAvailable: true, rating: product.rating, ratingCount: product.count },
    reviewList: { reviews: reviews.map(({ id, rating, dateText }) => ({ id, rating, dateText })) },
    pagination: {
      nextAjaxUrl: next
        ? `/portal/customer-reviews/ajax/reviews/get/?sortBy=recent&asin=${product.asin}&pageNumber=${next}&nextPageToken=t`
        : null,
    },
  },
  host: { csrfToken: "csrf" },
});

const productRating = ({ rating, count }) => `
  <span id="acrPopover"><span>${rating}</span>
    <i class="a-icon"><span class="a-icon-alt">${rating} out of 5 stars</span></i></span>
  <span aria-label="${count.toLocaleString("en-US")} Reviews" id="acrCustomerReviewText">(${count})</span>`;

const ratingBlock = (product) =>
  `<div data-asin="${product.asin}" id="averageCustomerReviews">${productRating(product)}</div>`;

// The rating by the title comes with or without a wrapper; the details further down repeat it.
const productPage = (product) => `
  <h1 id="productTitle">${product.title}</h1>
  <div id="top">${product.layout === "json" ? productRating(product) : ratingBlock(product)}</div>
  <div id="prodDetails">${ratingBlock(product)}</div>`;

const searchCard = ({ asin, title, rating, count }) => `
  <div data-component-type="s-search-result" data-asin="${asin}" style="height: 400px">
    <div data-cy="title-recipe"><h2>${title}</h2></div>
    <div data-cy="reviews-block"><div class="a-row a-size-small"><span>${rating}</span>
      <a aria-label="${rating} out of 5 stars, rating details"><i class="a-icon"><span class="a-icon-alt">${rating} out of 5 stars</span></i></a>
      <a aria-label="${count.toLocaleString("en-US")} ratings">(${count})</a></div></div>
  </div>`;
