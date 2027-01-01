import { lineChart } from "./chart.js";
import { answer, ask, count, day, draw, field, home, html, money, numberIn, plural, recall, remember, verdict } from "./ui.js";

const FOREIGN = ["USD", "EUR", "INR", "CNY", "GBP", "JPY", "TWD", "MXN", "CHF"];
const CURRENCIES = [...FOREIGN, "CAD"];
const SOURCE = `https://www.bankofcanada.ca/valet/observations/${FOREIGN.map((code) => `FX${code}CAD`).join(",")}/json?recent=500`; // about two years of working days

const SAMPLE = [
  { name: "Brake pads, Pune Components", currency: "INR", agreed_price: 310, price_now: 325, units: 15_600, ago: 125 },
  { name: "Tyres, Rhine Tyre Works", currency: "EUR", agreed_price: 14.2, price_now: 14.2, units: 4000, ago: 200 },
  { name: "Spokes, Formosa Spoke", currency: "USD", agreed_price: 0.38, price_now: 0.36, units: 90_000, ago: 90 },
];

const state = recall("rates", { deals: null, limit: 2 });
let root;
let reply = null;
let result = null;
let chosen = 0;

const signed = (value, digits = 1) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(digits)}%`;

const fetchRates = async () => {
  try {
    const answered = await fetch(SOURCE);

    if (!answered.ok) {
      throw new Error("no rates");
    }

    reply = await answered.json();
    remember("rates.reply", { observations: reply.observations });
  } catch {
    reply = recall("rates.reply", null);

    if (!reply) {
      throw new Error("The Bank of Canada's rates didn't load. Check your connection, then open this page again.");
    }
  }
};

const part = (value, deal) => (deal.before ? (value / deal.before) * 100 : 0);

const dealRow = (deal, index) => {
  const most = Math.max(...result.deals.map((one) => Math.max(Math.abs(part(one.supplier, one)), Math.abs(part(one.currency_part, one)))), 1);

  const change = (label, value) =>
    html`<div class="push"><span>${label}</span><span class="track"><i class="${value < 0 ? "down" : "up"}" style="width:${(Math.abs(value) / most) * 50}%"></i></span><b>${signed(value)}</b></div>`;

  return html`<li class="line ${index === chosen ? "chosen" : ""}">
    <div class="deal-head">
      <button class="plain" data-show="${index}"><b>${deal.name}</b><small>${deal.currency} ${count(deal.agreed_price)} agreed ${day(deal.agreed_on)}, now ${count(deal.price_now)}</small></button>
      <p class="${deal.alert ? (deal.change > 0 ? "bad" : "good") : ""}"><b>${signed(deal.change)}</b><small>${deal.year >= 0 ? "+" : "−"}${money(Math.abs(deal.year))} a year</small></p>
    </div>
    ${change("Supplier", part(deal.supplier, deal))} ${change("Currency", part(deal.currency_part, deal))}
    <div class="actions"><button class="button small" data-edit="${index}">Change</button></div>
  </li>`;
};

const drawChart = () => {
  const deal = result.deals[chosen];
  const box = root.querySelector(".rate-chart");

  box.hidden = !deal || deal.currency === home.code;

  if (!box.hidden) {
    const start = Math.max(result.days.findLastIndex((one) => one <= deal.agreed_on), 0);
    const values = result.history[deal.currency].slice(start);
    const places = Math.max(2, 3 - Math.floor(Math.log10(deal.now)));

    root.querySelector(".rate-title").textContent = `${deal.currency} in ${home.code} since the price was agreed`;
    lineChart(root.querySelector(".chart"), {
      name: `One ${deal.currency} in ${home.code}`,
      labels: result.days.slice(start).map(day),
      format: (value) => value.toFixed(places),
      series: [{ name: `1 ${deal.currency} in ${home.code}`, kind: "series-1", values }],
    });
  }
};

const show = () => {
  const loud = result.deals.filter((deal) => deal.alert);
  const year = result.deals.reduce((sum, deal) => sum + deal.year, 0);
  const worst = loud.toSorted((one, two) => Math.abs(two.year) - Math.abs(one.year))[0];
  const cause = worst && Math.abs(worst.supplier) > Math.abs(worst.currency_part) ? "mostly the supplier's own price" : "mostly the exchange rate";

  verdict(root.querySelector(".answer"), {
    main: worst ? `${plural(loud.length, "price")} moved more than ${state.limit}%` : "No price has really moved",
    more: worst
      ? `The biggest is ${worst.name}: ${signed(worst.change)}, ${cause}. Together your prices cost ${money(Math.abs(year))} a year ${year > 0 ? "more" : "less"} than agreed.`
      : result.deals.length > 0
        ? `Every price is within ${state.limit}% of what you agreed, in ${home.code}.`
        : "Add a price you agreed with a supplier to start.",
    tone: worst ? (worst.change > 0 ? "bad" : "good") : "good",
  });
  draw(root.querySelector(".deals"), result.deals.map(dealRow));
  root.querySelector(".today").textContent = `Bank of Canada daily rates, last one from ${day(result.today)}. They are averages for information, not the rate your bank gives you.`;
  drawChart();
};

const run = () =>
  answer(root.querySelector(".answer"), async () => {
    if (!reply) {
      await fetchRates();
    }

    if (!state.deals) {
      // The sample deals were agreed some working days ago, whatever today is.
      const days = reply.observations.map(({ d }) => d).toSorted();

      state.deals = SAMPLE.map(({ ago, ...deal }) => ({ ...deal, agreed_on: days.at(-1 - ago) }));
    }

    result = await ask("watch", { reply, home: home.code, deals: state.deals, limit: state.limit });
    chosen = Math.min(chosen, Math.max(result.deals.length - 1, 0));
    show();
  });

const edit = (index) => {
  const deal = state.deals[index] ?? { name: "", currency: "USD", agreed_price: "", price_now: "", units: "", agreed_on: result?.today ?? "" };
  const dialog = root.querySelector("dialog");

  draw(
    dialog,
    html`<form method="dialog" data-index="${index}">
      <h3>${state.deals[index] ? "Change this price" : "Add a price"}</h3>
      <div class="fields">
        <label class="field"><span>What and from whom</span><input name="name" value="${deal.name}" required autocomplete="off" /></label>
        <label class="field"
          ><span>Supplier's currency</span><select name="currency">${CURRENCIES.map((code) => html`<option ${code === deal.currency ? "selected" : ""}>${code}</option>`)}</select></label
        >
        ${field("Price agreed", "agreed_price", deal.agreed_price)}
        <label class="field"><span>Agreed on</span><input name="agreed_on" type="date" value="${deal.agreed_on}" required /></label>
        ${field("Price now", "price_now", deal.price_now)} ${field("Units a year", "units", deal.units)}
      </div>
      <p class="problem" role="alert"></p>
      <div class="actions">
        <button class="button main" value="save">Save</button>
        ${state.deals[index] ? html`<button class="button" value="remove" formnovalidate>Remove</button>` : ""}
        <button class="button" value="cancel" formnovalidate>Cancel</button>
      </div>
    </form>`,
  );
  dialog.returnValue = "";
  dialog.showModal();
};

const save = (event) => {
  const form = event.target;
  const { index } = form.dataset;

  if (event.submitter.value === "remove") {
    state.deals.splice(index, 1);
  } else if (event.submitter.value === "save") {
    const [agreed, now, units] = ["agreed_price", "price_now", "units"].map((name) => numberIn(form.elements[name]));

    if (!agreed || now === null || units === null) {
      event.preventDefault();
      form.querySelector(".problem").textContent = "Fill in both prices and the units a year as plain numbers.";

      return;
    }

    state.deals[index] = {
      name: form.elements.name.value.trim(),
      currency: form.elements.currency.value,
      agreed_on: form.elements.agreed_on.value,
      agreed_price: agreed,
      price_now: now,
      units,
    };
  } else {
    return;
  }

  remember("rates", state);
  void run();
};

export const rates = {
  id: "rates",
  title: "Rate watch",
  job: "Supplier's price rise, or only the currency?",
  glyph: html`<path d="M4 9h14l-4-4M20 15H6l4 4" />`,
  currency: run,
  open(section) {
    root = section;
    draw(
      root,
      html`<div class="answer" aria-live="polite"></div>
        <ul class="deals group"></ul>
        <div class="actions"><button class="button main" data-edit="new">Add a price</button></div>
        <div class="rate-chart" hidden><h3 class="rate-title"></h3><div class="group card"><div class="chart"></div></div></div>
        <details class="settings">
          <summary>When to warn</summary>
          <form class="fields">${field("Warn when a price moves by, %", "limit", state.limit)}</form>
        </details>
        <p class="note today"></p>
        <p class="note">The first three prices are made up. Yours are kept in this browser only.</p>
        <dialog></dialog>`,
    );
    root.addEventListener("click", ({ target }) => {
      const button = target.closest("button");

      if (button?.dataset.edit && state.deals) {
        edit(button.dataset.edit === "new" ? state.deals.length : Number(button.dataset.edit));
      } else if (button?.dataset.show) {
        chosen = Number(button.dataset.show);
        show();
      }
    });
    root.querySelector("dialog").addEventListener("submit", save);
    root.querySelector(".settings form").addEventListener("submit", (event) => event.preventDefault());
    root.querySelector(".settings form").addEventListener("change", ({ target }) => {
      state.limit = numberIn(target) ?? state.limit;
      target.value = state.limit;
      remember("rates", state);
      void run();
    });
    void run();
  },
};
