// Python runs here, away from the page, so a long sum never freezes the screen.
import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/pyodide.mjs";

const FILES = ["__init__", "api", "boost", "forecast", "match", "rates", "records", "split", "stock", "tables"];

const start = async () => {
  const [python, ...sources] = await Promise.all([
    loadPyodide(),
    ...FILES.map(async (name) => {
      const source = await fetch(new URL(`../desk/${name}.py`, import.meta.url));

      if (!source.ok) {
        throw new Error(`desk/${name}.py is missing`);
      }

      return source.text();
    }),
  ]);

  python.FS.mkdirTree("/app/desk");

  for (const [index, name] of FILES.entries()) {
    python.FS.writeFile(`/app/desk/${name}.py`, sources[index]);
  }

  python.runPython("import sys; sys.path.insert(0, '/app')");

  return python;
};

let ready;

const reply = async ({ id, action, sent, bytes }) => {
  try {
    ready ??= start();

    const python = await ready.catch((error) => {
      ready = undefined; // try again with the next question, the connection may be back
      console.error(error);

      throw new Error("Python couldn't load. Connect to the internet once, then it also works offline.");
    });

    const file = bytes ? python.toPy(bytes).tobytes() : undefined;

    self.postMessage({ id, ...JSON.parse(python.pyimport("desk.api").call(action, sent, file)) });
  } catch (error) {
    const own = !String(error).includes("PythonError");

    console.error(error);
    self.postMessage({ id, error: own ? error.message : "Something in this file or form surprised me. Check the values and try again." });
  }
};

self.addEventListener("message", ({ data }) => void reply(data));
