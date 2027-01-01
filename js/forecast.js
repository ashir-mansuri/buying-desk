import { lineChart } from "./chart.js";
import { answer, ask, count, day, draw, field, fileButton, html, money, numberIn, percent, plural, recall, remember, sample, TABLES, verdict } from "./ui.js";

const settings = recall("forecast", { lead_time: 2, holding: 0.1, shortage: 2 });
let root;
let sales = null;
let result = null;

const learned = () => result.methods.find((method) => method.id === "learned");
const simple = () => result.methods.find((method) => method.id !== "learned"); // sorted, so the first is the cheapest

const judge = () => {
  const gap = simple().cost - learned().cost;
  const close = Math.abs(gap) < 0.03 * simple().cost;
  const weeks = result.season === 12 ? "month" : "week";
  const period = plural(result.test, weeks);

  if (close) {
    return { main: "It's a draw", more: `Over ${period}, machine learning and “${simple().name.toLowerCase()}” cost within 3% of each other. Take the simple one, because everyone can check it.`, tone: "warn" };
  }

  return gap > 0
    ? { main: `Machine learning saves ${money(gap)}`, more: `Over ${period} it cost ${percent(gap / simple().cost)} less in stock than “${simple().name.toLowerCase()}”, the best simple forecast.`, tone: "good" }
    : { main: "The simple forecast wins", more: `Over ${period}, “${simple().name.toLowerCase()}” cost ${money(-gap)} less in stock than machine learning.`, tone: "good" };
};

const kind = (method) => (method.id === "learned" ? "series-1" : method === simple() ? "series-2" : "quiet");

const drawItem = () => {
  const item = root.querySelector("[name=item]").value;
  const from = Math.max(result.start - result.season, 0);
  const gap = Array.from({ length: result.start - from }, () => null);
  const best = simple();

  lineChart(root.querySelector(".chart"), {
    name: `Sales and forecasts for ${item}`,
    labels: result.labels.slice(from).map(day),
    format: (value) => count(Math.round(value * 10) / 10),
    zero: true,
    series: [
      { name: "Sold", kind: "ink", values: result.history[item].slice(from) },
      { name: "Machine learning", kind: "series-1", values: [...gap, ...result.lines.learned[item]] },
      { name: best.name, kind: "series-2", values: [...gap, ...result.lines[best.id][item]] },
    ],
  });
};

const show = () => {
  const most = Math.max(...result.methods.map((method) => method.cost));
  const weeks = result.season === 12 ? "months" : "weeks";

  verdict(root.querySelector(".answer"), judge());
  draw(
    root.querySelector(".bars"),
    result.methods.map(
      (method) =>
        html`<li title="${method.name}: ${money(method.holding)} for stock kept, ${money(method.shortage)} for sales missed">
          <span>${method.name}</span>
          <i class="${kind(method)}" style="width:${(method.cost / most) * 100}%"></i>
          <b>${money(method.cost)}</b>
        </li>`,
    ),
  );
  draw(
    root.querySelector(".scores tbody"),
    result.methods.map(
      (method) =>
        html`<tr>
          <th scope="row">${method.name}</th>
          <td>${money(method.cost)}</td>
          <td>${money(method.holding)}</td>
          <td>${money(method.shortage)}</td>
          <td>${method.error === null ? "–" : percent(method.error, 1)}</td>
          <td>${method.lean === null ? "–" : `${method.lean > 0 ? "+" : ""}${percent(method.lean, 1)}`}</td>
        </tr>`,
    ),
  );
  draw(
    root.querySelector(".how"),
    html`Each forecast had to order for the next ${result.span} ${weeks}, ${result.test} times in a row, seeing only older sales. Each one kept safety stock based on its own past errors, aiming
    not to run out in ${percent(result.target)} of ${weeks}.`,
  );

  const chosen = root.querySelector("[name=item]").value;

  draw(
    root.querySelector("[name=item]"),
    Object.keys(result.history).map((item) => html`<option ${item === chosen ? "selected" : ""}>${item}</option>`),
  );
  root.querySelector(".results").hidden = false;
  drawItem();
};

const run = () =>
  answer(root.querySelector(".answer"), async () => {
    if (sales) {
      result = await ask("forecast", { sales, ...settings });
      show();
    }
  });

const load = (bytes, name) =>
  answer(root.querySelector(".answer"), async () => {
    const own = await bytes;

    sales = null;
    root.querySelector(".results").hidden = true;
    sales = await ask("sales", {}, own);
    root.querySelector(".source").textContent = name;
    result = await ask("forecast", { sales, ...settings });
    show();
  });

export const forecast = {
  id: "forecast",
  title: "Forecast test",
  job: "Does machine learning earn its keep?",
  glyph: html`<path d="M4 4v16h16" /><path d="m7 15 4-5 3 3 6-7" />`,
  currency: () => result && show(),
  open(section) {
    root = section;
    draw(
      root,
      html`<div class="answer" aria-live="polite"></div>
        <div class="actions">${fileButton("Test on my sales", TABLES, "main")}<button class="button" data-sample>Use the sample</button></div>
        <p class="note">Showing <span class="source">the sample</span>. Your file needs three columns: item, date and quantity. Two and a half years of weekly or daily sales, or four years of monthly ones, is enough.</p>
        <div class="results" hidden>
          <h3>What each forecast cost in stock</h3>
          <div class="group card"><ol class="bars"></ol></div>
          <p class="note how"></p>
          <div class="heading"><h3>Against real sales</h3><select name="item" aria-label="Item"></select></div>
          <div class="group card"><div class="chart"></div></div>
          <details class="settings">
            <summary>All the scores</summary>
            <div class="scroll">
              <table class="scores">
                <thead><tr><th>Forecast</th><th>Cost in total</th><th>Stock kept</th><th>Sales missed</th><th>Off by</th><th>Leans</th></tr></thead>
                <tbody></tbody>
              </table>
            </div>
            <p class="note">“Off by” is the average miss as a share of sales. “Leans” shows a habit of forecasting too much (+) or too little (−).</p>
          </details>
        </div>
        <h3>Your costs</h3>
        <form class="fields">
          ${field("Delivery time, in weeks (or months)", "lead_time", settings.lead_time, "0 to 8")} ${field("Keeping one unit for one week", "holding", settings.holding)}
          ${field("Being one unit short", "shortage", settings.shortage)}
        </form>`,
    );
    root.querySelector(".actions").addEventListener("change", async ({ target }) => {
      const [file] = target.files;

      target.value = "";
      void load(file.arrayBuffer().then((data) => new Uint8Array(data)), file.name);
    });
    root.querySelector("[data-sample]").addEventListener("click", () => load(sample("sales.csv"), "made-up sample data"));
    root.querySelector("[name=item]").addEventListener("change", drawItem);
    root.querySelector("form").addEventListener("change", ({ target }) => {
      const value = numberIn(target);
      const usable = target.name === "lead_time" ? Number.isInteger(value) && value <= 8 : value > 0;

      if (value !== null && usable) {
        settings[target.name] = value;
        remember("forecast", settings);
        void run();
      } else {
        target.value = settings[target.name];
      }
    });
    root.querySelector("form").addEventListener("submit", (event) => event.preventDefault());
    void load(sample("sales.csv"), "made-up sample data");
  },
};
