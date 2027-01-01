import { readText } from "./read-document.js";
import { answer, append, ask, count, draw, field, html, numberIn, plural, recall, remember, sample, TABLES, verdict } from "./ui.js";

const PAPERS = {
  order: { name: "Purchase order", sample: "order.csv" },
  receipt: { name: "Goods received", sample: "delivery.csv" },
  invoice: { name: "Invoice", sample: "invoice.csv" },
};

const COLUMNS = { item: "Item code", name: "Description", quantity: "Quantity", unit: "Unit", price: "Price each" };

// The documents may be in any currency, so amounts are shown without a sign.
const money = (value) => new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const limits = recall("match.limits", { price: 2, money: 50 });
const papers = { order: null, receipt: null, invoice: null }; // { lines, source, read: "file" | "pdf" | "photo" }
let root;

const slot = (key) => {
  const paper = papers[key];

  return html`<li class="paper" data-paper="${key}">
    <b>${PAPERS[key].name}</b>
    <small>${paper ? `${paper.source}, ${plural(paper.lines.length, "line")}` : "Nothing yet"}</small>
    <span class="actions">
      <label class="button small">Choose<input type="file" accept="${TABLES},.pdf,image/*" /></label>
      ${paper ? html`<button class="button small" data-edit="${key}">Check lines</button>` : ""}
    </span>
  </li>`;
};

const pair = (before, after, format) =>
  before === null || after === null || before === after ? format(after ?? before ?? 0) : html`${format(before)} <i>to</i> ${format(after)}`;

const fits = (one) =>
  html`<li class="line fits">
    <div><b>${one.name || one.item}</b><small>${one.name ? one.item : ""}</small></div>
    <p>${count(one.billed ?? one.ordered)} at ${money(one.bill_price ?? one.order_price)}</p>
  </li>`;

const line = (one) =>
  html`<li class="line ${one.query ? "bad" : "warn"}">
    <div><b>${one.name || one.item}</b><small>${one.name ? one.item : ""}</small></div>
    <dl>
      <div><dt>Ordered</dt><dd>${one.ordered === null ? "–" : count(one.ordered)}</dd></div>
      <div><dt>Arrived</dt><dd>${one.received === null ? "–" : count(one.received)}</dd></div>
      <div><dt>Billed</dt><dd>${one.billed === null ? "–" : count(one.billed)}</dd></div>
      <div><dt>Price</dt><dd>${pair(one.order_price, one.bill_price, money)}</dd></div>
      <div><dt>To query</dt><dd>${one.query ? money(one.query) : "–"}</dd></div>
    </dl>
    <p>${one.problems.join(". ")}.</p>
  </li>`;

const compare = () =>
  answer(root.querySelector(".answer"), async () => {
    draw(root.querySelector(".papers"), Object.keys(PAPERS).map(slot));

    const missing = Object.keys(PAPERS).filter((key) => !papers[key]);

    if (missing.length > 0) {
      draw(root.querySelector(".lines"), "");
      verdict(root.querySelector(".answer"), {
        main: `Add the ${missing.map((key) => PAPERS[key].name.toLowerCase()).join(" and the ")}`,
        more: "A PDF, a photo, or a CSV or Excel file. I read it here on your device.",
      });

      return;
    }

    const result = await ask("match", {
      order: papers.order.lines,
      receipt: papers.receipt.lines,
      invoice: papers.invoice.lines,
      price_limit: limits.price,
      money_limit: limits.money,
    });

    const read = Object.values(papers).some((paper) => paper.read === "photo" || paper.lines.some((one) => one.doubt));
    const queried = result.lines.filter((one) => one.query).length;
    const notes = result.lines.filter((one) => !one.query && one.problems.length > 0).length;

    verdict(root.querySelector(".answer"), {
      main: result.query ? `Pay ${money(result.pay)}, query ${money(result.query)}` : `Pay all of it: ${money(result.total)}`,
      more: [
        result.query ? `${plural(queried, "line")} out of ${result.lines.length} ${queried === 1 ? "doesn't" : "don't"} match.` : `All ${plural(result.lines.length, "line")} match within your limits.`,
        notes ? `${plural(notes, "other line")} worth a look.` : "",
        read ? "Some lines were read from a picture, so check them before you pay." : "",
      ].join(" "),
      tone: result.query ? "bad" : notes ? "warn" : "good",
    });
    draw(root.querySelector(".lines"), result.lines.map((one) => (one.problems.length > 0 ? line(one) : fits(one))));
  });

const load = async (key, file) => {
  const table = /\.(csv|tsv|txt|xlsx)$/i.test(file.name);

  if (table) {
    papers[key] = { lines: await ask("document", {}, new Uint8Array(await file.arrayBuffer())), source: file.name, read: "file" };

    return;
  }

  verdict(root.querySelector(".answer"), { main: "Reading the document", more: `${file.name}. A photo takes longer than a PDF.`, tone: "wait" });

  const { text, scanned } = await readText(file);

  papers[key] = { lines: await ask("document", { text }), source: file.name, read: scanned ? "photo" : "pdf" };
};

