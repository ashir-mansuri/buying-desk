# Buying Desk

Six tools for buyers and stock analysts, in one app that runs on your own device.

**Open it: https://ashir-mansuri.github.io/buying-desk/**

![Buying Desk, showing the supplier split](preview.png)

| Tool | The question it answers |
|---|---|
| **Record check** | Which SAP materials and vendors are duplicated, incomplete or wrong? |
| **Invoice match** | Does this invoice fit the order and the goods that arrived? Reads CSV, Excel, PDFs and photos. |
| **Supplier split** | How should I divide a year's volume between suppliers, by cost, delivery time and risk? |
| **Forecast test** | Does machine learning beat a simple forecast, once you count the stock it costs? |
| **Rate watch** | Did the supplier's price go up, or only the currency? |
| **Stock count** | What is really on the shelf? Scans barcodes with the phone's camera. |

Every tool opens with made-up sample data, so you can try it before you use your own.

## Your files stay with you

There is no server. Files are read and checked in your browser and never uploaded. The app only goes online for its own files, its libraries (from jsDelivr) and the Bank of Canada's public exchange rates.

Open each tool once with a connection. After that it also works offline. On an iPhone, use **Share › Add to Home Screen**: Safari can delete the data of ordinary websites after a week without a visit, but not that of Home Screen apps.

## How it works

The sums are plain Python with no packages, in [`desk/`](desk). The same files run in three places:

- **in the browser**, through [Pyodide](https://pyodide.org)
- **in a terminal**: `python3 -m desk records export.xlsx`
- **on GitHub every working day**: the workflow compares exchange rates with 20 working days ago and opens an issue when one moved past the limit in [`watch.json`](watch.json)

| Part | Method |
|---|---|
| Duplicates | Names are compared word by word, and sizes must match exactly, so M8x40 and M8x45 stay two bolts. Vendors also need the same town, tax number or bank account. Nothing is merged for you. |
| Invoice match | Price against the order, quantity against what arrived. The line is held when it passes the percentage or the amount, whichever comes first. |
| Supplier split | Tries every split in steps of 5%. Counts goods, orders, stock on the way, one shared safety stock, and the expected loss when a supplier stops. |
| Forecast test | Boosted decision trees against four simple methods. Each orders for 26 weeks (or 6 months) and sees only older sales. |
| Stock count | Record accuracy, with limits of 0.2%, 1% and 5% for A, B and C items. |

## Good to know

- The price limits in Invoice match are starting values, not a standard. Use your company's own.
- Holding cost of 25% a year and the chance of a supplier stopping are rough guesses. Change them and see whether the answer changes.
- Text read from a photo can be wrong. Lines where quantity times price isn't the printed amount are marked, and you can correct them before matching.
- Exchange rates are daily averages for information, not the rate a bank will give you.

## Run it yourself

```sh
python3 -m http.server 8000   # then open http://localhost:8000
python3 -m unittest discover -s test
npm install && npm run lint
```

## Licence

[MIT](LICENSE), © 2026 Ashir Mansuri. Libraries: Pyodide (MPL-2.0), Tesseract.js and PDF.js (Apache-2.0), zxing-wasm (MIT).
