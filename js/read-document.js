// Get the words out of a PDF or a photo. Both readers run on this device.

const PDF = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build";
const OCR = "https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist";
const OCR_CORE = "https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0";
const OCR_WORDS = "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int";

let reader;

const readPicture = async (picture) => {
  reader ??= import(`${OCR}/tesseract.esm.min.js`).then(({ default: { createWorker } }) =>
    createWorker("eng", 1, { workerPath: `${OCR}/worker.min.js`, corePath: OCR_CORE, langPath: OCR_WORDS }).then(async (worker) => {
      // Treat the page as one block of text, so the columns of a table stay on one line.
      await worker.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" });

      return worker;
    }),
  );

  const worker = await reader.catch(() => {
    reader = undefined;

    throw new Error("The text reader couldn't load. Connect to the internet once, then try again.");
  });

  const { data } = await worker.recognize(picture);

  return data.text;
};

const canvasOf = (width, height) => Object.assign(document.createElement("canvas"), { width, height });

const readPhoto = async (file) => {
  const photo = await createImageBitmap(file).catch(() => {
    throw new Error("This picture can't be opened. Use a JPEG or PNG.");
  });

  // Small print needs about 2,000 pixels across to be read well, and more only costs time.
  const scale = 2000 / photo.width;
  const canvas = canvasOf(2000, Math.round(photo.height * scale));
  const pen = canvas.getContext("2d");

  pen.filter = "grayscale(1) contrast(1.2)";
  pen.drawImage(photo, 0, 0, canvas.width, canvas.height);

  return readPicture(canvas);
};

const linesOf = (items) => {
  const lines = [];

  for (const { str, transform } of items) {
    if (str.trim()) {
      const [, , , size, x, y] = transform;
      const line = lines.find((one) => Math.abs(one.y - y) < Math.abs(size) / 2);

      if (line) {
        line.words.push({ x, str });
      } else {
        lines.push({ y, words: [{ x, str }] });
      }
    }
  }

  return lines
    .toSorted((one, two) => two.y - one.y)
    .map(({ words }) =>
      words
        .toSorted((one, two) => one.x - two.x)
        .map(({ str }) => str)
        .join(" "),
    )
    .join("\n");
};

const readPdf = async (file) => {
  const pdf = await import(`${PDF}/pdf.min.mjs`).catch(() => {
    throw new Error("The PDF reader couldn't load. Connect to the internet once, then try again.");
  });

  pdf.GlobalWorkerOptions.workerSrc = `${PDF}/pdf.worker.min.mjs`;

  const pages = await pdf.getDocument({ data: await file.arrayBuffer() }).promise.catch(() => {
    throw new Error("This PDF can't be opened. It may be damaged or protected by a password.");
  });

  const texts = [];
  let scanned = false;

  for (let number = 1; number <= pages.numPages; number += 1) {
    const page = await pages.getPage(number);
    const { items } = await page.getTextContent();

    if (items.some(({ str }) => str.trim())) {
      texts.push(linesOf(items));
    } else {
      // A scan: there is only a picture on the page.
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 2000 / size.width });
      const canvas = canvasOf(viewport.width, viewport.height);

      await page.render({ canvas, viewport }).promise;
      texts.push(await readPicture(canvas));
      scanned = true;
    }
  }

  return { text: texts.join("\n"), scanned };
};

export const readText = async (file) =>
  file.type === "application/pdf" || /\.pdf$/i.test(file.name) ? readPdf(file) : { text: await readPhoto(file), scanned: true };