const editorRow = (one) =>
  html`<tr class="${one.doubt ? "doubt" : ""}">
    ${Object.entries(COLUMNS).map(
      ([key, label]) => html`<td><input aria-label="${label}" name="${key}" value="${one[key] ?? ""}" ${key === "quantity" || key === "price" ? html`inputmode="decimal"` : ""} /></td>`,
    )}
    <td><button type="button" class="remove" aria-label="Remove this line">×</button></td>
  </tr>`;

const edit = (key) => {
  const dialog = root.querySelector("dialog");
  const doubts = papers[key].lines.filter((one) => one.doubt).length;

  draw(
    dialog,
    html`<form method="dialog" data-paper="${key}">
      <h3>${PAPERS[key].name}</h3>
      <p>${doubts ? `${plural(doubts, "line")} marked below: quantity times price isn't the amount on the page. Compare with the document.` : "This is what I read. Correct anything that is wrong."}</p>
      <div class="scroll">
        <table>
          <thead><tr>${Object.values(COLUMNS).map((label) => html`<th>${label}</th>`)}<th></th></tr></thead>
          <tbody>${papers[key].lines.map(editorRow)}</tbody>
        </table>
      </div>
      <div class="actions">
        <button class="button main" value="save">Use these lines</button>
        <button class="button" type="button" data-add>Add a line</button>
        <button class="button" value="cancel" formnovalidate>Cancel</button>
      </div>
    </form>`,
  );
  dialog.returnValue = "";
  dialog.showModal();
};

const keepEdits = ({ target: dialog }) => {
  if (dialog.returnValue !== "save") {
    return;
  }

  const key = dialog.querySelector("form").dataset.paper;

  papers[key].lines = [...dialog.querySelectorAll("tbody tr")].flatMap((row) => {
    const input = (name) => row.querySelector(`[name=${name}]`);
    const quantity = numberIn(input("quantity"));

    return quantity === null
      ? []
      : [{ item: input("item").value.trim(), name: input("name").value.trim(), quantity, unit: input("unit").value.trim().toUpperCase(), price: numberIn(input("price")), doubt: false }];
  });
  papers[key].read = "file"; // checked by a person now
  void compare();
};

export const match = {
  id: "match",
  title: "Invoice match",
  job: "Order, delivery and invoice, side by side",
  glyph: html`<path d="M3 5h7v9H3zM14 5h7v9h-7z" /><path d="M8.500 11h7v9h-7z" class="gap" /><path d="M8.500 11h7v9h-7zM11 15h2" />`,
  open(section) {
    root = section;
    draw(
      root,
      html`<div class="answer" aria-live="polite"></div>
        <ul class="papers"></ul>
        <ul class="lines group"></ul>
        <details class="settings">
          <summary>Limits</summary>
          <form class="fields">
            ${field("Price may be above the order by, %", "price", limits.price)} ${field("And by at most, per line", "money", limits.money)}
            <p class="note">The stricter of the two counts. These are starting values, not a standard: use your company's own. Quantities get no margin.</p>
          </form>
        </details>
        <p class="note">The sample documents are made up. For goods received, use the quantity your warehouse counted in, not only the supplier's delivery note. If part of the order was billed before, leave that part out.</p>
        <dialog></dialog>`,
    );
    root.querySelector(".papers").addEventListener("change", ({ target }) => {
      const [file] = target.files;
      const { paper } = target.closest("[data-paper]").dataset;

      void answer(root.querySelector(".answer"), async () => {
        // The sample papers belong together, so your first own document clears them.
        for (const key of Object.keys(papers)) {
          if (papers[key]?.sample) {
            papers[key] = null;
          }
        }

        papers[paper] = null;
        await load(paper, file).finally(() => draw(root.querySelector(".papers"), Object.keys(PAPERS).map(slot)));
        await compare();
      });
    });
    root.addEventListener("click", ({ target }) => {
      if (target.dataset.edit) {
        edit(target.dataset.edit);
      } else if (target.matches(".remove")) {
        target.closest("tr").remove();
      } else if ("add" in target.dataset) {
        append(root.querySelector("dialog tbody"), editorRow({}));
        root.querySelector("dialog tbody tr:last-child input").focus();
      }
    });
    root.querySelector(".fields").addEventListener("input", ({ target }) => {
      const value = numberIn(target);

      if (value !== null) {
        limits[target.name] = value;
        remember("match.limits", limits);
        void compare();
      }
    });
    root.querySelector("dialog").addEventListener("close", keepEdits);
    void answer(root.querySelector(".answer"), async () => {
      await Promise.all(
        Object.entries(PAPERS).map(async ([key, paper]) => {
          papers[key] = { lines: await ask("document", {}, await sample(paper.sample)), source: "Sample", read: "file", sample: true };
        }),
      );
      await compare();
    });
  },
};
