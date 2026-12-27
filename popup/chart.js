// Draws the reviews-over-time plot: one dot per review, a trailing average line, and the
// shop's overall rating as a reference line.
(() => {
  const RR = (globalThis.RecentReviews ??= {});
  const { svg } = RR;

  const WIDTH = 388;
  const HEIGHT = 190;
  const PLOT = { left: 18, right: WIDTH - 28, top: 12, bottom: HEIGHT - 24 };
  const JITTER = 7;
  const DAY = 864e5;

  const formatDate = (date, options) => new Date(date).toLocaleDateString(undefined, { timeZone: "UTC", ...options });

  // A stable vertical offset per review, so that reviews from the same day stay visible.
  function jitter(id) {
    let hash = 0;
    for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
    return ((Math.abs(hash) % 100) / 100 - 0.5) * 2 * JITTER;
  }

  const nearest = (points, date) =>
    points.reduce((best, p) => (Math.abs(p.date - date) < Math.abs(best.date - date) ? p : best));

  // Renders into `container` and returns the trailing window size, or null when there are too
  // few dated reviews to plot.
  function drawChart(container, reviews, storeRating) {
    container.replaceChildren();
    const dated = reviews.filter((r) => r.date);
    if (dated.length < 2) return null;

    const window = Math.max(5, Math.round(dated.length / 5));
    const line = RR.trailingAverage(dated, window);
    const end = dated[0].date;
    const start = Math.min(dated.at(-1).date, end - DAY);
    const x = (date) => PLOT.left + 6 + ((date - start) / (end - start)) * (PLOT.right - PLOT.left - 12);
    const y = (rating) => PLOT.bottom - 10 - ((rating - 1) / 4) * (PLOT.bottom - PLOT.top - 20);

    const root = svg("svg", { width: WIDTH, height: HEIGHT, role: "img", "aria-label": "Review ratings over time" });
    for (let rating = 1; rating <= 5; rating++) {
      root.append(
        svg("line", { x1: PLOT.left, x2: PLOT.right, y1: y(rating), y2: y(rating), stroke: "var(--grid)" }),
        svg("text", { x: PLOT.left - 6, y: y(rating) + 4, "text-anchor": "end" }, String(rating)),
      );
    }

    const longSpan = end - start > 300 * DAY;
    const dateFormat = longSpan ? { month: "short", year: "numeric" } : { month: "short", day: "numeric" };
    const ticks = end - start > 3 * DAY ? [0, 1 / 3, 2 / 3, 1] : [0, 1];
    for (const position of ticks) {
      const date = start + position * (end - start);
      const anchor = position === 0 ? "start" : position === 1 ? "end" : "middle";
      root.append(svg("text", { x: x(date), y: HEIGHT - 6, "text-anchor": anchor }, formatDate(date, dateFormat)));
    }

    for (const review of dated) {
      const cy = y(review.rating) + jitter(review.id);
      root.append(svg("circle", { cx: x(review.date), cy, r: 4, fill: "var(--muted)", "fill-opacity": 0.22 }));
    }
    if (storeRating) {
      const level = y(storeRating);
      root.append(
        svg("line", {
          x1: PLOT.left,
          x2: PLOT.right,
          y1: level,
          y2: level,
          stroke: "var(--muted)",
          "stroke-width": 1.5,
          "stroke-dasharray": "6 4",
        }),
      );
    }
    if (line.length > 1) {
      const points = line.map((p) => `${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
      const stroke = { fill: "none", "stroke-linejoin": "round", "stroke-linecap": "round" };
      root.append(
        svg("polyline", { points, ...stroke, stroke: "var(--surface)", "stroke-width": 6 }),
        svg("polyline", { points, ...stroke, stroke: "var(--series)", "stroke-width": 2.5 }),
      );
      const last = line.at(-1);
      const end = { cx: x(last.date), cy: y(last.value) };
      root.append(
        svg("circle", { ...end, r: 5, fill: "var(--series)", stroke: "var(--surface)", "stroke-width": 2 }),
        svg("text", { x: end.cx + 9, y: end.cy + 4, class: "end-label" }, last.value.toFixed(1)),
      );
    }

    addTooltip(container, root, { dated, line, x, start, end });
    container.prepend(root);
    return window;
  }

  function addTooltip(container, root, { dated, line, x, start, end }) {
    const cursor = svg("line", { y1: PLOT.top, y2: PLOT.bottom, stroke: "var(--axis)", visibility: "hidden" });
    root.append(cursor);
    const tooltip = document.createElement("div");
    tooltip.className = "tooltip";
    tooltip.hidden = true;
    container.append(tooltip);

    root.addEventListener("pointermove", (event) => {
      const offset = event.clientX - root.getBoundingClientRect().left;
      const { date } = nearest(dated, start + ((offset - x(start)) / (x(end) - x(start))) * (end - start));
      const stars = dated.filter((r) => r.date === date).map((r) => `${r.rating}★`);
      const shown = stars.length > 6 ? `${stars.length} reviews` : stars.join(" ");
      const average = line.length && date >= line[0].date ? ` · avg ${nearest(line, date).value.toFixed(1)}` : "";
      tooltip.textContent = `${formatDate(date, { month: "short", day: "numeric", year: "numeric" })}: ${shown}${average}`;
      tooltip.hidden = false;
      const left = Math.min(Math.max(x(date) - tooltip.offsetWidth / 2, 0), WIDTH - tooltip.offsetWidth);
      tooltip.style.left = `${left}px`;
      cursor.setAttribute("x1", x(date));
      cursor.setAttribute("x2", x(date));
      cursor.setAttribute("visibility", "visible");
    });
    root.addEventListener("pointerleave", () => {
      tooltip.hidden = true;
      cursor.setAttribute("visibility", "hidden");
    });
  }

  Object.assign(RR, { drawChart, formatDate });
})();
