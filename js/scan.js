// The phone's camera as a barcode scanner.

const READER = "https://cdn.jsdelivr.net/npm/zxing-wasm@3.1.9/dist";
const LINEAR = ["EAN-13", "EAN-8", "UPC-A", "UPC-E", "Code128", "Code39", "ITF", "QRCode"];

let reader;

const loadReader = () => {
  reader ??= import(`${READER}/es/reader/index.js`).then((code) => {
    code.prepareZXingModule({ overrides: { locateFile: (name) => `${READER}/reader/${name}` } });

    return code.readBarcodes;
  });

  return reader.catch(() => {
    reader = undefined;

    throw new Error("The scanner couldn't load. Connect to the internet once, then it also works offline.");
  });
};

// Calls `found` once each time a barcode comes into view. Returns a function that stops the camera.
export const startScanner = async (video, found) => {
  if (!navigator.mediaDevices) {
    throw new Error("This browser has no camera access here. Type the code instead.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } }).catch(() => {
    throw new Error("The camera is blocked. Allow it in your browser's settings, or type the code instead.");
  });

  const stop = () => {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  };

  try {
    const read = await loadReader();
    const canvas = document.createElement("canvas");
    const pen = canvas.getContext("2d", { willReadFrequently: true });
    let last = "";
    let seen = 0;

    video.srcObject = stream;
    await video.play();

    const look = async () => {
      if (!stream.active) {
        return;
      }

      if (video.videoWidth) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        pen.drawImage(video, 0, 0);

        const [code] = await read(pen.getImageData(0, 0, canvas.width, canvas.height), { formats: LINEAR, maxNumberOfSymbols: 1 });
        const now = performance.now();

        if (code?.isValid) {
          // A barcode held in view counts once. It has to leave for a moment before it counts again.
          if (code.text !== last || now - seen > 900) {
            found(code.text);
          }

          last = code.text;
          seen = now;
        }
      }

      setTimeout(() => look().catch(stop), 90);
    };

    await look();
  } catch (error) {
    stop();

    throw error;
  }

  return stop;
};
