import { answer, ask, draw, fileButton, html, plural, sample, saveTable, TABLES, verdict } from "./ui.js";

const PICTURES = { fix: "Fix first", look: "Then look at" };
let report = null;
let root;

const group = (one, index) =>
  html`<details class="row" ${index === 0 ? "open" : ""}>
    <summary><span class="mark ${one.level}"></span><b>${one.title}</b><span class="tail">${one.findings.length}</span></summary>
    <p>${one.why}</p>
    <ul class="findings">
      ${one.findings.map((finding) => html`<li><code>${finding.ids.join(", ")}</code><span>${finding.detail}</span></li>`)}
    </ul>
  </details>`;

const show = (name) => {
  const noun = report.kind === "vendor" ? "vendor" : "material";

  verdict(root.querySelector(".answer"), {
    main: report.touched ? `${report.touched} of ${plural(report.rows, noun)} need attention` : `All ${plural(report.rows, noun)} look clean`,
    more: report.touched ? `${report.fix} things to fix and ${report.look} to look at. Nothing in your file is changed.` : "None of the checks found a problem.",
    tone: report.fix ? "bad" : report.look ? "warn" : "good",
  });
  draw(
    root.querySelector(".list"),
    html`${["fix", "look"].map((level) => {
      const groups = report.groups.filter((one) => one.level === level);

      return groups.length > 0 ? html`<h3>${PICTURES[level]}</h3><div class="group">${groups.map(group)}</div>` : "";
    })}
    ${report.absent.length > 0
      ? html`<p class="note">Not in this export, so not checked: ${report.absent.join(", ")}.</p>`
      : ""}`,
  );
  root.querySelector(".source").textContent = name;
  root.querySelector(".save").hidden = report.groups.length === 0;
};

const check = (bytes, name) =>
  answer(root.querySelector(".answer"), async () => {
    draw(root.querySelector(".list"), "");
    report = await ask("records", {}, bytes);
    show(name);
  });

const save = () =>
  saveTable("record-check.csv", [
    ["Urgency", "Check", "Row in file", "Number", "Detail"],
    ...report.groups.flatMap((one) =>
      one.findings.map((finding) => [one.level === "fix" ? "Fix" : "Look", one.title, finding.rows.join(" "), finding.ids.join(" "), finding.detail]),
    ),
  ]);

export const records = {
  id: "records",
  title: "Record check",
  job: "Duplicates and gaps in SAP data",
  glyph: html`<path d="M5 4h14v16H5zM8 9h8M8 13h5" /><path d="m13 17 2 2 4-5" class="gap" /><path d="m13 17 2 2 4-5" />`,
  open(section) {
    root = section;
    draw(
      root,
      html`<div class="answer" aria-live="polite"></div>
        <div class="actions">
          ${fileButton("Check my export", TABLES, "main")}
          <button class="button" data-sample="materials.csv">Sample materials</button>
          <button class="button" data-sample="vendors.csv">Sample vendors</button>
          <button class="button save" hidden>Save the list</button>
        </div>
        <p class="note">Showing <span class="source">the sample</span>. Use a CSV or Excel export with SAP field names (MATNR, LIFNR) or plain English column names.</p>
        <div class="list"></div>`,
    );
    root.addEventListener("change", async ({ target }) => {
      const [file] = target.files;

      target.value = "";
      void check(new Uint8Array(await file.arrayBuffer()), file.name);
    });
    root.addEventListener("click", async ({ target }) => {
      if (target.dataset.sample) {
        const kind = target.dataset.sample;

        void answer(root.querySelector(".answer"), async () => check(await sample(kind), `made-up sample data (${kind})`));
      } else if (target.matches(".save")) {
        void save();
      }
    });
    void answer(root.querySelector(".answer"), async () => check(await sample("materials.csv"), "made-up sample data (materials.csv)"));
  },
};
