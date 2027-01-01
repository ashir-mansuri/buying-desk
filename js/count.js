import { startScanner } from "./scan.js";
import { answer, ask, count as show, draw, fileButton, html, money, numberIn, percent, plural, recall, remember, sample, saveTable, TABLES, verdict } from "./ui.js";

// { items: [{ code, name, place, book, class, cost, counted }], open, source }
const state = recall("count", { items: [], open: null, source: "" });
let root;
let stop = null;
let revealed = false;

const same = (code) => code.trim().replace(/^0+/, "").toUpperCase();
const find = (code) => state.items.find((item) => same(item.code) === same(code));
const counted = () => state.items.filter((item) => item.counted !== undefined);

const save = () => {
  if (!remember("count", state)) {
    root.querySelector(".problem").textContent = "This browser isn't saving your count. Save the list before you close the page.";
  }
};

const drawList = () => {
  const done = counted().length;

  if (!revealed) {
    verdict(root.querySelector(".answer"), {
      main: state.items.length === 0 ? "Load a list or start scanning" : `${done} of ${state.items.length} counted`,
      more: done === 0 ? "Each scan adds one. Or open an item and type how many there are." : "The system's quantity stays hidden until you finish, so nobody counts towards it.",
    });
    draw(
      root.querySelector(".items"),
      state.items.map(
        (item) =>
          html`<li class="line ${item.code === state.open ? "chosen" : ""}">
            <button class="plain" data-open="${item.code}">
              <span><b>${item.name}</b><small>${item.place ? `${item.place} · ` : ""}${item.code}</small></span>
              <b class="tail">${item.counted === undefined ? "–" : show(item.counted)}</b>
            </button>
          </li>`,
      ),
    );
  }

  root.querySelector("[data-finish]").hidden = done === 0;
  root.querySelector("[data-finish]").textContent = revealed ? "Back to counting" : "Show the differences";
  root.querySelector("[data-save]").hidden = done === 0;
  root.querySelector("[data-clear]").hidden = state.items.length === 0;

  // A new list would wipe the count, so that goes through "Start over", which asks first.
  for (const button of root.querySelectorAll(".new-list")) {
    button.hidden = done > 0;
  }

  root.querySelector(".note.source").textContent = state.source;
};

const drawOpen = () => {
  const item = state.open === null || revealed ? undefined : find(state.open);

  root.querySelector(".current").hidden = !item;

  if (item) {
    draw(
      root.querySelector(".current"),
      html`<div><b>${item.name}</b><small>${item.place ? `${item.place} · ` : ""}${item.code}</small></div>
        <div class="stepper">
          <button data-step="-1" aria-label="One less">−</button>
          <input aria-label="Counted" inputmode="decimal" value="${item.counted ?? 0}" />
          <button data-step="1" aria-label="One more">+</button>
        </div>`,
    );
  }
};

const redraw = () => {
  drawOpen();
  drawList();
};

const setCount = (code, value) => {
  const item = find(code);

  if (value === null) {
    return;
  }

  item.counted = Math.max(value, 0);
  save();
  root.querySelector(".current input").value = item.counted;
  drawList();
};

const scanned = (code) => {
  if (!code.trim()) {
    return;
  }

  let item = find(code);

  if (!item) {
    item = { code: code.trim(), name: "Not on the list", place: "", book: 0, class: "", cost: 0 };
    state.items.unshift(item);
  }

  item.counted = (item.counted ?? 0) + 1;
  state.open = item.code;
  revealed = false;
  save();
  redraw();
  navigator.vibrate?.(40);

  // Restart the flash even when the same item is scanned twice in a row.
  const card = root.querySelector(".current");

  card.classList.remove("hit");
  card.getBoundingClientRect();
  card.classList.add("hit");
};

const camera = async () => {
  const button = root.querySelector("[data-scan]");
  const box = root.querySelector(".camera");

  if (stop) {
    stop();
    stop = null;
    box.hidden = true;
    button.textContent = "Scan with the camera";

    return;
  }

  root.querySelector(".problem").textContent = "";
  button.disabled = true;
  button.textContent = "Starting the camera";

  try {
    box.hidden = false;
    stop = await startScanner(box.querySelector("video"), scanned);
    button.textContent = "Stop the camera";
  } catch (error) {
    box.hidden = true;
    button.textContent = "Scan with the camera";
    root.querySelector(".problem").textContent = error.message;
  }

  button.disabled = false;
};

