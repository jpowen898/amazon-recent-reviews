# Recent Reviews for Amazon

A Chrome and Brave extension that averages a product's most recent reviews (100 by default), so you
can see whether a product with a good overall rating has been getting worse.

- **Product pages:** a badge beside Amazon's rating, such as `Recent 4.0 (100) ▼`. The number in
  brackets is how many reviews were used. An arrow appears only for a clear trend.
- **Search results:** the same badge on each result, from its latest 20 reviews.
- **Toolbar popup:** the average, the trend, a plot of reviews over time, and averages by period. On
  a search page it lists the results first.

## Install

1. Clone this repo, or download and unzip it.
2. Open `chrome://extensions` (or `brave://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the repo folder.
4. Sign in to Amazon. Amazon only shows its full review list to signed-in users.
5. Reload any Amazon tabs that were already open, and pin the extension to the toolbar.

To update, pull the repo and click the reload icon on the extension's card.

It works on amazon.com, amazon.ca, amazon.co.uk and amazon.com.au.

## How it works

The extension loads Amazon's own "most recent" review pages from the Amazon tab you have open, about
10 reviews per request. There is no server: results are cached in the browser for 24 hours, and a
later refresh only fetches reviews that are new since then.

A trend compares the newer half of the reviews with the older half. It counts as a trend when the
averages differ by at least 0.2 stars and by more than chance would explain (90% confidence).

## Limits

- Recent averages use written reviews. Amazon's rating also counts star-only ratings, so compare the
  trend rather than reading every gap between the two numbers as a decline.
- 20 reviews is a small sample. Open the product for a steadier number, or raise the search setting
  in the popup, which makes search pages slower.
- Amazon may stop serving reviews before the number you ask for. The badge shows the number used.
- Amazon's terms restrict automated data collection. The extension keeps its requests low: search
  results load two at a time and only when on screen, and it pauses for 10 minutes if Amazon refuses
  a request.
- Amazon changes its pages often. The page parsing is in `src/amazon.js`.

## Development

There is no build step. The tests run the extension in Chromium against a mock Amazon:

```bash
npm install
npx playwright-core install chromium
npm test
```

Set `CHROMIUM_PATH` to use a Chromium that is already installed.
