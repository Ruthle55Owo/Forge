const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = __dirname;
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const version = JSON.parse(read("version.json"));
const manifest = JSON.parse(read("manifest.json"));
const serviceWorker = read("sw.js");
const html = read("index.html");
const runtime = read("0wt75ywxvo0qo-r20.js");
const readme = read("README.md");
const backend = read("google-apps-script.gs");
const addonCss = read("forge-11.2.css");
const addonJs = read("forge-11.2.js");
const addonCore = read("forge-11.2-core.js");

assert.equal(version.version, "11.5.2");
assert.equal(version.schemaVersion, 11);
assert.equal(version.edition, "FLAT");
assert.equal(manifest.version, "11.5.2");
assert.ok(version.buildId.includes("v11.5.2"));
assert.ok(serviceWorker.includes("forge-athlete-os-v11.5.2-flat"));
assert.ok(serviceWorker.includes("forge-athlete-os-v11.5.2-flat-r20"));
assert.ok(runtime.includes('forge-athlete-os-v11.5.2-20261126-r20'));
assert.ok(html.includes('name="forge-version" content="11.5.2 FLAT"'));
assert.ok(html.indexOf("forge-11.2-core.js") < html.indexOf("forge-11.2.js"));
assert.equal((addonCss.match(/\{/g) || []).length, (addonCss.match(/\}/g) || []).length, "Add-on CSS braces are unbalanced");
assert.ok(addonJs.includes('id = "forge112-progression-sections"'));
assert.ok(addonJs.includes('state.inlineTab = button.dataset.forgeSection'));
assert.ok(addonJs.includes('function renderEmbeddedSync(force)'));
assert.ok(addonJs.includes('String(exercise.id) === String(state.exerciseId)'));
assert.ok(addonJs.includes("function copyPreviousWorkout(button)"));
assert.ok(addonJs.includes("function enhanceSupersetControls()"));
assert.ok(addonJs.includes("function enhanceWorkoutTiming()"));
assert.ok(addonJs.includes("data-forge-superset-round"));
assert.ok(addonJs.includes("apply-recommended-method"));
assert.ok(addonCore.includes("function recommendMethod("));
assert.ok(addonCore.includes("function sessionSetTimeline("));
assert.ok(addonCore.includes("function estimateTemplateMinutes("));
assert.ok(addonCss.includes('[data-forge-overview-hidden="true"]'));
assert.ok(addonCss.includes(".top-bar .profile-button"));
assert.ok(readme.includes("Based on Forge Athlete OS 11.5.1 FLAT"));
assert.ok(runtime.includes('indexedDB.open("forge-athlete-os",1)'));
assert.ok(runtime.includes('"forge_fitness_tracker_v5"'));
assert.ok(runtime.includes('schemaVersion=11'));
assert.ok(backend.includes("function applyDelta_"));
assert.ok(backend.includes("requestId"));
assert.ok(backend.includes("mergeCollection_"));
assert.ok(backend.includes("const SECRET_TOKEN = 'CHANGE_ME_TO_A_RANDOM_SECRET_PHRASE';"));

assert.ok(runtime.includes("forge114-mobile-dock"));
assert.ok(runtime.includes("useForgeRestTimer()"));
assert.ok(runtime.includes("core.saveWorkoutTemplate"));

const required = [
  ".nojekyll", "index.html", "manifest.json", "version.json", "sw.js",
  "forge-11.2-core.js", "forge-11.2.js", "forge-11.2.css",
  "icon-180.png", "icon-192.png", "icon-512.png"
];
required.forEach((name) => assert.ok(fs.existsSync(path.join(root, name)), `Missing ${name}`));

const localReferences = [...html.matchAll(/(?:src|href)="\.\/([^"?#]+)["?#]/g)].map((match) => match[1]);
localReferences.forEach((name) => assert.ok(fs.existsSync(path.join(root, name)), `Missing HTML asset ${name}`));
const cached = [...serviceWorker.matchAll(/'\.\/([^']+)'/g)].map((match) => match[1].split(/[?#]/)[0]).filter((name) => name !== "");
cached.forEach((name) => assert.ok(fs.existsSync(path.join(root, name)), `Missing cached asset ${name}`));

const directories = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory());
assert.equal(directories.length, 0, `Package must be flat; found directories: ${directories.map((entry) => entry.name).join(", ")}`);

for (const name of fs.readdirSync(root).filter((name) => name.endsWith(".js"))) {
  const result = spawnSync(process.execPath, ["--check", path.join(root, name)], { encoding: "utf8" });
  assert.equal(result.status, 0, `${name} syntax failed: ${result.stderr}`);
}

process.stdout.write(`Package validation passed: ${fs.readdirSync(root).length} root files, ${localReferences.length} HTML asset references, ${cached.length} cached assets.\n`);
