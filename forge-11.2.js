(function () {
  "use strict";

  const Core = window.Forge112Core;
  if (!Core) return;

  const EXT_KEY = "forge_athlete_os_extensions_v11_2";
  const FINISH_INTENT_KEY = "forge_athlete_os_finish_intent_v11_2";
  const DB_NAME = "forge-athlete-os";
  const STORE_NAME = "forge-state";
  const DB_KEY = "primary";
  const MAX_SYNC_HISTORY = 60;
  const state = {
    database: null,
    tab: "progress",
    inlineTab: "overview",
    exerciseId: "",
    variation: "all",
    period: "84",
    metric: "e1rm",
    open: false,
    syncing: false,
    renderQueued: false,
    databaseStamp: "",
    poll: null
  };

  function initialExtensionState() {
    return {
      version: Core.VERSION,
      plans: {},
      timing: {
        supersetStarts: {},
        supersetRounds: []
      },
      sync: {
        queue: [],
        history: [],
        knownSessions: {},
        initialized: false,
        lastState: { code: "idle", label: "Cloud sync ready", detail: "Completed workouts upload automatically when Sheets sync is configured.", at: "" }
      }
    };
  }

  function safeParse(value, fallback) {
    try { return JSON.parse(value); } catch (_) { return fallback; }
  }

  function storageGet(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }

  function storageSet(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (_) { return false; }
  }

  function storageRemove(key) {
    try { localStorage.removeItem(key); } catch (_) {}
  }

  function loadExtensionState() {
    const saved = safeParse(storageGet(EXT_KEY), null);
    const fresh = initialExtensionState();
    if (!saved || typeof saved !== "object") return fresh;
    return {
      version: Core.VERSION,
      plans: saved.plans && typeof saved.plans === "object" ? saved.plans : {},
      timing: {
        ...fresh.timing,
        ...(saved.timing || {}),
        supersetStarts: saved.timing && typeof saved.timing.supersetStarts === "object" ? saved.timing.supersetStarts : {},
        supersetRounds: Array.isArray(saved.timing && saved.timing.supersetRounds) ? saved.timing.supersetRounds : []
      },
      sync: {
        ...fresh.sync,
        ...(saved.sync || {}),
        queue: Array.isArray(saved.sync && saved.sync.queue) ? saved.sync.queue : [],
        history: Array.isArray(saved.sync && saved.sync.history) ? saved.sync.history : [],
        knownSessions: saved.sync && typeof saved.sync.knownSessions === "object" ? saved.sync.knownSessions : {}
      }
    };
  }

  let extension = loadExtensionState();

  function saveExtensionState() {
    extension.version = Core.VERSION;
    storageSet(EXT_KEY, JSON.stringify(extension));
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function formatNumber(value, digits) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
    return new Intl.NumberFormat("en", { maximumFractionDigits: digits === undefined ? 1 : digits }).format(Number(value));
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" }).format(date);
  }

  function relativeTime(value) {
    const time = new Date(value || 0).getTime();
    if (!Number.isFinite(time) || !time) return "";
    const minutes = Math.max(0, Math.round((Date.now() - time) / 60000));
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 48) return `${hours}h ago`;
    return `${Math.round(hours / 24)}d ago`;
  }

  function formatDurationSeconds(value) {
    const seconds = Math.max(0, Math.round(Number(value) || 0));
    if (!seconds) return "—";
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return minutes ? `${minutes}m ${String(remainder).padStart(2, "0")}s` : `${remainder}s`;
  }

  function uid(prefix) {
    return window.crypto && crypto.randomUUID ? `${prefix}-${crypto.randomUUID()}` : `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Unable to open Forge storage."));
    });
  }

  async function readDatabase() {
    const database = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).get(DB_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Unable to read Forge storage."));
      transaction.oncomplete = () => database.close();
    });
  }

  function completedSessions(database) {
    return (database && Array.isArray(database.sessions) ? database.sessions : []).filter((session) => session && session.id && session.end && !session.deletedAt);
  }

  function activeExercises() {
    return (state.database && Array.isArray(state.database.exercises) ? state.database.exercises : [])
      .filter((exercise) => exercise && !exercise.deletedAt && !exercise.archived)
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }

  function ensureExerciseSelection() {
    const exercises = activeExercises();
    if (!exercises.some((exercise) => String(exercise.id) === String(state.exerciseId))) {
      const logged = exercises.find((exercise) => Core.collectExerciseSessions(state.database, exercise.id, "all").length);
      state.exerciseId = String((logged || exercises[0] || {}).id || "");
    }
  }

  function selectedExercise() {
    ensureExerciseSelection();
    return activeExercises().find((exercise) => String(exercise.id) === String(state.exerciseId)) || null;
  }

  function targetFromVariation(variation) {
    if (!variation || variation === "all" || variation === "default") return "";
    const separator = variation.indexOf("|");
    return separator >= 0 ? variation.slice(separator + 1) : "";
  }

  function variantsForExercise(exercise) {
    const variants = new Map();
    const templates = new Map((state.database.templates || []).map((template) => [template.id, template]));
    Core.collectExerciseSessions(state.database, exercise.id, "all").forEach(({ session, row, variantKey }) => {
      const template = templates.get(session.templateId);
      const label = `${template ? template.name : session.name || "Ad-hoc workout"} · ${row.target || "unspecified target"}`;
      variants.set(variantKey, label);
    });
    (state.database.templates || []).filter((template) => !template.deletedAt).forEach((template) => {
      (template.exercises || []).filter((row) => String(row.exerciseId) === String(exercise.id) && !row.deletedAt).forEach((row) => {
        variants.set(Core.sessionVariantKey({ templateId: template.id }, row), `${template.name} · ${row.target || "unspecified target"}`);
      });
    });
    return [...variants.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }

  function variantOptions(exercise, includeDefault) {
    const first = includeDefault
      ? '<option value="default">Default across variations</option>'
      : '<option value="all">All variations</option>';
    return first + variantsForExercise(exercise).map((variant) => `<option value="${escapeHtml(variant.value)}">${escapeHtml(variant.label)}</option>`).join("");
  }

  function parsedFor(exercise, variation, plannedSets) {
    let target = targetFromVariation(variation);
    let inferredSets = plannedSets || 3;
    if (!target) {
      const history = Core.collectExerciseSessions(state.database, exercise.id, "all");
      const latest = history[history.length - 1];
      const templateRow = (state.database.templates || []).filter((template) => !template.deletedAt)
        .flatMap((template) => (template.exercises || []).filter((row) => !row.deletedAt && String(row.exerciseId) === String(exercise.id)))
        .find(Boolean);
      const source = latest && latest.row || templateRow;
      if (source && source.target) target = source.target;
      if (source && Array.isArray(source.sets) && source.sets.length) inferredSets = source.sets.length;
      else if (source && Array.isArray(source.setTypes) && source.setTypes.length) inferredSets = source.setTypes.length;
    }
    return Core.parsePrescription(target, {
      sets: inferredSets,
      min: Core.number(exercise.repMin, 6),
      max: Core.number(exercise.repMax, 12)
    });
  }

  function planKey(exerciseId, variation) {
    return `${exerciseId}::${variation && variation !== "all" ? variation : "default"}`;
  }

  function planFor(exercise, variation, prescription) {
    const key = planKey(exercise.id, variation);
    const fallback = extension.plans[planKey(exercise.id, "default")] || {};
    const saved = extension.plans[key] || {};
    const defaults = Core.planDefaults(exercise, prescription);
    if (!fallback.updatedAt && !saved.updatedAt) {
      defaults.method = Core.recommendMethod(state.database, exercise, variation === "default" ? "all" : variation, prescription).method;
    }
    return { ...defaults, ...fallback, ...saved };
  }

  function setSyncState(code, label, detail) {
    extension.sync.lastState = { code, label, detail, at: new Date().toISOString() };
    saveExtensionState();
    renderSyncStrip();
    if (state.open && state.tab === "sync") scheduleRender();
    renderEmbeddedSync(true);
  }

  function addSyncHistory(item, status, detail) {
    extension.sync.history.unshift({
      id: uid("receipt"),
      sessionId: item.sessionId,
      sessionStamp: item.sessionStamp,
      name: item.name,
      requestId: item.requestId || "",
      status,
      detail,
      at: new Date().toISOString()
    });
    extension.sync.history = extension.sync.history.slice(0, MAX_SYNC_HISTORY);
  }

  function queueSession(session) {
    if (!session || !session.id || !session.end) return;
    const stamp = String(session.updatedAt || session.end);
    const existing = extension.sync.queue.find((item) => item.sessionId === session.id && item.sessionStamp === stamp)
      || extension.sync.history.find((item) => item.sessionId === session.id && item.sessionStamp === stamp && item.status === "confirmed");
    if (existing) return;
    const item = {
      id: uid("upload"),
      key: `${session.id}@${stamp}`,
      sessionId: session.id,
      sessionStamp: stamp,
      name: session.name || "Workout",
      date: session.date || "",
      status: "pending",
      attempts: 0,
      requestId: "",
      error: "",
      queuedAt: new Date().toISOString(),
      nextRetryAt: 0
    };
    extension.sync.queue = Core.upsertQueue(extension.sync.queue, item);
    extension.sync.knownSessions[session.id] = stamp;
    saveExtensionState();
    setSyncState("pending", "Pending upload", `${item.name} is safe on this device and waiting for cloud confirmation.`);
    processQueue();
  }

  function jsonp(url, params, timeout) {
    return new Promise((resolve, reject) => {
      let finished = false;
      const callback = `__forge112Jsonp_${Date.now()}_${Math.random().toString(16).slice(2)}`;
      const script = document.createElement("script");
      const cleanup = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        script.remove();
        try { delete window[callback]; } catch (_) { window[callback] = undefined; }
      };
      window[callback] = (payload) => {
        cleanup();
        if (payload && payload.ok === false) reject(new Error(payload.error || "Cloud request failed."));
        else resolve(payload || {});
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("The cloud backend did not respond in time."));
      }, timeout || 25000);
      try {
        const endpoint = new URL(url);
        Object.entries({ ...params, callback }).forEach(([key, value]) => endpoint.searchParams.set(key, String(value)));
        script.src = endpoint.toString();
        script.onerror = () => {
          cleanup();
          reject(new Error("The cloud backend could not be reached."));
        };
        document.head.appendChild(script);
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  }

  async function confirmReceipt(url, token, requestId) {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500 + attempt * 180));
      const manifest = await jsonp(url, { action: "manifest", token }, 25000);
      if (Core.receiptMatches(requestId, manifest)) return manifest;
    }
    throw new Error("The upload was sent, but the exact cloud receipt was not confirmed.");
  }

  async function uploadQueueItem(item, database) {
    const config = database && database.settings && database.settings.sheetSync || {};
    if (!config.url || !config.token) throw new Error("Add the Google Sheets URL and token in Data & sync.");
    const session = completedSessions(database).find((entry) => entry.id === item.sessionId);
    if (!session) throw new Error("The completed workout is no longer available locally.");
    const requestId = uid("request");
    item.requestId = requestId;
    item.status = "uploading";
    item.attempts += 1;
    item.error = "";
    saveExtensionState();
    setSyncState("uploading", "Uploading", `Sending ${item.name}; local data remains available.`);
    const empty = () => ({ exercises: [], templates: [], sessions: [], cardio: [], body: [], goals: [] });
    const changes = empty();
    changes.sessions = [session];
    const payload = {
      action: "syncDelta",
      token: config.token,
      requestId,
      sentAt: new Date().toISOString(),
      reason: `workout-complete:${session.id}`,
      app: "Forge Athlete OS",
      delta: {
        appVersion: Core.VERSION,
        deviceId: database.settings.deviceId || session.deviceId || "",
        changes
      }
    };
    await fetch(config.url, {
      method: "POST",
      mode: "no-cors",
      cache: "no-store",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    setSyncState("confirming", "Uploading", "Waiting for the backend to confirm this exact workout request.");
    const manifest = await confirmReceipt(config.url, config.token, requestId);
    item.status = "confirmed";
    item.confirmedAt = String(manifest.savedAt || new Date().toISOString());
    item.error = "";
    item.nextRetryAt = 0;
    addSyncHistory(item, "confirmed", "Exact request ID confirmed by the Google Sheets backend.");
    setSyncState("confirmed", "Cloud confirmed", `${item.name} was acknowledged by the backend.`);
  }

  async function processQueue(force) {
    if (state.syncing) return;
    const pending = extension.sync.queue.find((item) => ["pending", "failed"].includes(item.status) && (force || !item.nextRetryAt || item.nextRetryAt <= Date.now()));
    if (!pending) return;
    if (!navigator.onLine) {
      setSyncState("pending", "Pending upload", "You are offline. Forge will retry when the connection returns.");
      return;
    }
    let database;
    try { database = await readDatabase(); } catch (_) { database = state.database; }
    const config = database && database.settings && database.settings.sheetSync || {};
    if (!config.url || !config.token || config.autoPush === false) {
      const detail = config.autoPush === false ? "Automatic workout uploads are paused in the existing sync settings." : "Add the Google Sheets URL and token in Data & sync, then retry.";
      setSyncState("pending", "Pending upload", detail);
      return;
    }
    state.syncing = true;
    try {
      await uploadQueueItem(pending, database);
      extension.sync.queue = extension.sync.queue.filter((item) => item.id !== pending.id);
      saveExtensionState();
    } catch (error) {
      pending.status = "failed";
      pending.error = error instanceof Error ? error.message : "Upload failed.";
      pending.nextRetryAt = Core.nextRetryAt(pending.attempts);
      addSyncHistory(pending, "failed", pending.error);
      saveExtensionState();
      setSyncState("failed", "Upload failed", `${pending.error} Forge will retry automatically.`);
    } finally {
      state.syncing = false;
      scheduleRender();
      if (extension.sync.queue.some((item) => item.status === "pending")) setTimeout(() => processQueue(), 1000);
    }
  }

  function captureFinishIntent() {
    setSyncState("saving", "Saving locally", "Forge is waiting for the completed workout to be safely written on this device.");
    readDatabase().then((database) => {
      const active = database && database.activeSession;
      storageSet(FINISH_INTENT_KEY, JSON.stringify({ sessionId: active && active.id || "", at: new Date().toISOString() }));
      setTimeout(refreshDatabase, 450);
      setTimeout(refreshDatabase, 900);
      setTimeout(refreshDatabase, 1800);
    }).catch(() => {
      storageSet(FINISH_INTENT_KEY, JSON.stringify({ sessionId: "", at: new Date().toISOString() }));
    });
  }

  function resolveFinishIntent(database) {
    const intent = safeParse(storageGet(FINISH_INTENT_KEY), null);
    if (!intent) return;
    const since = new Date(intent.at || 0).getTime() - 300000;
    const session = completedSessions(database).find((entry) => entry.id === intent.sessionId)
      || completedSessions(database).find((entry) => !extension.sync.knownSessions[entry.id] && new Date(entry.end).getTime() >= since);
    if (session) {
      storageRemove(FINISH_INTENT_KEY);
      queueSession(session);
      return;
    }
    if (Date.now() - new Date(intent.at || 0).getTime() > 15000) {
      storageRemove(FINISH_INTENT_KEY);
      setSyncState("idle", "Cloud sync ready", "Workout finish was cancelled; no upload was queued.");
    }
  }

  function initializeKnownSessions(database) {
    if (!extension.sync.initialized) {
      completedSessions(database).forEach((session) => {
        extension.sync.knownSessions[session.id] = String(session.updatedAt || session.end);
      });
      extension.sync.initialized = true;
      saveExtensionState();
    }
  }

  async function refreshDatabase() {
    try {
      const database = await readDatabase();
      if (!database) return;
      const databaseStamp = `${database.meta && database.meta.updatedAt || ""}|${(database.sessions || []).length}|${database.activeSession && database.activeSession.updatedAt || ""}`;
      const changed = databaseStamp !== state.databaseStamp;
      state.databaseStamp = databaseStamp;
      state.database = database;
      initializeKnownSessions(database);
      resolveFinishIntent(database);
      ensureExerciseSelection();
      enhanceExistingInterface();
      if (state.open && changed) scheduleRender();
      if (changed && state.inlineTab !== "overview") renderInlineProgression();
      if (changed) renderEmbeddedSync(true);
    } catch (_) {
      // The base app owns storage availability messaging. The add-on stays quiet.
    }
  }

  function periodDays() {
    return state.period === "all" ? null : Core.number(state.period, 84);
  }

  function metricLabel(metric) {
    return ({ load: "Working load", reps: "Best set reps", volume: "Workout volume", e1rm: "Estimated strength" })[metric] || "Metric";
  }

  function metricUnit(metric, unit) {
    if (metric === "reps") return "reps";
    if (metric === "volume") return `${unit}·reps`;
    return unit;
  }

  function chartMarkup(series, metric, unit) {
    const points = series.filter((point) => point[metric] !== null && Number.isFinite(Number(point[metric])));
    if (!points.length) return '<div class="forge112-empty"><strong>No matching points yet</strong><span>Complete a workout in this variation to draw the trend.</span></div>';
    const width = 720;
    const height = 260;
    const padX = 38;
    const padY = 25;
    const values = points.map((point) => Number(point[metric]));
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (min === max) { min = Math.max(0, min * 0.9); max = max ? max * 1.1 : 1; }
    const x = (index) => points.length === 1 ? width / 2 : padX + index * ((width - padX * 2) / (points.length - 1));
    const y = (value) => height - padY - ((value - min) / (max - min)) * (height - padY * 2);
    const path = points.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(1)} ${y(Number(point[metric])).toFixed(1)}`).join(" ");
    const dots = points.map((point, index) => `<circle cx="${x(index).toFixed(1)}" cy="${y(Number(point[metric])).toFixed(1)}" r="5"><title>${escapeHtml(formatDate(point.session.date))}: ${escapeHtml(formatNumber(point[metric], 1))} ${escapeHtml(metricUnit(metric, unit))}</title></circle>`).join("");
    const dateLabels = points.length > 1 ? `<text x="${padX}" y="252">${escapeHtml(formatDate(points[0].session.date))}</text><text x="${width - padX}" y="252" text-anchor="end">${escapeHtml(formatDate(points[points.length - 1].session.date))}</text>` : `<text x="${width / 2}" y="252" text-anchor="middle">${escapeHtml(formatDate(points[0].session.date))}</text>`;
    return `<div class="forge112-chart" role="img" aria-label="${escapeHtml(metricLabel(metric))} over time">
      <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">
        <line x1="${padX}" y1="${padY}" x2="${padX}" y2="${height - padY}"></line>
        <line x1="${padX}" y1="${height - padY}" x2="${width - padX}" y2="${height - padY}"></line>
        <text x="${padX + 3}" y="${padY - 7}">${escapeHtml(formatNumber(max, 1))}</text>
        <text x="${padX + 3}" y="${height - padY - 7}">${escapeHtml(formatNumber(min, 1))}</text>
        ${dateLabels}
        <path d="${path}"></path>${dots}
      </svg>
    </div>`;
  }

  function historyMarkup(series, exercise, unit) {
    if (!series.length) return '<div class="forge112-empty"><strong>No completed workouts in this view</strong><span>Try All variations or a longer period.</span></div>';
    return `<div class="forge112-history">${[...series].reverse().map((point, pointIndex) => {
      const previous = pointIndex === series.length - 1 ? null : [...series].reverse()[pointIndex + 1];
      const delta = previous && previous.e1rm && point.e1rm ? (point.e1rm - previous.e1rm) / previous.e1rm * 100 : null;
      const timeline = new Map(Core.sessionSetTimeline(point.session).map((entry) => [String(entry.setId), entry.durationSeconds]));
      const exerciseTiming = Core.sessionExerciseDurations(point.session)[String(exercise.id)];
      return `<details ${pointIndex < 3 ? "open" : ""}>
        <summary><span><strong>${escapeHtml(formatDate(point.session.date))}</strong><small>${escapeHtml(point.session.name)} · ${escapeHtml(point.row.target || "No saved target")}</small></span><span>${formatNumber(point.volume, 0)} ${escapeHtml(unit)}·reps${exerciseTiming && exerciseTiming.seconds ? ` · ${escapeHtml(formatDurationSeconds(exerciseTiming.seconds))}` : ""}${delta === null ? "" : ` · ${delta >= 0 ? "+" : ""}${delta.toFixed(1)}% e1RM`}</span></summary>
        <div class="forge112-table-wrap"><table><thead><tr><th>Set</th><th>Type</th><th>Load</th><th>Reps</th><th>Time</th><th>Volume</th><th>e1RM</th><th>RIR</th><th>RPE</th></tr></thead><tbody>
          ${point.sets.map((value, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(value.set.type || "working")}</td><td>${formatNumber(value.rawLoad, 1)} ${escapeHtml(unit)}</td><td>${formatNumber(value.reps, 0)}</td><td>${escapeHtml(formatDurationSeconds(timeline.get(String(value.set.id))))}</td><td>${formatNumber(value.volume, 0)}</td><td>${value.e1rm === null ? "—" : formatNumber(value.e1rm, 1)}</td><td>${escapeHtml(value.set.rir === "" ? "—" : value.set.rir)}</td><td>${escapeHtml(value.set.rpe === "" ? "—" : value.set.rpe)}</td></tr>`).join("")}
        </tbody></table></div>
        ${point.session.notes || point.row.notes ? `<p class="forge112-notes">${escapeHtml([point.row.notes, point.session.notes].filter(Boolean).join(" · "))}</p>` : ""}
      </details>`;
    }).join("")}</div>`;
  }

  function renderProgress(exercise) {
    const unit = state.database.settings && state.database.settings.weightUnit || "kg";
    const series = Core.exerciseSeries(state.database, exercise, state.variation, periodDays());
    const records = Core.personalRecords(Core.exerciseSeries(state.database, exercise, state.variation, null));
    const improvement = Core.improvementSummary(series, state.metric);
    const plateau = Core.detectPlateau(series);
    const parsed = parsedFor(exercise, state.variation);
    const plan = planFor(exercise, state.variation, parsed);
    const recommendation = Core.recommendProgression(state.database, exercise, plan, state.variation, parsed);
    const latest = series[series.length - 1];
    return `<section class="forge112-intro">
      <div><p class="eyebrow">Exercise progression</p><h2>${escapeHtml(exercise.name)}</h2><p>Load, reps, volume, estimated strength, complete working sets and variation-specific targets.</p></div>
      <button type="button" class="quiet-button" data-action="export-csv">Export this view</button>
    </section>
    <section class="forge112-controls">
      <label><span>Exercise</span><select data-filter="exercise">${activeExercises().map((item) => `<option value="${escapeHtml(String(item.id))}" ${String(item.id) === String(exercise.id) ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}</select></label>
      <label><span>Variation</span><select data-filter="variation">${variantOptions(exercise, false)}</select></label>
      <label><span>Period</span><select data-filter="period"><option value="28">4 weeks</option><option value="84">12 weeks</option><option value="183">6 months</option><option value="all">All time</option></select></label>
      <label><span>Metric</span><select data-filter="metric"><option value="load">Working load</option><option value="reps">Best reps</option><option value="volume">Volume</option><option value="e1rm">Estimated strength</option></select></label>
    </section>
    <section class="forge112-stat-grid">
      <article><span>Heaviest load</span><strong>${records.load ? `${formatNumber(records.load.rawLoad, 1)} ${escapeHtml(unit)}` : "—"}</strong><small>${records.load ? formatDate(records.load.date) : "No matching set"}</small></article>
      <article><span>Best reps</span><strong>${records.reps ? formatNumber(records.reps.reps, 0) : "—"}</strong><small>${records.reps ? formatDate(records.reps.date) : "No matching set"}</small></article>
      <article><span>Best volume</span><strong>${records.volume ? formatNumber(records.volume.volume, 0) : "—"}</strong><small>${records.volume ? `${formatDate(records.volume.session.date)} · ${unit}·reps` : "No matching workout"}</small></article>
      <article><span>Best e1RM</span><strong>${records.e1rm && records.e1rm.e1rm !== null ? `${formatNumber(records.e1rm.e1rm, 1)} ${escapeHtml(unit)}` : "—"}</strong><small>Only external-load sets of 2–12 reps</small></article>
    </section>
    <section class="forge112-grid-two">
      <article class="forge112-card forge112-trend"><div class="forge112-card-head"><div><p class="eyebrow">${escapeHtml(metricLabel(state.metric))}</p><h3>${escapeHtml(improvement.label)}</h3></div><strong>${improvement.percent === null ? "—" : `${improvement.percent >= 0 ? "+" : ""}${improvement.percent.toFixed(1)}%`}</strong></div>${chartMarkup(series, state.metric, unit)}<p>${escapeHtml(improvement.detail)}</p></article>
      <article class="forge112-card forge112-next"><p class="eyebrow">Next matching workout</p><h3>${escapeHtml(recommendation.action)}</h3><strong>${escapeHtml(recommendation.loadLabel)} · ${escapeHtml(recommendation.setTargets.join(" / "))} reps</strong><p>${escapeHtml(recommendation.reason)}</p><div class="forge112-signal ${escapeHtml(plateau.level)}"><b>${escapeHtml(plateau.title)}</b><span>${escapeHtml(plateau.detail)}</span></div><small>Configured: ${escapeHtml(Core.formatPrescription(parsed))} · ${escapeHtml(Core.METHODS[recommendation.method].label)}</small></article>
    </section>
    <section class="forge112-card"><div class="forge112-card-head"><div><p class="eyebrow">Full history</p><h3>${series.length} matching workout${series.length === 1 ? "" : "s"}</h3></div><small>${latest ? `Latest ${escapeHtml(formatDate(latest.session.date))}` : "No data"}</small></div>${historyMarkup(series, exercise, unit)}</section>`;
  }

  function complementText(exercise, plan) {
    const related = [];
    (state.database.templates || []).filter((template) => !template.deletedAt).forEach((template) => {
      (template.exercises || []).filter((row) => row.exerciseId !== exercise.id && !row.deletedAt).forEach((row) => {
        const other = (state.database.exercises || []).find((candidate) => candidate.id === row.exerciseId);
        if (!other) return;
        const overlap = (other.primaryMuscles || []).filter((muscle) => (exercise.primaryMuscles || []).includes(muscle));
        if (!overlap.length) return;
        const parsed = Core.parsePrescription(row.target, { sets: 3, min: other.repMin, max: other.repMax });
        related.push({ name: other.name, template: template.name, min: parsed.ranges[0].min, max: parsed.ranges[0].max });
      });
    });
    const unique = related.filter((item, index, list) => list.findIndex((candidate) => candidate.name === item.name && candidate.min === item.min && candidate.max === item.max) === index);
    if (!unique.length) return `No overlapping programmed variation was found. ${exercise.name} currently carries its own ${plan.repMin}–${plan.repMax} rep exposure.`;
    const heavy = plan.repMax <= 6;
    const high = plan.repMin >= 10;
    const complement = unique.find((item) => heavy ? item.min >= 8 : high ? item.max <= 8 : (item.max <= 6 || item.min >= 12)) || unique[0];
    if (heavy && complement.min >= 8) return `${exercise.name} supplies low-rep strength practice, while ${complement.name} in ${complement.template} adds ${complement.min}–${complement.max}-rep volume for the same primary muscle. Keep the hard-set total recoverable.`;
    if (high && complement.max <= 8) return `${exercise.name} supplies higher-rep volume, while ${complement.name} in ${complement.template} gives the same primary muscle heavier ${complement.min}–${complement.max}-rep practice.`;
    return `${exercise.name} and ${complement.name} both train ${(exercise.primaryMuscles || ["the target muscle"]).join(" / ")}. Their ${plan.repMin}–${plan.repMax} and ${complement.min}–${complement.max} ranges can complement each other if weekly fatigue stays stable.`;
  }

  function renderPlanner(exercise) {
    const plannerVariation = state.variation === "all" ? "default" : state.variation;
    const parsed = parsedFor(exercise, plannerVariation);
    const plan = planFor(exercise, plannerVariation, parsed);
    const recommendationVariation = plannerVariation === "default" ? "all" : plannerVariation;
    const recommendation = Core.recommendProgression(state.database, exercise, plan, recommendationVariation, parsed);
    const methodAdvice = Core.recommendMethod(state.database, exercise, recommendationVariation, parsed);
    const hasSavedPlan = !!(extension.plans[planKey(exercise.id, plannerVariation)]?.updatedAt || extension.plans[planKey(exercise.id, "default")]?.updatedAt);
    const methodOptions = Object.entries(Core.METHODS).map(([value, method]) => `<option value="${value}" ${plan.method === value ? "selected" : ""}>${escapeHtml(method.label)}${methodAdvice.method === value ? " — recommended" : ""}</option>`).join("");
    const shouldSwitch = plan.method !== methodAdvice.method;
    return `<section class="forge112-intro"><div><p class="eyebrow">Trainer-style progression planner</p><h2>${escapeHtml(exercise.name)}</h2><p>Choose the rule, rep exposure, equipment-sized load step and effort target for this exercise or variation.</p></div></section>
    <section class="forge112-controls forge112-controls-two">
      <label><span>Exercise</span><select data-filter="exercise">${activeExercises().map((item) => `<option value="${escapeHtml(String(item.id))}" ${String(item.id) === String(exercise.id) ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}</select></label>
      <label><span>Apply to</span><select data-filter="variation">${variantOptions(exercise, true)}</select></label>
    </section>
    <section class="forge112-card forge112-method-advice ${shouldSwitch ? "is-switch" : "is-current"}">
      <div><p class="eyebrow">Evidence + your data</p><h3>${shouldSwitch ? "Consider " : "Recommended: "}${escapeHtml(Core.METHODS[methodAdvice.method].label)}</h3><p>${escapeHtml(methodAdvice.reason)}</p><small>${escapeHtml(methodAdvice.confidence)} confidence · ${methodAdvice.sessions} comparable workout${methodAdvice.sessions === 1 ? "" : "s"}. ${escapeHtml(methodAdvice.evidence)}</small></div>
      ${shouldSwitch ? `<button type="button" class="primary-button" data-action="apply-recommended-method" data-method="${escapeHtml(methodAdvice.method)}">Use recommended method</button>` : '<span class="forge112-advice-status">Applied to this default</span>'}
    </section>
    <section class="forge112-grid-two forge112-planner-grid">
      <form class="forge112-card forge112-plan-form" id="forge112-plan-form">
        <div class="forge112-card-head"><div><p class="eyebrow">Progression rule</p><h3>${escapeHtml(Core.METHODS[plan.method].label)}</h3></div><span class="forge112-saved">${hasSavedPlan ? "Saved locally" : "Auto-selected from history"}</span></div>
        <div class="forge112-form-grid">
          <label><span>Method</span><select name="method">${methodOptions}</select></label>
          <label><span>Working sets</span><input name="sets" type="number" min="1" max="12" value="${escapeHtml(plan.sets)}"></label>
          <label><span>Minimum reps</span><input name="repMin" type="number" min="1" max="100" value="${escapeHtml(plan.repMin)}"></label>
          <label><span>Maximum reps</span><input name="repMax" type="number" min="1" max="100" value="${escapeHtml(plan.repMax)}"></label>
          <label><span>Load increase (${escapeHtml(state.database.settings.weightUnit || "kg")})</span><input name="increment" inputmode="decimal" type="number" min="0" step="0.1" value="${escapeHtml(plan.increment)}"></label>
          <label><span>Effort measure</span><select name="effortMode"><option value="rir" ${plan.effortMode !== "rpe" ? "selected" : ""}>RIR</option><option value="rpe" ${plan.effortMode === "rpe" ? "selected" : ""}>RPE</option></select></label>
          <label><span>Target RIR</span><input name="targetRir" type="number" min="0" max="8" step="0.5" value="${escapeHtml(plan.targetRir)}"></label>
          <label><span>Maximum RPE</span><input name="targetRpe" type="number" min="1" max="10" step="0.5" value="${escapeHtml(plan.targetRpe)}"></label>
          <label><span>Total-rep goal</span><input name="totalGoal" type="number" min="1" max="500" value="${escapeHtml(plan.totalGoal)}"></label>
          <label><span>Back-off reps</span><span class="forge112-inline"><input aria-label="Back-off minimum reps" name="backoffMin" type="number" min="1" value="${escapeHtml(plan.backoffMin)}"><b>to</b><input aria-label="Back-off maximum reps" name="backoffMax" type="number" min="1" value="${escapeHtml(plan.backoffMax)}"></span></label>
          <label class="forge112-full"><span>Manual per-set targets</span><input name="manualTargets" value="${escapeHtml(plan.manualTargets)}" placeholder="6 / 6 / 5 or 3 × 8–12"></label>
        </div>
        <p class="forge112-form-help">${escapeHtml(Core.METHODS[plan.method].summary)}</p>
        <button class="primary-button" type="submit">Save progression rule</button>
      </form>
      <div class="forge112-stack">
        <article class="forge112-card forge112-next"><p class="eyebrow">Recommended next target</p><h3>${escapeHtml(recommendation.action)}</h3><strong>${escapeHtml(recommendation.loadLabel)} · ${escapeHtml(recommendation.setTargets.join(" / "))} reps</strong><p>${escapeHtml(recommendation.reason)}</p><small>${escapeHtml(recommendation.caution)}</small></article>
        <article class="forge112-card"><p class="eyebrow">How this fits the plan</p><h3>Complement, don’t duplicate</h3><p>${escapeHtml(complementText(exercise, plan))}</p></article>
      </div>
    </section>
    <section class="forge112-card"><div class="forge112-card-head"><div><p class="eyebrow">Method guide</p><h3>What each rule actually does</h3></div></div><div class="forge112-methods">${Object.entries(Core.METHODS).map(([key, method]) => `<details ${key === plan.method ? "open" : ""}><summary>${escapeHtml(method.label)}</summary><p>${escapeHtml(method.summary)}</p></details>`).join("")}</div><div class="forge112-evidence"><strong>Evidence notes</strong><p>No study establishes one universally best named progression method. Forge maps the evidence on load specificity, rep-versus-load progression and autoregulation to the practical choices above, then checks that choice against your own history.</p><a href="https://pubmed.ncbi.nlm.nih.gov/41843416/" target="_blank" rel="noopener">ACSM 2026 position stand</a><a href="https://pubmed.ncbi.nlm.nih.gov/36199287/" target="_blank" rel="noopener">Load vs rep progression trial</a><a href="https://pubmed.ncbi.nlm.nih.gov/28834797/" target="_blank" rel="noopener">High- vs low-load review</a><a href="https://pubmed.ncbi.nlm.nih.gov/33776802/" target="_blank" rel="noopener">Autoregulation review</a></div></section>`;
  }

  function readinessSignals() {
    const body = [...(state.database.body || [])].filter((entry) => !entry.deletedAt).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    if (!body) return { level: "watch", title: "Recovery data is sparse", detail: "Add a current check-in before using fatigue signals to change training." };
    const sleep = Core.number(body.sleep, 0);
    const soreness = Core.number(body.soreness, 0);
    const energy = Core.number(body.energy, 0);
    if (body.illness || body.pain) return { level: "warn", title: "Recovery warning", detail: body.pain ? "Pain was reported. Avoid aggravating patterns and consider professional guidance." : "Illness was reported. Reduce or postpone hard training." };
    if ((sleep && sleep < 6) || soreness >= 4 || (energy && energy <= 2)) return { level: "warn", title: "Fatigue may be elevated", detail: "Recent sleep, soreness or energy supports holding load and reducing the dose if performance drops." };
    return { level: "good", title: "No strong recovery warning", detail: "Recent check-in data does not justify reducing the plan automatically. Reassess after the first set." };
  }

  function renderCoach(exercise) {
    const weekly = Core.weeklyBalance(state.database);
    const series = Core.exerciseSeries(state.database, exercise, state.variation, 84);
    const plateau = Core.detectPlateau(series);
    const recovery = readinessSignals();
    const parsed = parsedFor(exercise, state.variation);
    const recommendation = Core.recommendProgression(state.database, exercise, planFor(exercise, state.variation, parsed), state.variation, parsed);
    const muscleRows = Object.entries(weekly.muscles || {}).sort((a, b) => b[1] - a[1]);
    const totalRanges = Math.max(1, weekly.ranges.strength + weekly.ranges.moderate + weekly.ranges.high);
    return `<section class="forge112-intro"><div><p class="eyebrow">Coaching review</p><h2>Training signals, with the reason shown</h2><p>Recommendations stay conservative when performance, recovery or effort information is missing.</p></div></section>
    <section class="forge112-controls forge112-controls-two"><label><span>Exercise to review</span><select data-filter="exercise">${activeExercises().map((item) => `<option value="${escapeHtml(String(item.id))}" ${String(item.id) === String(exercise.id) ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}</select></label><label><span>Variation</span><select data-filter="variation">${variantOptions(exercise, false)}</select></label></section>
    <section class="forge112-stat-grid forge112-coach-stats">
      <article><span>Low-rep sets</span><strong>${weekly.ranges.strength}</strong><small>${Math.round(weekly.ranges.strength / totalRanges * 100)}% at 1–5 reps</small></article>
      <article><span>Moderate-rep sets</span><strong>${weekly.ranges.moderate}</strong><small>${Math.round(weekly.ranges.moderate / totalRanges * 100)}% at 6–12 reps</small></article>
      <article><span>High-rep sets</span><strong>${weekly.ranges.high}</strong><small>${Math.round(weekly.ranges.high / totalRanges * 100)}% at 13+ reps</small></article>
      <article><span>Weekly hard sets</span><strong>${weekly.ranges.strength + weekly.ranges.moderate + weekly.ranges.high}</strong><small>Warm-ups excluded</small></article>
    </section>
    <section class="forge112-grid-two">
      <article class="forge112-card"><p class="eyebrow">Plateau check · ${escapeHtml(exercise.name)}</p><h3>${escapeHtml(plateau.title)}</h3><p>${escapeHtml(plateau.detail)}</p><div class="forge112-signal ${escapeHtml(plateau.level)}"><b>${escapeHtml(recommendation.action)}</b><span>${escapeHtml(recommendation.reason)}</span></div></article>
      <article class="forge112-card"><p class="eyebrow">Fatigue & recovery</p><h3>${escapeHtml(recovery.title)}</h3><p>${escapeHtml(recovery.detail)}</p><small>No medical diagnosis is inferred from workout or check-in data.</small></article>
    </section>
    <section class="forge112-card"><div class="forge112-card-head"><div><p class="eyebrow">Seven-day muscle totals</p><h3>Direct sets + 0.5 for secondary work</h3></div></div>${muscleRows.length ? `<div class="forge112-muscles">${muscleRows.map(([muscle, sets]) => `<div><span>${escapeHtml(muscle)}</span><i><b style="width:${Math.min(100, sets / Math.max(1, muscleRows[0][1]) * 100)}%"></b></i><strong>${formatNumber(sets, 1)}</strong></div>`).join("")}</div>` : '<div class="forge112-empty"><strong>No completed sets this week</strong><span>Weekly muscle totals appear after a workout is completed.</span></div>'}</section>`;
  }

  function renderSync() {
    const queue = extension.sync.queue;
    const config = state.database.settings && state.database.settings.sheetSync || {};
    const last = extension.sync.lastState;
    return `<section class="forge112-intro"><div><p class="eyebrow">Local-first cloud receipts</p><h2>Workout sync status</h2><p>A sent request is never labelled successful until the backend returns the same request ID.</p></div><button type="button" class="primary-button" data-action="retry-all">Retry pending</button></section>
    <section class="forge112-stat-grid forge112-sync-stats">
      <article><span>Current state</span><strong class="forge112-state-${escapeHtml(last.code)}">${escapeHtml(last.label)}</strong><small>${escapeHtml(last.detail)}</small></article>
      <article><span>Pending workouts</span><strong>${queue.filter((item) => item.status !== "confirmed").length}</strong><small>Saved in a persistent local queue</small></article>
      <article><span>Backend</span><strong>${config.url && config.token ? "Configured" : "Needs setup"}</strong><small>${escapeHtml(config.backendVersion || "Existing Google Sheets connection")}</small></article>
      <article><span>Automatic upload</span><strong>${config.autoPush === false ? "Paused" : "On"}</strong><small>Runs after each completed workout</small></article>
    </section>
    <section class="forge112-grid-two">
      <article class="forge112-card"><div class="forge112-card-head"><div><p class="eyebrow">Upload queue</p><h3>${queue.length ? `${queue.length} workout${queue.length === 1 ? "" : "s"}` : "Queue is clear"}</h3></div></div>${queue.length ? `<div class="forge112-sync-list">${queue.map((item) => `<div><span class="forge112-sync-dot ${escapeHtml(item.status)}"></span><span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(formatDate(item.date))} · ${escapeHtml(item.status)}${item.error ? ` · ${escapeHtml(item.error)}` : ""}</small></span><button type="button" class="quiet-button" data-action="retry-one" data-id="${escapeHtml(item.id)}">Retry</button></div>`).join("")}</div>` : '<div class="forge112-empty"><strong>No pending uploads</strong><span>The next completed workout will be saved locally, queued, uploaded and receipt-checked.</span></div>'}</article>
      <article class="forge112-card"><div class="forge112-card-head"><div><p class="eyebrow">Sync history</p><h3>Recent receipts & attempts</h3></div></div>${extension.sync.history.length ? `<div class="forge112-sync-list forge112-receipts">${extension.sync.history.map((item) => `<div><span class="forge112-sync-dot ${escapeHtml(item.status)}"></span><span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.status)} · ${escapeHtml(relativeTime(item.at))}<br>${escapeHtml(item.detail)}</small></span></div>`).join("")}</div>` : '<div class="forge112-empty"><strong>No 11.2 sync attempts yet</strong><span>Existing manual sync remains available in Data & sync.</span></div>'}</article>
    </section>`;
  }

  function progressionPage() {
    const heading = document.querySelector(".top-bar h1");
    const main = document.querySelector("main.content");
    return heading && main && ["Progress", "Progression"].includes(heading.textContent.trim()) ? { heading, main } : null;
  }

  function restoreProgressionOverview() {
    document.querySelectorAll('[data-forge-overview-hidden="true"]').forEach((node) => {
      node.hidden = false;
      node.removeAttribute("data-forge-overview-hidden");
    });
    const content = document.getElementById("forge112-inline-content");
    if (content) content.remove();
  }

  function renderInlineProgression() {
    const page = progressionPage();
    if (!page) return;
    const sections = document.getElementById("forge112-progression-sections");
    if (!sections) return;
    sections.querySelectorAll("button[data-forge-section]").forEach((button) => {
      button.classList.toggle("active", button.dataset.forgeSection === state.inlineTab);
    });
    if (state.inlineTab === "overview") {
      restoreProgressionOverview();
      return;
    }
    [...page.main.children].forEach((node) => {
      if (node === sections || node.id === "forge112-inline-content") return;
      node.hidden = true;
      node.setAttribute("data-forge-overview-hidden", "true");
    });
    let content = document.getElementById("forge112-inline-content");
    if (!content) {
      content = document.createElement("section");
      content.id = "forge112-inline-content";
      sections.insertAdjacentElement("afterend", content);
    }
    const exercise = selectedExercise();
    if (!exercise) content.innerHTML = '<div class="forge112-empty"><strong>No exercises found</strong><span>Create an exercise in the existing Exercise library first.</span></div>';
    else if (state.inlineTab === "planner") content.innerHTML = renderPlanner(exercise);
    else if (state.inlineTab === "coach") content.innerHTML = renderCoach(exercise);
    else content.innerHTML = renderProgress(exercise);
    syncSelectValues(content);
  }

  function dataSyncPage() {
    const layout = document.querySelector(".more-layout");
    if (!layout) return null;
    const navigation = layout.querySelector(".settings-nav");
    const content = layout.querySelector(".settings-content");
    const active = navigation && [...navigation.querySelectorAll(":scope > button")]
      .find((button) => button.classList.contains("active"));
    return active && active.textContent.trim().startsWith("Data & sync") && content ? { navigation, content } : null;
  }

  function renderEmbeddedSync(force) {
    const page = dataSyncPage();
    const existing = document.getElementById("forge112-inline-sync");
    if (!page) {
      if (existing) existing.remove();
      return;
    }
    const section = existing || document.createElement("section");
    section.id = "forge112-inline-sync";
    if (!existing) page.content.appendChild(section);
    if (force || !section.dataset.rendered) {
      section.innerHTML = renderSync();
      section.dataset.rendered = "true";
    }
  }

  function openSyncInMore() {
    const showDataSync = () => {
      const button = [...document.querySelectorAll(".more-layout .settings-nav > button")]
        .find((candidate) => candidate.textContent.trim().startsWith("Data & sync"));
      if (button && !button.classList.contains("active")) button.click();
      requestAnimationFrame(() => renderEmbeddedSync(true));
    };
    const current = document.querySelector(".top-bar h1");
    if (current && current.textContent.trim() === "More") {
      showDataSync();
      return;
    }
    const moreButton = baseNavButtons("More")[0];
    if (moreButton) moreButton.click();
    requestAnimationFrame(showDataSync);
  }

  function overlayElement() {
    let overlay = document.getElementById("forge112-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "forge112-overlay";
      overlay.hidden = true;
      overlay.innerHTML = `<div class="forge112-shell"><header><div class="forge112-brand"><span>F</span><div><strong id="forge112-section-title">Progression</strong><small>11.2.0 FLAT</small></div></div><nav id="forge112-overlay-nav" aria-label="Progression navigation"></nav><button class="forge112-close" type="button" data-action="close" aria-label="Close section">×</button></header><main id="forge112-body"></main></div>`;
      document.body.appendChild(overlay);
    }
    return overlay;
  }

  function syncSelectValues(overlay) {
    const exercise = overlay.querySelector('[data-filter="exercise"]');
    if (exercise) {
      const desired = String(state.exerciseId || "");
      if ([...exercise.options].some((option) => option.value === desired)) exercise.value = desired;
    }
    const variation = overlay.querySelector('[data-filter="variation"]');
    if (variation) {
      const desired = state.tab === "planner" && state.variation === "all" ? "default" : state.variation;
      variation.value = [...variation.options].some((option) => option.value === desired) ? desired : variation.options[0] && variation.options[0].value;
      state.variation = variation.value || (state.tab === "planner" ? "default" : "all");
    }
    const period = overlay.querySelector('[data-filter="period"]');
    if (period) period.value = state.period;
    const metric = overlay.querySelector('[data-filter="metric"]');
    if (metric) metric.value = state.metric;
  }

  function renderOverlay() {
    state.renderQueued = false;
    if (!state.open || !state.database) return;
    const overlay = overlayElement();
    const exercise = selectedExercise();
    overlay.hidden = false;
    const syncMode = state.tab === "sync";
    const title = overlay.querySelector("#forge112-section-title");
    const nav = overlay.querySelector("#forge112-overlay-nav");
    if (title) title.textContent = syncMode ? "More" : "Progression";
    if (nav) {
      nav.setAttribute("aria-label", syncMode ? "More navigation" : "Progression navigation");
      nav.innerHTML = syncMode
        ? '<button data-tab="sync">Sync status</button>'
        : '<button data-tab="progress">Exercise progress</button><button data-tab="coach">Coach</button><button data-tab="planner">Planner</button>';
    }
    overlay.querySelectorAll("[data-tab]").forEach((button) => button.classList.toggle("active", button.dataset.tab === state.tab));
    const body = overlay.querySelector("#forge112-body");
    if (!exercise) body.innerHTML = '<div class="forge112-empty"><strong>No exercises found</strong><span>Create an exercise in the existing Exercise library first.</span></div>';
    else if (state.tab === "planner") body.innerHTML = renderPlanner(exercise);
    else if (state.tab === "coach") body.innerHTML = renderCoach(exercise);
    else if (state.tab === "sync") body.innerHTML = renderSync();
    else body.innerHTML = renderProgress(exercise);
    syncSelectValues(overlay);
    document.documentElement.classList.add("forge112-open");
  }

  function scheduleRender() {
    if (!state.open || state.renderQueued) return;
    state.renderQueued = true;
    requestAnimationFrame(renderOverlay);
  }

  function openOverlay(tab, exerciseId) {
    state.open = true;
    state.tab = tab || state.tab;
    if (exerciseId) state.exerciseId = exerciseId;
    if (state.tab === "planner" && state.variation === "all") state.variation = "default";
    if (state.tab !== "planner" && state.variation === "default") state.variation = "all";
    renderOverlay();
  }

  function closeOverlay() {
    state.open = false;
    const overlay = overlayElement();
    overlay.hidden = true;
    document.documentElement.classList.remove("forge112-open");
  }

  function savePlan(form) {
    const exercise = selectedExercise();
    if (!exercise) return;
    const data = new FormData(form);
    const variation = state.variation || "default";
    const numeric = (name, fallback) => Core.number(data.get(name), fallback);
    const plan = {
      method: String(data.get("method") || "double"),
      sets: Math.max(1, Math.min(12, Math.round(numeric("sets", 3)))),
      repMin: Math.max(1, Math.round(numeric("repMin", 6))),
      repMax: Math.max(1, Math.round(numeric("repMax", 12))),
      increment: Math.max(0, numeric("increment", exercise.increment || 0)),
      effortMode: String(data.get("effortMode") || "rir"),
      targetRir: Math.max(0, numeric("targetRir", 2)),
      targetRpe: Math.max(1, Math.min(10, numeric("targetRpe", 8))),
      totalGoal: Math.max(1, Math.round(numeric("totalGoal", 30))),
      backoffMin: Math.max(1, Math.round(numeric("backoffMin", 8))),
      backoffMax: Math.max(1, Math.round(numeric("backoffMax", 12))),
      manualTargets: String(data.get("manualTargets") || ""),
      updatedAt: new Date().toISOString()
    };
    if (plan.repMax < plan.repMin) plan.repMax = plan.repMin;
    if (plan.backoffMax < plan.backoffMin) plan.backoffMax = plan.backoffMin;
    extension.plans[planKey(exercise.id, variation)] = plan;
    saveExtensionState();
    setSyncState("idle", "Planner saved locally", `${exercise.name} keeps its own ${Core.METHODS[plan.method].label.toLowerCase()} rule.`);
    if (state.inlineTab === "planner" && progressionPage()) renderInlineProgression();
    else renderOverlay();
  }

  function exportCsv() {
    const exercise = selectedExercise();
    if (!exercise) return;
    const series = Core.exerciseSeries(state.database, exercise, state.variation, periodDays());
    const rows = [["date", "workout", "variation", "target", "set", "type", "load", "reps", "set_interval_seconds", "volume", "estimated_1rm", "rir", "rpe"]];
    series.forEach((point) => {
      const timeline = new Map(Core.sessionSetTimeline(point.session).map((entry) => [String(entry.setId), entry.durationSeconds]));
      point.sets.forEach((value, index) => rows.push([
        point.session.date, point.session.name, point.variantKey, point.row.target || "", index + 1, value.set.type || "working", value.rawLoad, value.reps, timeline.get(String(value.set.id)) || "", value.volume.toFixed(2), value.e1rm === null ? "" : value.e1rm.toFixed(2), value.set.rir || "", value.set.rpe || ""
      ]));
    });
    const csv = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    link.download = `forge-${exercise.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-progression.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  function applyRecommendedMethod(method) {
    const exercise = selectedExercise();
    if (!exercise || !Core.METHODS[method]) return;
    const variation = state.variation || "default";
    const parsed = parsedFor(exercise, variation);
    const current = planFor(exercise, variation, parsed);
    extension.plans[planKey(exercise.id, variation)] = {
      ...current,
      method,
      updatedAt: new Date().toISOString()
    };
    saveExtensionState();
    setSyncState("idle", "Planner updated locally", `${exercise.name} now uses ${Core.METHODS[method].label.toLowerCase()}.`);
    if (state.inlineTab === "planner" && progressionPage()) renderInlineProgression();
    else renderOverlay();
  }

  function handleOverlayClick(event) {
    const target = event.target.closest("button");
    if (!target) return;
    if (target.dataset.tab) {
      state.tab = target.dataset.tab;
      if (state.tab === "planner" && state.variation === "all") state.variation = "default";
      if (state.tab !== "planner" && state.variation === "default") state.variation = "all";
      renderOverlay();
      return;
    }
    if (target.dataset.action === "close") closeOverlay();
    if (target.dataset.action === "export-csv") exportCsv();
    if (target.dataset.action === "apply-recommended-method") applyRecommendedMethod(target.dataset.method);
    if (target.dataset.action === "retry-all") {
      extension.sync.queue.forEach((item) => { if (item.status !== "confirmed") { item.status = "pending"; item.nextRetryAt = 0; } });
      saveExtensionState();
      processQueue(true);
      renderOverlay();
      renderEmbeddedSync(true);
    }
    if (target.dataset.action === "retry-one") {
      const item = extension.sync.queue.find((entry) => entry.id === target.dataset.id);
      if (item) { item.status = "pending"; item.nextRetryAt = 0; saveExtensionState(); processQueue(true); renderOverlay(); }
      renderEmbeddedSync(true);
    }
  }

  function handleOverlayChange(event) {
    const filter = event.target.dataset && event.target.dataset.filter;
    if (!filter) return;
    const nextValue = String(event.target.value || "");
    if (filter === "exercise") state.exerciseId = nextValue;
    else state[filter] = nextValue;
    if (filter === "exercise") state.variation = state.tab === "planner" ? "default" : "all";
    if (event.target.closest("#forge112-inline-content")) renderInlineProgression();
    else renderOverlay();
  }

  function handleOverlaySubmit(event) {
    if (event.target.id !== "forge112-plan-form") return;
    event.preventDefault();
    savePlan(event.target);
  }

  function baseNavButtons(label) {
    return [...document.querySelectorAll(".side-nav nav > button, .mobile-nav > button")]
      .filter((button) => button.textContent.trim().replace(/\s+/g, " ").endsWith(label));
  }

  function renameProgressNavigation() {
    baseNavButtons("Progress").forEach((button) => {
      const label = button.querySelector("span") || button;
      label.textContent = "Progression";
      button.setAttribute("aria-label", "Progression");
    });
  }

  function installProgressionSections() {
    const page = progressionPage();
    const existing = document.getElementById("forge112-progression-sections");
    if (!page) {
      restoreProgressionOverview();
      if (existing) existing.remove();
      return;
    }
    const { heading, main } = page;
    if (heading.textContent.trim() !== "Progression") heading.textContent = "Progression";
    let sections = existing;
    let created = false;
    if (!sections) {
      created = true;
      sections = document.createElement("nav");
      sections.id = "forge112-progression-sections";
      sections.className = "forge112-section-nav";
      sections.setAttribute("aria-label", "Progression sections");
      sections.innerHTML = '<button type="button" class="active" data-forge-section="overview"><span>01</span><b>Overview</b></button><button type="button" data-forge-section="progress"><span>02</span><b>Exercise progress</b></button><button type="button" data-forge-section="coach"><span>03</span><b>Coach</b></button><button type="button" data-forge-section="planner"><span>04</span><b>Planner</b></button>';
      sections.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-forge-section]");
        if (!button) return;
        state.inlineTab = button.dataset.forgeSection || "overview";
        state.tab = state.inlineTab === "overview" ? "progress" : state.inlineTab;
        if (state.tab === "planner" && state.variation === "all") state.variation = "default";
        if (state.tab !== "planner" && state.variation === "default") state.variation = "all";
        renderInlineProgression();
      });
      main.insertBefore(sections, main.firstChild);
    }
    if (created || (state.inlineTab !== "overview" && !document.getElementById("forge112-inline-content"))) renderInlineProgression();
  }

  function installLaunchers() {
    document.querySelectorAll(".forge112-launch, .forge112-sync-button, .forge112-more-sync").forEach((node) => node.remove());
    renameProgressNavigation();
    installProgressionSections();
    renderEmbeddedSync();
    document.querySelectorAll(".brand small").forEach((node) => {
      if (!node.textContent.includes("11.2.0")) node.textContent = "Athlete OS · 11.2.0";
    });
    renderSyncStrip();
  }

  function renderSyncStrip() {
    const topButton = document.querySelector(".forge112-sync-button");
    const current = extension.sync.lastState;
    const pending = extension.sync.queue.filter((item) => item.status !== "confirmed").length;
    if (topButton) {
      topButton.className = `forge112-sync-button state-${current.code}`;
      const topMarkup = `<span></span><b>${escapeHtml(current.label)}</b>${pending ? `<em>${pending}</em>` : ""}`;
      if (topButton.innerHTML !== topMarkup) topButton.innerHTML = topMarkup;
      topButton.title = current.detail;
    }
    let strip = document.getElementById("forge112-sync-strip");
    if (!strip) {
      strip = document.createElement("button");
      strip.id = "forge112-sync-strip";
      strip.type = "button";
      strip.addEventListener("click", openSyncInMore);
      document.body.appendChild(strip);
    }
    strip.className = `state-${current.code}`;
    strip.hidden = current.code === "idle" && !pending;
    const stripMarkup = `<span></span><strong>${escapeHtml(current.label)}</strong><small>${escapeHtml(current.detail)}</small>`;
    if (strip.innerHTML !== stripMarkup) strip.innerHTML = stripMarkup;
  }

  function enhanceLiveTarget() {
    if (!state.database || !state.database.activeSession) return;
    const panel = document.querySelector(".exercise-panel");
    if (!panel) return;
    const heading = panel.querySelector(".exercise-heading h2");
    const callout = panel.querySelector(".coach-callout");
    if (!heading || !callout) return;
    const name = heading.textContent.trim();
    const exercise = (state.database.exercises || []).find((entry) => entry.name === name && !entry.deletedAt);
    const row = (state.database.activeSession.exercises || []).find((entry) => entry.exerciseId === (exercise && exercise.id))
      || (state.database.activeSession.exercises || []).find((entry) => entry.name === name);
    if (!exercise || !row) return;
    const workingCount = (row.sets || []).filter((set) => !set.deletedAt && set.type !== "warmup").length || 3;
    const variation = Core.sessionVariantKey(state.database.activeSession, row);
    const prescription = Core.parsePrescription(row.target, { sets: workingCount, min: exercise.repMin, max: exercise.repMax });
    const plan = planFor(exercise, variation, prescription);
    if (!extension.plans[planKey(exercise.id, variation)]) plan.sets = workingCount;
    const recommendation = Core.recommendProgression(state.database, exercise, plan, variation, prescription);
    const eyebrow = callout.querySelector(".eyebrow");
    const strong = callout.querySelector("strong");
    const small = callout.querySelector("small");
    const targetText = `${recommendation.loadLabel} · target ${recommendation.setTargets.join(" / ")}`;
    if (eyebrow && eyebrow.textContent !== recommendation.action) eyebrow.textContent = recommendation.action;
    if (strong && strong.textContent !== targetText) strong.textContent = targetText;
    if (small && small.textContent !== recommendation.reason) small.textContent = recommendation.reason;
  }

  function liveWorkoutContext() {
    const session = state.database && state.database.activeSession;
    const panel = document.querySelector(".exercise-panel");
    const name = panel && panel.querySelector(".exercise-heading h2") && panel.querySelector(".exercise-heading h2").textContent.trim();
    if (!session || !panel || !name) return null;
    const exercise = (state.database.exercises || []).find((entry) => !entry.deletedAt && entry.name === name);
    const row = (session.exercises || []).find((entry) => String(entry.exerciseId) === String(exercise && exercise.id))
      || (session.exercises || []).find((entry) => entry.name === name);
    return exercise && row ? { session, panel, exercise, row } : null;
  }

  function previousWorkoutRow(exerciseId) {
    const sessions = [...(state.database && state.database.sessions || [])]
      .filter((session) => session && session.end && !session.deletedAt)
      .sort((a, b) => String(b.end || b.date).localeCompare(String(a.end || a.date)));
    for (const session of sessions) {
      const row = (session.exercises || []).find((entry) => String(entry.exerciseId) === String(exerciseId) && !entry.deletedAt);
      if (row) return row;
    }
    return null;
  }

  function displayedInputLoad(value, context) {
    if (value === "" || value === null || value === undefined) return "";
    let load = Number(value);
    if (!Number.isFinite(load)) return String(value);
    const mode = context.panel.querySelector(".load-entry-switch .active")?.textContent.trim().toLowerCase();
    if (mode === "total" && ["bodyweight-full", "bodyweight-partial"].includes(context.exercise.loadMode)) {
      const factor = context.exercise.loadMode === "bodyweight-partial" ? Core.number(context.exercise.bodyweightFactor, 1) : 1;
      load += Core.number(context.session.bodyweightSnapshot, 0) * factor;
    }
    if ((state.database.settings && state.database.settings.weightUnit) === "lb") load *= 2.2046226218;
    return String(Math.round(load * 10) / 10);
  }

  function inputForCopy(operation) {
    const panel = document.querySelector(".exercise-panel");
    const card = panel && panel.querySelectorAll(".set-card")[operation.setIndex];
    if (!card) return null;
    const root = operation.segmentIndex === null
      ? card.querySelector(".set-card-main")
      : card.querySelectorAll(".segment-row")[operation.segmentIndex];
    if (!root) return null;
    const labels = [...root.querySelectorAll("label")];
    const wanted = operation.field === "load" ? /weight|assistance|load/i
      : operation.field === "rir" ? /^rir$/i
      : operation.field === "restSeconds" ? /rest sec/i
      : operation.field === "duration" ? /seconds/i
      : /reps/i;
    const label = labels.find((candidate) => wanted.test(candidate.querySelector("span, small")?.textContent.trim() || ""));
    return label && label.querySelector("input");
  }

  function commitInputValue(input, value) {
    if (!input) return;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    input.focus();
    if (setter) setter.call(input, String(value));
    else input.value = String(value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.blur();
  }

  function copyPreviousWorkout(button) {
    const context = liveWorkoutContext();
    const previous = context && previousWorkoutRow(context.exercise.id);
    if (!context || !previous) {
      if (button) button.textContent = "No previous workout";
      return;
    }
    const operations = [];
    (context.row.sets || []).forEach((set, setIndex) => {
      const old = (previous.sets || [])[setIndex];
      if (!old) return;
      ["load", "reps", "duration", "rir"].forEach((field) => {
        if (old[field] === undefined || old[field] === null) return;
        operations.push({ setIndex, segmentIndex: null, field, value: field === "load" ? displayedInputLoad(old[field], context) : old[field] });
      });
      (set.segments || []).forEach((segment, segmentIndex) => {
        const oldSegment = (old.segments || [])[segmentIndex];
        if (!oldSegment) {
          if (old.load !== undefined && old.load !== null) operations.push({ setIndex, segmentIndex, field: "load", value: displayedInputLoad(old.load, context) });
          return;
        }
        ["load", "reps", "duration", "restSeconds"].forEach((field) => {
          if (oldSegment[field] === undefined || oldSegment[field] === null) return;
          operations.push({ setIndex, segmentIndex, field, value: field === "load" ? displayedInputLoad(oldSegment[field], context) : oldSegment[field] });
        });
      });
    });
    let index = 0;
    const applyNext = () => {
      const operation = operations[index++];
      if (!operation) {
        const current = document.querySelector("[data-forge-copy-previous]");
        if (current) {
          current.textContent = "✓ Previous workout copied";
          window.setTimeout(() => { if (current.isConnected) current.textContent = "Copy previous workout"; }, 1800);
        }
        return;
      }
      commitInputValue(inputForCopy(operation), operation.value);
      window.setTimeout(applyNext, 16);
    };
    applyNext();
  }

  function clusterCardByIndex(index) {
    return [...document.querySelectorAll(".exercise-panel .set-card.forge112-cluster")]
      .find((card) => card.dataset.forgeSetIndex === String(index));
  }

  function syncClusterSegments(index, targetDone, attempts) {
    const card = clusterCardByIndex(index);
    if (!card || attempts > 8) return;
    const mismatch = [...card.querySelectorAll(".segment-row")]
      .find((row) => row.classList.contains("is-done") !== targetDone);
    if (!mismatch) return;
    mismatch.querySelector(".segment-check")?.click();
    window.setTimeout(() => syncClusterSegments(index, targetDone, attempts + 1), 24);
  }

  function supersetKey(sessionId, groupId) {
    return `${sessionId}::${groupId}`;
  }

  function navigateAndToggleRows(rows, roundIndex, targetDone, onComplete) {
    let index = 0;
    const next = () => {
      const row = rows[index++];
      if (!row) {
        if (onComplete) onComplete();
        return;
      }
      const allRows = state.database.activeSession && state.database.activeSession.exercises || [];
      const rowIndex = allRows.findIndex((entry) => entry.id === row.id);
      const queueButton = document.querySelectorAll(".queue-item")[rowIndex];
      if (queueButton) queueButton.click();
      window.setTimeout(() => {
        const card = document.querySelectorAll(".exercise-panel .set-card")[roundIndex];
        const complete = card && card.querySelector(".complete-set");
        if (complete && card.classList.contains("is-done") !== targetDone) complete.click();
        window.setTimeout(next, 50);
      }, 50);
    };
    next();
  }

  function handleSupersetRound(button) {
    const context = liveWorkoutContext();
    if (!context || !context.row.groupId) return;
    const rows = (context.session.exercises || []).filter((row) => row.groupId === context.row.groupId && !row.deletedAt).sort((a, b) => Core.number(a.order, 0) - Core.number(b.order, 0));
    const roundIndex = Math.max(0, Core.number(button.dataset.round, 1) - 1);
    const key = supersetKey(context.session.id, context.row.groupId);
    const started = extension.timing.supersetStarts[key];
    if (!started || Core.number(started.round, 0) !== roundIndex + 1) {
      extension.timing.supersetStarts[key] = { round: roundIndex + 1, at: new Date().toISOString() };
      saveExtensionState();
      enhanceSupersetControls();
      return;
    }
    const finishedAt = new Date().toISOString();
    const durationSeconds = Math.round((new Date(finishedAt).getTime() - new Date(started.at).getTime()) / 1000);
    navigateAndToggleRows(rows, roundIndex, true, () => {
      extension.timing.supersetRounds.push({
        sessionId: context.session.id,
        groupId: context.row.groupId,
        round: roundIndex + 1,
        exerciseIds: rows.map((row) => row.exerciseId),
        startedAt: started.at,
        completedAt: finishedAt,
        durationSeconds: Core.plausibleSetInterval(durationSeconds) ? durationSeconds : null
      });
      extension.timing.supersetRounds = extension.timing.supersetRounds.slice(-300);
      extension.timing.supersetStarts[key] = { round: roundIndex + 2, at: finishedAt };
      saveExtensionState();
      window.setTimeout(() => { refreshDatabase(); enhanceSupersetControls(); }, 160);
    });
  }

  function reopenSupersetRound(button) {
    const context = liveWorkoutContext();
    if (!context || !context.row.groupId) return;
    const rows = (context.session.exercises || []).filter((row) => row.groupId === context.row.groupId && !row.deletedAt).sort((a, b) => Core.number(a.order, 0) - Core.number(b.order, 0));
    const roundIndex = Math.max(0, Core.number(button.dataset.round, 1) - 1);
    const key = supersetKey(context.session.id, context.row.groupId);
    navigateAndToggleRows(rows, roundIndex, false, () => {
      extension.timing.supersetRounds = extension.timing.supersetRounds.filter((round) => !(round.sessionId === context.session.id && round.groupId === context.row.groupId && round.round === roundIndex + 1));
      extension.timing.supersetStarts[key] = { round: roundIndex + 1, at: new Date().toISOString() };
      saveExtensionState();
      window.setTimeout(() => refreshDatabase(), 160);
    });
  }

  function enhanceSupersetControls() {
    const context = liveWorkoutContext();
    const existing = document.querySelector(".forge112-superset-control");
    if (!context || !context.row.groupId) {
      if (existing) existing.remove();
      return;
    }
    const rows = (context.session.exercises || []).filter((row) => row.groupId === context.row.groupId && !row.deletedAt).sort((a, b) => Core.number(a.order, 0) - Core.number(b.order, 0));
    if (rows.length < 2) return;
    const completeRounds = Math.min(...rows.map((row) => (row.sets || []).filter((set) => set.done && !set.deletedAt).length));
    const maxRounds = Math.max(...rows.map((row) => (row.sets || []).filter((set) => !set.deletedAt).length));
    const nextRound = Math.min(maxRounds, completeRounds + 1);
    const key = supersetKey(context.session.id, context.row.groupId);
    const started = extension.timing.supersetStarts[key];
    const elapsed = started && Core.number(started.round, 0) === nextRound ? Math.max(0, Math.round((Date.now() - new Date(started.at).getTime()) / 1000)) : 0;
    const control = existing || document.createElement("div");
    control.className = "forge112-superset-control";
    const groupIds = [...new Set((context.session.exercises || []).map((row) => row.groupId).filter(Boolean))];
    const groupIndex = Math.max(0, groupIds.indexOf(context.row.groupId));
    const groupLabel = String.fromCharCode(65 + groupIndex);
    const markup = `<div><p class="eyebrow">Superset ${groupLabel} · ${rows.length} exercises</p><strong>${escapeHtml(rows.map((row) => row.name || (state.database.exercises || []).find((exercise) => String(exercise.id) === String(row.exerciseId))?.name || "Exercise").join(" + "))}</strong><small>${completeRounds}/${maxRounds} rounds complete · this group has its own clock</small></div><div class="forge112-superset-actions">${completeRounds < maxRounds ? `<button type="button" class="primary-button" data-forge-superset-round data-round="${nextRound}">${elapsed ? `Complete round ${nextRound} · ${formatDurationSeconds(elapsed)}` : `Start round ${nextRound}`}</button>` : '<span class="forge112-round-complete">All rounds complete</span>'}${completeRounds ? `<button type="button" class="quiet-button" data-forge-reopen-superset data-round="${completeRounds}">Reopen round ${completeRounds}</button>` : ""}</div>`;
    if (control.dataset.renderSignature !== markup) {
      control.innerHTML = markup;
      control.dataset.renderSignature = markup;
    }
    if (!existing) (context.panel.querySelector(".coach-callout") || context.panel.querySelector(".exercise-heading")).insertAdjacentElement("afterend", control);
  }

  function enhanceWorkoutTiming() {
    const context = liveWorkoutContext();
    if (!context) return;
    const timeline = new Map(Core.sessionSetTimeline(context.session).map((entry) => [String(entry.setId), entry]));
    const exerciseTiming = Core.sessionExerciseDurations(context.session)[String(context.exercise.id)];
    context.panel.querySelectorAll(".set-card").forEach((card, index) => {
      card.dataset.forgeSetIndex = String(index);
      const set = (context.row.sets || [])[index];
      card.classList.toggle("forge112-cluster", !!set && set.type === "cluster");
      const main = card.querySelector(".set-card-main");
      if (!set || !main) return;
      if (set.type === "cluster") {
        const button = main.querySelector(".complete-set");
        if (button) button.setAttribute("aria-label", `${set.done ? "Reopen" : "Complete"} cluster ${index + 1} and all mini-sets`);
      }
      let badge = main.querySelector(".forge112-set-time");
      const timing = timeline.get(String(set.id));
      if (set.done) {
        if (!badge) {
          badge = document.createElement("small");
          badge.className = "forge112-set-time";
          main.appendChild(badge);
        }
        const label = timing && timing.durationSeconds ? `Set interval ${formatDurationSeconds(timing.durationSeconds)}${timing.sharedSuperset ? " · shared" : ""}` : "Time saved · short/long gap excluded";
        if (badge.textContent !== label) badge.textContent = label;
      } else if (badge) badge.remove();
    });
    const heading = context.panel.querySelector(".exercise-heading > div");
    let total = heading && heading.querySelector(".forge112-exercise-time");
    if (heading && !total) {
      total = document.createElement("span");
      total.className = "forge112-exercise-time";
      heading.appendChild(total);
    }
    if (total) {
      const label = exerciseTiming && exerciseTiming.seconds ? `Measured exercise time · ${formatDurationSeconds(exerciseTiming.seconds)}` : "Exercise timing begins with valid set intervals";
      if (total.textContent !== label) total.textContent = label;
    }
  }

  function enhanceCopyPrevious() {
    const context = liveWorkoutContext();
    if (!context) return;
    const actions = context.panel.querySelector(".exercise-actions");
    if (!actions) return;
    const addExercise = [...actions.querySelectorAll(":scope > button")].find((button) => button.textContent.trim().includes("Add exercise"));
    if (addExercise) {
      addExercise.hidden = true;
      addExercise.dataset.forgeRedundantAdd = "true";
    }
    if (!actions.querySelector("[data-forge-copy-previous]")) {
      const copy = document.createElement("button");
      copy.className = "quiet-button";
      copy.type = "button";
      copy.dataset.forgeCopyPrevious = "true";
      copy.textContent = previousWorkoutRow(context.exercise.id) ? "Copy previous workout" : "No previous workout";
      actions.appendChild(copy);
    }
  }

  function enhanceTemplateEstimates() {
    const heading = document.querySelector(".top-bar h1");
    if (!state.database || !heading || !["Plan", "Train"].includes(heading.textContent.trim())) return;
    document.querySelectorAll(".template-card").forEach((card) => {
      const name = card.querySelector("h3")?.textContent.trim();
      const template = (state.database.templates || []).find((entry) => entry.name === name && !entry.deletedAt);
      if (!template) return;
      const estimate = Core.estimateTemplateMinutes(state.database, template);
      const topSpans = card.querySelectorAll(":scope > div:first-child > span");
      const time = topSpans[topSpans.length - 1];
      if (time && !time.classList.contains("category-pill") && estimate.coverage > 0) {
        const label = `≈ ${estimate.minutes} min`;
        if (time.textContent !== label) time.textContent = label;
        time.classList.add("forge112-personal-estimate");
        time.title = `Personal estimate from completed exercise times; original cap ${template.timeCap} min.`;
      }
      const start = [...card.querySelectorAll("button")].find((button) => button.textContent.trim().startsWith("Start ·"));
      if (start && estimate.coverage > 0) {
        const label = `Start · ≈ ${estimate.minutes} min`;
        if (start.textContent !== label) start.textContent = label;
        start.title = `History-based estimate; original template cap ${template.timeCap} min.`;
      }
    });
  }

  function enhanceExistingInterface() {
    installLaunchers();
    enhanceLiveTarget();
    enhanceWorkoutTiming();
    enhanceCopyPrevious();
    enhanceSupersetControls();
    enhanceTemplateEstimates();
  }

  document.addEventListener("click", (event) => {
    const copy = event.target.closest("[data-forge-copy-previous]");
    if (copy) {
      event.preventDefault();
      event.stopImmediatePropagation();
      copyPreviousWorkout(copy);
      return;
    }
    const superset = event.target.closest("[data-forge-superset-round]");
    if (superset) {
      event.preventDefault();
      event.stopImmediatePropagation();
      handleSupersetRound(superset);
      return;
    }
    const reopen = event.target.closest("[data-forge-reopen-superset]");
    if (reopen) {
      event.preventDefault();
      event.stopImmediatePropagation();
      reopenSupersetRound(reopen);
      return;
    }
    const complete = event.target.closest(".set-card.forge112-cluster .complete-set");
    if (complete) {
      const card = complete.closest(".set-card");
      const targetDone = !card.classList.contains("is-done");
      const index = Core.number(card.dataset.forgeSetIndex, 0);
      window.setTimeout(() => syncClusterSegments(index, targetDone, 0), 24);
    }
  }, true);

  document.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button && button.textContent.trim() === "Finish workout") captureFinishIntent();
  }, true);

  window.addEventListener("online", () => {
    setSyncState("pending", "Pending upload", "Connection restored. Retrying queued workouts.");
    processQueue(true);
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { refreshDatabase(); processQueue(); } });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && state.open) closeOverlay(); });
  document.addEventListener("DOMContentLoaded", () => {
    document.addEventListener("click", (event) => {
      if (event.target.closest("#forge112-inline-content, #forge112-inline-sync, #forge112-overlay")) handleOverlayClick(event);
    });
    document.addEventListener("change", (event) => {
      if (event.target.closest("#forge112-inline-content, #forge112-inline-sync, #forge112-overlay")) handleOverlayChange(event);
    });
    document.addEventListener("input", (event) => {
      if (event.target.matches('#forge112-inline-content select[data-filter="exercise"], #forge112-overlay select[data-filter="exercise"]')) handleOverlayChange(event);
    });
    document.addEventListener("submit", (event) => {
      if (event.target.closest("#forge112-inline-content, #forge112-overlay")) handleOverlaySubmit(event);
    });
    const observer = new MutationObserver(() => enhanceExistingInterface());
    observer.observe(document.body, { childList: true, subtree: true });
    refreshDatabase();
    state.poll = window.setInterval(refreshDatabase, 1600);
    setTimeout(() => processQueue(), 1200);
    const qaView = new URLSearchParams(window.location.search).get("forge-qa");
    const qaSection = new URLSearchParams(window.location.search).get("forge-section");
    if (["train", "plan", "progression", "more"].includes(qaView)) {
      let attempts = 0;
      const openQaView = () => {
        const label = qaView === "progression" ? "Progression" : qaView[0].toUpperCase() + qaView.slice(1);
        const button = baseNavButtons(label)[0];
        if (!button && attempts++ < 20) {
          window.setTimeout(openQaView, 250);
          return;
        }
        button?.click();
        if (qaView === "progression" && ["overview", "progress", "coach", "planner"].includes(qaSection)) {
          window.setTimeout(() => document.querySelector(`[data-forge-section="${qaSection}"]`)?.click(), 180);
        }
      };
      window.setTimeout(openQaView, 250);
    }
  });
})();
