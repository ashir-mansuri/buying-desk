// Small helpers every screen uses: safe markup, numbers, files, memory and the line to Python.

class Markup {
  #text;

  constructor(text) {
    this.#text = text;
  }

  // The private field can't be copied or faked, so only html`...` below can make markup.
  static read(value) {
    return Object(value) === value && #text in value ? value.#text : undefined;
  }
}

const write = (value) => {
  if (Array.isArray(value)) {
    return value.map(write).join("");
  }

  return Markup.read(value) ?? String(value ?? "").replaceAll(/[&<>"']/g, (sign) => `&#${sign.codePointAt(0)};`);
};

// Everything put into html`...` is escaped, so text from a file can never become part of the page.
export const html = (parts, ...values) =>
  new Markup(parts.map((part, index) => part + (index < values.length ? write(values[index]) : "")).join(""));

export const draw = (element, markup) => {
  element.innerHTML = write(markup);
};

export const append = (element, markup) => element.insertAdjacentHTML("beforeend", write(markup));

export const recall = (key, otherwise) => {
  try {
    return JSON.parse(localStorage.getItem(`buying-desk.${key}`)) ?? otherwise;
  } catch {
    return otherwise;
  }
};

export const remember = (key, value) => {
  try {
    localStorage.setItem(`buying-desk.${key}`, JSON.stringify(value));

    return true;
  } catch {
    return false; // private browsing, or the storage is full
  }
};

export const home = {
  code: recall("currency", "CAD"),
};

export const money = (value, digits = 0) =>
  new Intl.NumberFormat("en", {
    style: "currency",
    currency: home.code,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);

export const count = (value) => new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(value);

export const percent = (share, digits = 0) => `${(share * 100).toFixed(digits)}%`;

export const plural = (amount, one, many = `${one}s`) => `${count(amount)} ${amount === 1 ? one : many}`;

export const day = (text) =>
  new Date(`${text}T12:00:00`).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" });

const worker = new Worker(new URL("worker.js", import.meta.url), { type: "module" });
const waiting = new Map();
let calls = 0;

worker.addEventListener("message", ({ data }) => {
  const { resolve, reject } = waiting.get(data.id);

  waiting.delete(data.id);

  if (data.error) {
    reject(new Error(data.error));
  } else {
    resolve(data.result);
  }
});

// Ask Python for something. It starts with the first question and then stays ready.
export const ask = (action, sent = {}, bytes = undefined) =>
  new Promise((resolve, reject) => {
    calls += 1;
    waiting.set(calls, { resolve, reject });
    worker.postMessage({ id: calls, action, sent: JSON.stringify(sent), bytes });
  });

export const sample = async (name) => {
  const reply = await fetch(`samples/${name}`);

  if (!reply.ok) {
    throw new Error("The sample file didn't load. Check your connection and reload the page.");
  }

  return new Uint8Array(await reply.arrayBuffer());
};

export const verdict = (element, { main, more = "", tone = "" }) => {
  draw(
    element,
    html`<div class="verdict ${tone}">
      <h2>${main}</h2>
      ${more ? html`<p>${more}</p>` : ""}
    </div>`,
  );
};

// Show that work is going on, run it, and put any problem where the answer would have been.
export const answer = async (element, work) => {
  const slow = setTimeout(() => {
    element.classList.add("busy");

    if (!element.firstElementChild) {
      verdict(element, { main: "Getting ready", more: "The first time takes a few seconds, because Python has to load.", tone: "wait" });
    }
  }, 150);

  try {
    await work();
  } catch (error) {
    verdict(element, { main: "That didn't work", more: error.message, tone: "bad broken" });
  } finally {
    clearTimeout(slow);
    element.classList.remove("busy");
  }
};

export const fileButton = (label, accept, kind = "") =>
  html`<label class="button ${kind}">${label}<input type="file" accept="${accept}" /></label>`;

export const TABLES = ".csv,.tsv,.txt,.xlsx";

const quote = (value) => {
  const text = String(value ?? "");
  // A cell that starts like a formula would run when the file is opened in Excel.
  const safe = /^[=+@]|^-(?![\d.]+$)/.test(text) ? `'${text}` : text;

  return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

export const saveTable = async (name, rows) => {
  const text = `\uFEFF${rows.map((row) => row.map(quote).join(",")).join("\r\n")}`;
  const file = new File([text], name, { type: "text/csv" });

  // Downloads are unreliable in apps on the iPhone Home Screen, the share sheet isn't.
  if (matchMedia("(display-mode: standalone)").matches && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] }).catch(() => {}); // closing the share sheet is not a problem

    return;
  }

  const link = document.createElement("a");

  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
};

export const numberIn = (input) => {
  const text = input.value.trim();
  // 24,000 and 1,20,000 are whole numbers, while 4,45 is four and a bit.
  const grouped = /^\d{1,3}(,\d{2,3})*,\d{3}(\.\d+)?$/.test(text);
  const value = Number(grouped ? text.replaceAll(",", "") : text.replace(",", "."));

  return text !== "" && Number.isFinite(value) && value >= 0 ? value : null;
};

export const field = (label, name, value, hint = "") =>
  html`<label class="field"
    ><span>${label}</span><input name="${name}" value="${value}" inputmode="decimal" autocomplete="off" />${hint ? html`<small>${hint}</small>` : ""}</label
  >`;
