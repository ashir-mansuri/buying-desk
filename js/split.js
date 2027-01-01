import { splitBar } from "./split-bar.js";
import { answer, ask, count, draw, field, html, money, numberIn, recall, remember, verdict } from "./ui.js";

const NEED = { units: 24_000, loss: 11, limit: 15_000, swing: 35, service: 97.5, holding: 25, order_cost: 90, together: 10, boost: 100 };

const SUPPLIERS = [
  { name: "Rhine Parts", today: 100, price: 7.1, extra: 0.35, lead: 2, spread: 0.4, minimum: 300, capacity: 40_000, stop_chance: 4, stop_weeks: 6 },
  { name: "Pune Components", today: 0, price: 5.2, extra: 1.15, lead: 10, spread: 2, minimum: 2000, capacity: 60_000, stop_chance: 12, stop_weeks: 14 },
  { name: "Lakeside Metalworks", today: 0, price: 7.2, extra: 0.1, lead: 1, spread: 0.3, minimum: 200, capacity: 9000, stop_chance: 6, stop_weeks: 8 },
];

const BLANK = { name: "New supplier", today: 0, price: 0, extra: 0, lead: 4, spread: 1, minimum: 0, capacity: 0, stop_chance: 5, stop_weeks: 8 };

const LABELS = {
  today: ["Share today, %"],
  price: ["Price each"],
  extra: ["Freight and duty each"],
  lead: ["Delivery time, weeks"],
  spread: ["Usually late or early by, weeks"],
  minimum: ["Smallest order, units"],
  capacity: ["Most they can make a year"],
  stop_chance: ["Chance of a long stop a year, %"],
  stop_weeks: ["Length of that stop, weeks"],
};

const state = recall("split", structuredClone({ need: NEED, suppliers: SUPPLIERS }));
let root;
let result = null;
let bar = null;
let asked = 0;

const names = () => state.suppliers.map((supplier) => supplier.name);

const partsOf = (shares) =>
  shares
    .map((share, index) => ({ share, name: names()[index] }))
    .filter(({ share }) => share > 0)
    .toSorted((one, two) => two.share - one.share);

const inWords = (shares) => {
  const parts = partsOf(shares);

  if (parts.length === 1) {
    return `Buy everything from ${parts[0].name}`;
  }

  return `Split it between ${["two", "three", "four"][parts.length - 2]} suppliers`;
};

const explain = () => {
  const { best, current, within, break_even: even } = result;
  const saved = current ? current.total - best.total : 0;
  const parts = partsOf(best.shares);
  const words = parts.length > 1 ? [`${parts.map(({ share, name }) => `${share}% ${name}`).join(", ")}.`] : [];

  if (!within) {
    words.push(`No split keeps one stop below ${money(state.need.limit)}. This one comes closest.`);
  } else if (state.need.limit) {
    words.push(`The cheapest split where one stop can't cost you more than ${money(state.need.limit)}.`);
  } else {
    words.push("The cheapest of every split in steps of 5%.");
  }

  if (current && Math.abs(saved) >= 1) {
    words.push(`${money(Math.abs(saved))} a year ${saved > 0 ? "less" : "more"} than today.`);
  }

  if (even && even.chance > 0) {
    words.push(`On cost alone, splitting only pays if ${names()[even.supplier]} has a long stop in more than ${Math.round(even.chance)}% of years.`);
  }

  return words.join(" ");
};

const row = (label, option, shares = option?.shares) =>
  option
    ? html`<tr>
        <th scope="row">${label}</th>
        <td>${money(option.buy)}</td>
        <td>${money(option.stock)}</td>
        <td>${money(option.risk)}</td>
        <td><b>${money(option.total)}</b></td>
        <td>${money(option.worst)}</td>
        <td><button class="button small" data-shares="${shares}">Try</button></td>
      </tr>`
    : "";

const tryShares = async (shares) => {
  asked += 1;

  const turn = asked;
  const option = await ask("try_split", { need: state.need, suppliers: state.suppliers, shares });

  // Answers can overtake each other during a fast drag. Only the latest one counts.
  if (turn !== asked) {
    return;
  }

  const gap = option.total - result.best.total;
  const over = state.need.limit > 0 && option.worst > state.need.limit;

  draw(
    root.querySelector(".outcome"),
    html`<div><dt>A year costs</dt><dd>${money(option.total)}</dd><small>${Math.abs(gap) < 1 ? "the suggested split" : `${money(Math.abs(gap))} ${gap > 0 ? "more" : "less"} than suggested`}</small></div>
      <div class="${over ? "bad" : ""}"><dt>One stop could cost</dt><dd>${money(option.worst)}</dd><small>${state.need.limit ? (over ? `over your limit of ${money(state.need.limit)}` : "within your limit") : "no limit set"}</small></div>
      <div><dt>Safety stock</dt><dd>${count(Math.round(option.safety))}</dd><small>units, all suppliers together</small></div>`,
  );
  draw(
    root.querySelector(".key"),
    names().map((name, index) => html`<li><i class="series-${index + 1}"></i>${name} <b>${shares[index]}%</b></li>`),
  );
};

