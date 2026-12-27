// Fetching and parsing helpers shared by the site modules. Requests run in the shop's own tab, so
// they use the browser's existing session there.
(() => {
  const RR = (globalThis.RecentReviews ??= {});

  // `code` is one of: signin, blocked, layout, network.
  class ReviewError extends Error {
    constructor(code) {
      super(code);
      this.code = code;
    }
  }

  const parseHtml = (html) => new DOMParser().parseFromString(html, "text/html");

  function parseJson(text) {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  const parseRating = (text) => parseFloat(text) || null;
  const parseCount = (text) => parseInt(text?.replace(/[^\d]/g, ""), 10) || null;

  // Returns the response text, or throws a ReviewError. `refusal(url, text)` lets a site recognize
  // its own sign-in and bot-check pages by returning an error code.
  async function request(path, { refusal, ...init } = {}) {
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
    const code = refusal?.(new URL(response.url || url), text);
    if (code) throw new ReviewError(code);
    if ([403, 412, 429, 503].includes(response.status)) throw new ReviewError("blocked");
    if (!response.ok) throw new ReviewError("network");
    return text;
  }

  Object.assign(RR, { ReviewError, parseHtml, parseJson, parseRating, parseCount, request });
})();