const reveal = () =>
  answer(root.querySelector(".answer"), async () => {
    const result = await ask("differences", { items: state.items });
    const off = result.lines.filter((line) => !line.ok).length;

    revealed = true;
    redraw();
    verdict(root.querySelector(".answer"), {
      main: off ? `Count ${plural(off, "item")} again` : "Every count is within limits",
      more: `${percent(result.accuracy)} of the counted records are right. Stock is ${money(Math.abs(result.net))} ${result.net < 0 ? "less" : "more"} than the system says, and all the differences together come to ${money(result.gross)}.${result.left ? ` ${plural(result.left, "item")} not counted yet.` : ""}`,
      tone: off ? "bad" : "good",
    });
    draw(
      root.querySelector(".items"),
      result.lines.map(
        (line) =>
          html`<li class="line ${line.ok ? "" : "bad"}">
            <div><b>${line.name}</b><small>${line.place ? `${line.place} · ` : ""}${line.code} · ${line.class ? `class ${line.class}` : "no class"}</small></div>
            <dl>
              <div><dt>System</dt><dd>${show(line.book)}</dd></div>
              <div><dt>Counted</dt><dd>${show(line.counted)}</dd></div>
              <div><dt>Difference</dt><dd>${line.gap > 0 ? "+" : ""}${show(line.gap)}</dd></div>
              <div><dt>Value</dt><dd>${money(line.value, 2)}</dd></div>
            </dl>
          </li>`,
      ),
    );
  });

const load = (bytes, source) =>
  answer(root.querySelector(".answer"), async () => {
    state.items = await ask("stock", {}, await bytes);
    state.open = null;
    state.source = source;
    revealed = false;
    save();
    redraw();
  });

const act = {
  scan: camera,
  sample: () => load(sample("stock.csv"), "This is a made-up sample list. Type one of its codes to try it."),
  finish: () => {
    if (revealed) {
      revealed = false;
      redraw();
    } else {
      void reveal();
    }
  },
  save: () =>
    saveTable("stock-count.csv", [
      ["Code", "Description", "Location", "System", "Counted", "Difference"],
      ...counted().map((item) => [item.code, item.name, item.place, item.book, item.counted, item.counted - item.book]),
    ]),
  clear: () => root.querySelector("dialog").showModal(),
};

export const count = {
  id: "count",
  title: "Stock count",
  job: "Scan, count, see what's off",
  glyph: html`<path d="M4 6v12M8 6v12M11 6v12M15 6v12M17.500 6v12M20.500 6v12" />`,
  currency: () => revealed && reveal(),
  open(section) {
    root = section;
    draw(
      root,
      html`<div class="answer" aria-live="polite"></div>
        <div class="camera" hidden><video playsinline muted></video></div>
        <div class="current group card" hidden></div>
        <div class="actions"><button class="button main" data-scan>Scan with the camera</button></div>
        <form class="typed">
          <input name="code" aria-label="Barcode or item code" placeholder="Or type a code" autocomplete="off" enterkeyhint="done" />
          <button class="button">Add one</button>
        </form>
        <p class="problem" role="alert"></p>
        <ul class="items group"></ul>
        <div class="actions">
          <button class="button" data-finish hidden></button><button class="button" data-save hidden>Save the count</button>
          ${fileButton("Load my stock list", TABLES, "new-list")}<button class="button new-list" data-sample>Use the sample</button><button class="button" data-clear hidden>Start over</button>
        </div>
        <p class="note source"></p>
        <p class="note">
          A count may be off by 0.2% for class A, 1% for B and 5% for C, as commonly taught in APICS courses. So fewer than 500 pieces of an A item must match exactly. With no class, every item must.
        </p>
        <dialog>
          <form method="dialog">
            <h3>Start over?</h3>
            <p>This removes the list and everything you counted from this device. It can't be undone.</p>
            <div class="actions"><button class="button danger" value="clear">Remove it all</button><button class="button" value="cancel">Keep counting</button></div>
          </form>
        </dialog>`,
    );
    root.addEventListener("click", ({ target }) => {
      const button = target.closest("button");

      if (button?.dataset.open) {
        state.open = button.dataset.open;
        redraw();
        root.querySelector(".current input").select();
      } else if (button?.dataset.step) {
        setCount(state.open, (find(state.open).counted ?? 0) + Number(button.dataset.step));
      } else {
        act[Object.keys(button?.dataset ?? {})[0]]?.();
      }
    });
    root.addEventListener("change", async ({ target }) => {
      if (target.type === "file") {
        const [file] = target.files;

        target.value = "";
        void load(
          file.arrayBuffer().then((data) => new Uint8Array(data)),
          file.name,
        );
      } else if (target.closest(".current")) {
        setCount(state.open, numberIn(target));
      }
    });
    root.querySelector(".typed").addEventListener("submit", (event) => {
      event.preventDefault();
      scanned(event.target.elements.code.value);
      event.target.reset();
    });
    root.querySelector("dialog").addEventListener("close", ({ target }) => {
      if (target.returnValue === "clear") {
        Object.assign(state, { items: [], open: null, source: "" });
        revealed = false;
        save();
        redraw();
      }

      target.returnValue = "";
    });

    // Leaving the screen switches the camera off.
    addEventListener("hashchange", () => stop && camera());
    document.addEventListener("visibilitychange", () => document.hidden && stop && camera());

    if (state.items.length === 0) {
      void act.sample();
    } else {
      redraw();
    }
  },
};
