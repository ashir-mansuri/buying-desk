import { count } from "./count.js";
import { forecast } from "./forecast.js";
import { match } from "./match.js";
import { rates } from "./rates.js";
import { records } from "./records.js";
import { split } from "./split.js";
import { draw, home, html, remember } from "./ui.js";

const SCREENS = [records, match, split, forecast, rates, count];
const CURRENCIES = ["CAD", "INR", "EUR", "USD", "GBP"];
const wide = matchMedia("(min-width: 860px)");
const side = document.querySelector("#side");
const main = document.querySelector("#main");
const opened = new Map();

draw(
  document.querySelector("#tools"),
  SCREENS.map(
    (screen) =>
      html`<li>
        <a href="#${screen.id}"
          ><svg viewBox="0 0 24 24" aria-hidden="true">${screen.glyph}</svg><span><b>${screen.title}</b><small>${screen.job}</small></span></a
        >
      </li>`,
  ),
);

draw(
  document.querySelector("#currency"),
  CURRENCIES.map((code) => html`<option ${code === home.code ? "selected" : ""}>${code}</option>`),
);

document.querySelector("#currency").addEventListener("change", ({ target }) => {
  home.code = target.value;
  remember("currency", home.code);

  for (const screen of SCREENS) {
    if (opened.has(screen.id)) {
      screen.currency?.();
    }
  }
});

const route = () => {
  const wanted = SCREENS.find((screen) => screen.id === location.hash.slice(1));
  const screen = wanted ?? (wide.matches ? SCREENS[0] : null);

  document.body.classList.toggle("open", Boolean(wanted));
  // On a phone one of the two panes is off screen. Keep the keyboard and screen readers out of it.
  side.inert = !wide.matches && Boolean(wanted);
  main.inert = !wide.matches && !wanted;

  if (!screen) {
    document.title = "Buying Desk";

    return;
  }

  if (!opened.has(screen.id)) {
    const section = document.createElement("section");

    section.id = `screen-${screen.id}`;
    document.querySelector("#screens").append(section);
    opened.set(screen.id, section);
    screen.open(section);
  }

  for (const [id, section] of opened) {
    section.hidden = id !== screen.id;
  }

  for (const link of document.querySelectorAll("#tools a")) {
    if (link.hash === `#${screen.id}`) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }

  document.querySelector("#bar-title").textContent = screen.title;
  document.title = `${screen.title} · Buying Desk`;
  main.scrollTo(0, 0);
};

addEventListener("hashchange", route);

wide.addEventListener("change", route);

route();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {}); // the app works without it, only not offline
}
