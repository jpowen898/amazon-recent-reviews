# Recent Reviews for Amazon and Walmart

A Chrome and Brave extension that averages a product's most recent reviews (100 by default), so you
can see whether a product with a good overall rating has been getting worse.

- **Product pages:** a badge beside the shop's rating, such as `Recent 3.6 (100) ▼`. The number in
  brackets is how many reviews were used. An arrow appears only for a clear trend.
- **At a glance:** a red stop sign means the recent average is below 4 stars, or more than 0.5 under
  the shop's rating. Anything else gets a green check.
- **Search results:** the same badge on each result, from its latest 20 reviews.
- **Toolbar popup:** the average, the trend, a plot of reviews over time, and averages by period. On
  a search page it lists the results first.

![A product page with the badge beside Amazon's rating and the popup open](docs/product-page.png)

![Search results, each with a badge](docs/search-results.png)

## Install

1. Clone this repo, or download and unzip it.
2. Open `chrome://extensions` (or `brave://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the repo folder.
4. Sign in to Amazon. It only shows its full review list to signed-in users. Walmart needs no sign-in.
5. Reload any Amazon or Walmart tabs that were already open, and pin the extension to the toolbar.

To update, pull the repo and click the reload icon on the extension's card.

It works on amazon.com, amazon.ca, amazon.co.uk, amazon.com.au and walmart.com.

## How it works

The extension loads the shop's own "most recent" review pages from the tab you have open, about
10 reviews per request. There is no server: results are cached in the browser for 24 hours, and a
later refresh only fetches reviews that are new since then.

A trend compares the newer half of the reviews with the older half. It counts as a trend when the
averages differ by at least 0.2 stars and by more than chance would explain (90% confidence).

## Limits

- Recent averages use written reviews. The shop's rating also counts star-only ratings, so compare the
  trend rather than reading every gap between the two numbers as a decline.
- 20 reviews is a small sample. Open the product for a steadier number, or raise the search setting
  in the popup, which makes search pages slower.
- A shop may stop serving reviews before the number you ask for. The badge shows the number used.
- Shops' terms can restrict automated data collection. The extension keeps its requests low: search
  results load two at a time and only when on screen, and it pauses for 10 minutes if a shop refuses
  a request.
- If Walmart asks whether you are a robot, answer it on the page. Badges come back after the pause.
- Shops change their pages often. Everything specific to a shop is in its file under `src/sites`.

## Development

There is no build step. The tests run the extension in Chromium against mock shops:

```bash
npm install
npx playwright-core install chromium
npm test
```

Set `CHROMIUM_PATH` to use a Chromium that is already installed.

## License

[MIT](LICENSE)
