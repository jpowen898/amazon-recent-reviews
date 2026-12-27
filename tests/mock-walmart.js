// A stand-in for walmart.com. Its markup follows the parts of Walmart's pages that the extension
// reads, including product numbers that only appear in links.
const PAGE_SIZE = 10;

const shortDate = (date) => {
  const day = new Date(date);
  return `${day.getUTCMonth() + 1}/${day.getUTCDate()}/${day.getUTCFullYear()}`;
};

export class MockWalmart {
  constructor() {
    this.products = {};
    this.requests = [];
    this.blocked = false;
  }

  add(id, reviews, { rating = 4.7, count = 74, sponsored = false } = {}) {
    this.products[id] = { id, reviews, rating, count, sponsored, title: `Walmart product ${id}` };
  }

  handle = (route) => {
    const url = new URL(route.request().url());
    const html = (body) => route.fulfill({ contentType: "text/html", body: `<!doctype html>${body}` });
    if (url.pathname === "/search") return html(Object.values(this.products).map(tile).join(""));
    const id = url.pathname.split("/").at(-1);
    if (url.pathname.startsWith("/ip/")) return html(productPage(this.products[id]));
    if (!url.pathname.startsWith("/reviews/product/")) return route.fulfill({ status: 404 });

    this.requests.push({ id, page: url.searchParams.get("page"), sort: url.searchParams.get("sort") });
    if (this.blocked) return html("<title>Robot or human?</title>");
    return html(reviewsPage(this.products[id], Number(url.searchParams.get("page"))));
  };
}

function reviewsPage({ title, reviews, rating, count }, requested) {
  const pages = Math.max(1, Math.ceil(reviews.length / PAGE_SIZE));
  const page = requested > pages ? 1 : requested;
  const data = {
    product: { name: title },
    reviews: {
      averageOverallRating: rating,
      totalReviewCount: count,
      customerReviews: reviews.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((review) => ({
        reviewId: review.id,
        rating: review.rating,
        reviewSubmissionTime: shortDate(review.date),
      })),
      pagination: { next: page < pages ? { url: `sort=submission-desc&page=${page + 1}` } : null },
    },
  };
  const next = JSON.stringify({ props: { pageProps: { initialData: { data } } } });
  return `<script id="__NEXT_DATA__" type="application/json">${next}</script>`;
}

const productPage = ({ title, rating, count }) => `
  <h1 id="main-title">${title}</h1>
  <div data-testid="reviews-and-ratings">
    <div role="group" aria-label="${rating} out of 5 stars rating, ${count.toLocaleString("en-US")} ratings">
      <div data-testid="rating-container"><span>${rating} out of 5 stars</span></div></div>
  </div>`;

function tile({ id, title, rating, count, sponsored }) {
  const path = `/ip/Some-Product/${id}`;
  const redirect = `https://www.walmart.com/sp/track?bt=1&rd=${encodeURIComponent(`https://www.walmart.com${path}`)}`;
  return `
    <div data-item-id="${sponsored ? id : `CODE${id}`}" style="height: 400px">
      <a href="${sponsored ? redirect : `${path}?classType=REGULAR`}"></a>
      <h3 data-automation-id="product-title">${title}</h3>
      <div><div data-testid="product-ratings"><span>${rating} out of 5 stars</span></div>
        <span data-testid="product-reviews" data-value="${count}">${count}</span></div>
    </div>`;
}
