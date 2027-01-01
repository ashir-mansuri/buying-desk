// Keeps the app working offline. Its own files come from the network first, so updates arrive at once.
// The big libraries have a fixed version in their address, so one copy is enough.

const CACHE = "buying-desk-1";

const SHELL = [
  "./",
  "style.css",
  "manifest.webmanifest",
  "icon.svg",
  ...["app", "ui", "worker", "records", "match", "read-document", "split", "split-bar", "forecast", "chart", "rates", "count", "scan"].map((name) => `js/${name}.js`),
  ...["__init__", "api", "boost", "forecast", "match", "rates", "records", "split", "stock", "tables"].map((name) => `desk/${name}.py`),
  ...["materials", "vendors", "order", "delivery", "invoice", "sales", "stock"].map((name) => `samples/${name}.csv`),
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name.startsWith("buying-desk-") && name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

const keep = async (request, reply) => {
  if (reply.ok) {
    const cache = await caches.open(CACHE);

    await cache.put(request, reply.clone());
  }

  return reply;
};

// Asked for by address, not by request: some scripts are loaded in a way that would hide whether it worked.
const library = async ({ url }) => (await caches.match(url)) ?? keep(url, await fetch(url));

const own = async (request) => {
  try {
    return await keep(request, await fetch(request));
  } catch (error) {
    const saved = await caches.match(request, { ignoreSearch: true });

    if (saved) {
      return saved;
    }

    throw error;
  }
};

self.addEventListener("fetch", (event) => {
  const { origin } = new URL(event.request.url);

  if (event.request.method !== "GET") {
    return;
  }

  if (origin === "https://cdn.jsdelivr.net") {
    event.respondWith(library(event.request));
  } else if (origin === location.origin) {
    event.respondWith(own(event.request));
  }
});
