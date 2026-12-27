// The stop sign and check drawn on badges and in the popup.
(() => {
  const RR = (globalThis.RecentReviews ??= {});

  const SVG = "http://www.w3.org/2000/svg";

  function svg(name, attributes = {}, text) {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    if (text) element.textContent = text;
    return element;
  }

  const SHAPES = {
    stop: () => [
      svg("path", { d: "M7.4 1h9.2L23 7.4v9.2L16.6 23H7.4L1 16.6V7.4z", fill: "#dc3c3d" }),
      svg("path", {
        d: "M8 2.6h8L21.4 8v8L16 21.4H8L2.6 16V8z",
        fill: "none",
        stroke: "#fff",
        "stroke-width": 1.1,
      }),
      svg("path", {
        // The letters S, T, O and P, drawn as strokes so that they stay crisp when small.
        d: "M7.6 9.9c-.5-.7-2.4-.7-2.4.6 0 1.5 2.5 1 2.5 2.7 0 1.3-2.1 1.3-2.7.4M8.9 9.500h3M10.4 9.500v5M12.7 11.200v1.600c0 2.3 2.7 2.3 2.7 0v-1.600c0-2.3-2.7-2.3-2.7 0M16.9 14.500v-5h1c1.9 0 1.9 2.8 0 2.800h-1",
        fill: "none",
        stroke: "#fff",
        "stroke-width": 1.15,
      }),
    ],
    check: () => [
      svg("circle", { cx: 12, cy: 12, r: 11, fill: "#0a8f1f" }),
      svg("path", {
        d: "M6.8 12.500l3.6 3.6 6.9-7.6",
        fill: "none",
        stroke: "#fff",
        "stroke-width": 2.6,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    ],
  };

  const LABELS = { stop: "Stop", check: "Good" };

  function icon(sign, className = "rr-icon") {
    const element = svg("svg", { viewBox: "0 0 24 24", class: className, role: "img", "aria-label": LABELS[sign] });
    element.append(...SHAPES[sign]());
    return element;
  }

  Object.assign(RR, { icon, svg });
})();
