const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const scope = "https://forge.example.invalid/fitness/";
const handlers = new Map();
const stores = new Map();
const urlFor = (request) => new URL(request.url || request, scope);
const installed = new Set();
let claimed = false;
let skipped = false;
let versionFetchOptions;

function packagedResponse(request) {
  const filename = urlFor(request).pathname.slice(new URL(scope).pathname.length) || "index.html";
  return new Response(fs.readFileSync(path.join(__dirname, filename)));
}

let network = async (request) => packagedResponse(request);
const caches = {
  async open(name) {
    const records = stores.get(name) || new Map();
    stores.set(name, records);
    return {
      async addAll(keys) {
        for (const key of keys) {
          assert.equal(key.cache, "reload");
          const url = urlFor(key).href;
          records.set(url, await network(url));
          installed.add(url);
        }
      },
      async match(key) { return records.get(urlFor(key).href)?.clone(); },
      async put(key, response) { records.set(urlFor(key).href, response); }
    };
  },
  async keys() { return [...stores.keys()]; },
  async delete(name) { return stores.delete(name); },
  async match(request, { cacheName } = {}) {
    const url = urlFor(request).href;
    const records = cacheName ? [stores.get(cacheName)] : [...stores.values()];
    for (const cache of records) {
      const response = cache?.get(url);
      if (response) return response.clone();
    }
  }
};

const context = vm.createContext({
  URL, Request, caches,
  self: {
    registration: { scope },
    clients: { claim: () => { claimed = true; } },
    skipWaiting: () => { skipped = true; },
    addEventListener: (event, callback) => handlers.set(event, callback)
  },
  fetch: async (request, options) => {
    if (urlFor(request).pathname.endsWith("/version.json")) versionFetchOptions = options;
    return network(request);
  }
});
vm.runInContext(fs.readFileSync(path.join(__dirname, "sw.js"), "utf8"), context);

async function emit(type, request) {
  const pending = [];
  let response;
  handlers.get(type)({ request, waitUntil: (work) => pending.push(work), respondWith: (work) => { response = work; } });
  const result = await response;
  await Promise.all(pending);
  return result;
}

const serve = (file = "./", mode = "navigate") => emit("fetch", { method: "GET", mode, url: urlFor(file).href });

async function verify() {
  const prefix = vm.runInContext("CACHE_PREFIX", context);
  const current = vm.runInContext("CACHE", context);
  const prior = prefix + "prior-release";
  const sibling = "forge-athlete-" + encodeURIComponent(scope + "sibling/") + "::sibling-release";
  const legacy = "forge-athlete-os-unscoped-legacy";
  for (const name of [prior, sibling, legacy]) stores.set(name, new Map([[scope, new Response(name)]]));
  network = async (request) => urlFor(request).href === scope ? new Response("<html>Old shell</html>") : packagedResponse(request);
  await assert.rejects(emit("install"), /still updating/);
  assert.ok(!skipped && stores.has(prior) && !stores.has(current));
  network = async (request) => packagedResponse(request);
  await emit("install");
  await emit("activate");
  assert.ok(skipped && claimed);
  assert.deepEqual([...stores.keys()].sort(), [current, sibling, legacy].sort());

  const shell = await packagedResponse("./").text();
  const runtime = [...shell.matchAll(/src="(\.\/[^"?]+-r\d+\.js)"/g)].map((match) => match[1])[0];
  assert.ok(runtime && installed.has(urlFor(runtime).href), "The shell runtime must be precached");
  const nextShell = "<html>Later release online</html>";
  network = async () => new Response(nextShell);
  assert.equal(await (await serve()).text(), nextShell);
  assert.equal(await (await serve("./index.html")).text(), nextShell);
  network = async () => { throw new Error("Offline"); };
  assert.equal(await (await serve()).text(), shell);
  assert.equal(await (await serve("./index.html")).text(), shell);
  assert.equal(await (await serve(runtime, "same-origin")).text(), await packagedResponse(runtime).text());

  network = async () => new Response("Temporarily unavailable", { status: 503 });
  assert.equal(await (await serve()).text(), shell);
  assert.equal(await (await serve("./index.html")).text(), shell);
  assert.equal((await serve("./other")).status, 503);
  const version = await (await serve("./version.json", "same-origin")).json();
  assert.equal(version.version, require("./version.json").version);
  assert.equal(versionFetchOptions.cache, "no-store");
  network = async () => new Response("Not found", { status: 404 });
  assert.equal((await serve()).status, 404);
  assert.equal((await serve("./version.json", "same-origin")).status, 404);
  stores.delete(current);
  network = async () => new Response("Temporarily unavailable", { status: 503 });
  assert.equal((await serve()).status, 503, "An unrelated scope must not supply a fallback");
  console.log("Service worker install, offline assets, scope isolation, upgrade coherence, and HTTP fallbacks passed.");
}

verify().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
