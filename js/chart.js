// One line chart, used for sales and for exchange rates.

import { draw, html } from "./ui.js";

const HEIGHT = 240;
const EDGE = { top: 12, right: 12, bottom: 26 };

const niceStep = (span) => {
  const rough = span / 4;
  const size = 10 ** Math.floor(Math.log10(rough));

  return size * ([1, 2, 2.5, 5, 10].find((one) => one * size >= rough) ?? 10);
};

// `series`: [{ name, kind, values }], where `kind` is a class that carries the colour. Empty values are gaps.
export const lineChart = (element, { labels, series, format, name, zero = false }) => {
  const all = series.flatMap(({ values }) => values).filter((value) => value !== null);
  const high = Math.max(...all);
  const low = zero ? 0 : Math.min(...all);
  const step = niceStep(high - low || high || 1);
  const bottom = Math.floor(low / step) * step;
  const top = Math.ceil(high / step) * step || step;

  const paint = () => {
    const width = element.clientWidth;

    if (!width) {
      return; // the screen is hidden, this runs again when it shows
    }

    // Room for the widest number on the left: 12px digits are about 7.5px wide.
    const start = Math.max(format(top).length, format(bottom + step).length) * 7.5 + 12;
    const x = (index) => start + (index / (labels.length - 1)) * (width - start - EDGE.right);
    const y = (value) => HEIGHT - EDGE.bottom - ((value - bottom) / (top - bottom)) * (HEIGHT - EDGE.top - EDGE.bottom);
    const lines = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, index) => bottom + index * step);
    const ends = [0, Math.round((labels.length - 1) / 2), labels.length - 1];

    const path = (values) =>
      values.map((value, index) => (value === null ? "" : `${index === 0 || values[index - 1] === null ? "M" : "L"}${x(index).toFixed(1)} ${y(value).toFixed(1)}`)).join("");

    draw(
      element,
      html`<ul class="key">${series.map((one) => html`<li><i class="${one.kind}"></i>${one.name}</li>`)}</ul>
        <svg viewBox="0 0 ${width} ${HEIGHT}" height="${HEIGHT}" role="img" aria-label="${name}">
          ${lines.map((value) => html`<line class="grid" x1="${start}" x2="${width - EDGE.right}" y1="${y(value)}" y2="${y(value)}" /><text x="${start - 8}" y="${y(value) + 4}" text-anchor="end">${format(value)}</text>`)}
          ${ends.map((index, place) => html`<text x="${x(index)}" y="${HEIGHT - 6}" text-anchor="${["start", "middle", "end"][place]}">${labels[index]}</text>`)}
          ${series.map((one) => html`<path class="${one.kind}" d="${path(one.values)}" />`)}
          <line class="cross" y1="${EDGE.top}" y2="${HEIGHT - EDGE.bottom}" visibility="hidden" />
        </svg>
        <div class="tip" hidden></div>`,
    );

    const tip = element.querySelector(".tip");
    const cross = element.querySelector(".cross");

    element.querySelector("svg").addEventListener("pointermove", ({ offsetX }) => {
      const share = (offsetX - start) / (width - start - EDGE.right);
      const index = Math.min(Math.max(Math.round(share * (labels.length - 1)), 0), labels.length - 1);

      cross.setAttribute("x1", x(index));
      cross.setAttribute("x2", x(index));
      cross.setAttribute("visibility", "visible");
      draw(
        tip,
        html`<b>${labels[index]}</b>${series.map((one) => (one.values[index] === null ? "" : html`<span><i class="${one.kind}"></i>${one.name}<b>${format(one.values[index])}</b></span>`))}`,
      );
      tip.hidden = false;
      tip.style.left = `${Math.min(Math.max(x(index) - tip.offsetWidth / 2, 0), width - tip.offsetWidth)}px`;
    });
    element.querySelector("svg").addEventListener("pointerleave", () => {
      tip.hidden = true;
      cross.setAttribute("visibility", "hidden");
    });
  };

  element.watcher?.disconnect();
  element.watcher = new ResizeObserver(paint);
  element.watcher.observe(element);
};
