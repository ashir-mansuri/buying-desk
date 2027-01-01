// The bar you drag to divide a year's order. It follows the finger exactly, resists at a limit,
// and settles on the nearest 5% with the speed it had when you let go.

import { draw, html } from "./ui.js";

const STEP = 5;
const FREQUENCY = (2 * Math.PI) / 0.35; // settles in about a third of a second, with no bounce

const rubber = (over) => (over * 20 * 0.55) / (20 + 0.55 * Math.abs(over));
const snap = (value) => Math.round(value / STEP) * STEP;
const clamp = (value, [low, high]) => Math.min(Math.max(value, low), high);

// `bar.edges` are the places of the dividers, in percent from the left.
export const splitBar = (element, { names, limits, shares, change }) => {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let edges = [];
  let frame = 0;
  let told = "";

  const sharesAt = (places) => names.map((_, index) => (places[index] ?? 100) - (places[index - 1] ?? 0));

  // How far one divider can go without pushing a neighbour below zero or past its capacity.
  const room = (index) => {
    const before = edges[index - 1] ?? 0;
    const after = edges[index + 1] ?? 100;

    return [Math.max(before, after - limits[index + 1]), Math.min(after, before + limits[index])];
  };

  const paint = () => {
    const now = sharesAt(edges);

    for (const [index, part] of [...element.querySelectorAll(".part")].entries()) {
      part.style.flexGrow = Math.max(now[index], 0);
      part.textContent = (now[index] / 100) * element.clientWidth > 56 ? `${snap(now[index])}%` : "";
    }

    for (const [index, handle] of [...element.querySelectorAll("button")].entries()) {
      handle.style.left = `${edges[index]}%`;
      handle.setAttribute("aria-valuenow", snap(clamp(edges[index], [0, 100])));
      handle.setAttribute("aria-valuetext", `${names[index]} ${snap(now[index])}%, ${names[index + 1]} ${snap(now[index + 1])}%`);
    }

    const settled = sharesAt(edges.map((edge, index) => snap(clamp(edge, room(index)))));

    if (String(settled) !== told) {
      told = String(settled);
      change(settled);
    }
  };

  const settle = (index, speed) => {
    const limit = room(index);
    // Where the flick would come to rest, then the nearest step to that.
    const target = clamp(snap(edges[index] + speed * 0.099), limit);
    const offset = edges[index] - target;
    const begin = performance.now();

    const move = (now) => {
      const time = Math.max(now - begin, 0) / 1000;
      const left = (offset + (speed + FREQUENCY * offset) * time) * Math.exp(-FREQUENCY * time);

      edges[index] = time > 1 || calm.matches ? target : target + left;
      paint();

      if (edges[index] !== target) {
        frame = requestAnimationFrame(move);
      }
    };

    frame = requestAnimationFrame(move);
  };

  const grab = (event) => {
    const index = Number(event.target.dataset.index);
    const { left, width } = element.getBoundingClientRect();
    const place = ({ clientX }) => ((clientX - left) / width) * 100;
    const offset = place(event) - edges[index]; // keep the divider under the spot that was touched
    const trail = [{ at: event.timeStamp, place: place(event) }];

    event.preventDefault();
    event.target.focus();
    event.target.setPointerCapture(event.pointerId);
    cancelAnimationFrame(frame);

    const follow = (moved) => {
      const wanted = place(moved) - offset;
      const limit = room(index);
      const inside = clamp(wanted, limit);

      edges[index] = inside + rubber(wanted - inside);
      trail.push({ at: moved.timeStamp, place: place(moved) });
      paint();
    };

    const release = ({ timeStamp }) => {
      const recent = trail.filter(({ at }) => timeStamp - at < 80);
      const [first] = recent;
      const last = recent.at(-1);
      const speed = recent.length > 1 && last.at > first.at ? ((last.place - first.place) / (last.at - first.at)) * 1000 : 0;

      event.target.removeEventListener("pointermove", follow);
      event.target.removeEventListener("pointerup", release);
      event.target.removeEventListener("pointercancel", release);
      settle(index, speed);
    };

    event.target.addEventListener("pointermove", follow);
    event.target.addEventListener("pointerup", release);
    event.target.addEventListener("pointercancel", release);
  };

  const press = (event) => {
    const move = { ArrowLeft: -STEP, ArrowDown: -STEP, ArrowRight: STEP, ArrowUp: STEP }[event.key];

    if (move) {
      const index = Number(event.target.dataset.index);

      event.preventDefault();
      cancelAnimationFrame(frame);
      edges[index] = clamp(snap(edges[index]) + move, room(index));
      paint();
    }
  };

  const set = (next) => {
    cancelAnimationFrame(frame);
    edges = names.slice(1).map((_, index) => next.slice(0, index + 1).reduce((sum, share) => sum + share, 0));
    paint();
  };

  draw(
    element,
    html`<div class="parts">${names.map((_, index) => html`<div class="part series-${index + 1}"></div>`)}</div>
      ${names
        .slice(1)
        .map(
          (name, index) =>
            html`<button type="button" role="slider" aria-label="Divide between ${names[index]} and ${name}" aria-valuemin="0" aria-valuemax="100" data-index="${index}"></button>`,
        )}`,
  );

  for (const handle of element.querySelectorAll("button")) {
    handle.addEventListener("pointerdown", grab);
    handle.addEventListener("keydown", press);
  }

  set(shares);

  return { set };
};