const solve = () =>
  answer(root.querySelector(".answer"), async () => {
    const today = state.suppliers.map((supplier) => supplier.today);
    const whole = today.reduce((sum, share) => sum + share, 0).toFixed(1) === "100.0";

    root.querySelector(".today-note").hidden = whole;
    result = await ask("split", { need: state.need, suppliers: state.suppliers, current: whole ? today : null });
    verdict(root.querySelector(".answer"), { main: inWords(result.best.shares), more: explain(), tone: result.within ? "good" : "warn" });
    bar = splitBar(root.querySelector(".split-bar"), { names: names(), limits: result.limits, shares: result.best.shares, change: tryShares });
    draw(
      root.querySelector(".options tbody"),
      html`${row("Suggested", result.best)} ${row("Today", result.current)}
      ${result.alone.map((option, index) => row(`All from ${names()[index]}`, option))}`,
    );
  });

const supplierCard = (supplier, index) =>
  html`<fieldset class="group card" data-index="${index}">
    <legend class="hidden">${supplier.name}</legend>
    <div class="card-head">
      <i class="series-${index + 1}"></i><input name="name" aria-label="Supplier name" value="${supplier.name}" autocomplete="off" />
      ${state.suppliers.length > 2 ? html`<button type="button" class="remove" aria-label="Remove ${supplier.name}">×</button>` : ""}
    </div>
    <div class="fields">${Object.entries(LABELS).map(([key, [label]]) => field(label, key, supplier[key]))}</div>
  </fieldset>`;

const drawSuppliers = () => {
  draw(root.querySelector(".suppliers"), state.suppliers.map(supplierCard));
  root.querySelector("[data-more]").hidden = state.suppliers.length >= 4;
};

const changed = () => {
  remember("split", state);
  void solve();
};

export const split = {
  id: "split",
  title: "Supplier split",
  job: "Who to buy from, and how much",
  glyph: html`<path d="M12 21v-6M12 15 6 8V4M12 15l6-7V4" /><path d="M3.500 6 6 3.500 8.500 6M15.500 6 18 3.500 20.500 6" />`,
  currency: solve,
  open(section) {
    root = section;
    draw(
      root,
      html`<div class="answer" aria-live="polite"></div>
        <div class="group card">
          <div class="split-bar"></div>
          <ul class="key"></ul>
          <dl class="outcome"></dl>
        </div>
        <p class="note">Drag a divider to try your own split.</p>
        <div class="scroll options group">
          <table>
            <thead><tr><th>Split</th><th>Goods</th><th>Stock and orders</th><th>Expected loss</th><th>Year in total</th><th>Worst stop</th><th></th></tr></thead>
            <tbody></tbody>
          </table>
        </div>
        <form>
          <h3>What you need</h3>
          <div class="fields" data-need>
            ${field("Units a year", "units", state.need.units)} ${field("Lost when one unit is missing", "loss", state.need.loss, "Margin, plus what it costs you to let a customer down")}
            ${field("Most you accept to lose in one stop", "limit", state.need.limit, "0 means no limit")}
          </div>
          <h3>Suppliers</h3>
          <p class="note today-note" hidden>The shares today don't add up to 100%, so I can't compare with today.</p>
          <div class="suppliers"></div>
          <div class="actions">
            <button class="button" type="button" data-more>Add a supplier</button>
            <button class="button" type="button" data-reset>Back to the sample</button>
          </div>
          <details class="settings">
            <summary>Assumptions</summary>
            <div class="fields" data-need>
              ${field("Weekly demand swings by, %", "swing", state.need.swing)} ${field("Weeks without running out, %", "service", state.need.service, "50 to 99.9")}
              ${field("Holding stock for a year, % of its cost", "holding", state.need.holding, "25% is a rule of thumb")} ${field("Cost of placing one order", "order_cost", state.need.order_cost)}
              ${field("Others stop at the same time, %", "together", state.need.together, "A port strike or storm can hit several")}
              ${field("Others can raise their volume by, %", "boost", state.need.boost)}
            </div>
          </details>
        </form>
        <p class="note">Sample figures are made up. The chance and length of a stop are guesses for everyone, so try a few values before you trust one answer.</p>`,
    );
    drawSuppliers();

    root.querySelector("form").addEventListener("change", ({ target }) => {
      const card = target.closest("[data-index]");
      const owner = card ? state.suppliers[card.dataset.index] : state.need;
      const value = target.name === "name" ? target.value.trim() || "Supplier" : numberIn(target);
      const service = target.name === "service" && (value < 50 || value > 99.9);

      if (value === null || service) {
        target.value = owner[target.name]; // not a usable number, so put the old one back
      } else {
        owner[target.name] = value;
        changed();
      }
    });
    root.addEventListener("submit", (event) => event.preventDefault());
    root.addEventListener("click", ({ target }) => {
      if (target.dataset.shares) {
        bar.set(target.dataset.shares.split(",").map(Number));
      } else if (target.matches(".remove")) {
        state.suppliers.splice(target.closest("[data-index]").dataset.index, 1);
        drawSuppliers();
        changed();
      } else if ("more" in target.dataset) {
        state.suppliers.push({ ...BLANK });
        drawSuppliers();
        root.querySelector(".suppliers fieldset:last-child input").select();
      } else if ("reset" in target.dataset) {
        Object.assign(state.need, NEED);
        state.suppliers = structuredClone(SUPPLIERS);

        for (const input of root.querySelectorAll("[data-need] input")) {
          input.value = state.need[input.name];
        }

        drawSuppliers();
        changed();
      }
    });
    void solve();
  },
};
