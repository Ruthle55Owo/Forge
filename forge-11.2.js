(function () {
  "use strict";

  const Core = window.Forge112Core;
  if (!Core) return;

  const EXT_KEY = "forge_athlete_os_extensions_v11_2";
  const FINISH_INTENT_KEY = "forge_athlete_os_finish_intent_v11_2";
  const DB_NAME = "forge-athlete-os";
  const STORE_NAME = "forge-state";
  const DB_KEY = "primary";
  const FALLBACK_DB_KEY = "forge_athlete_os_fallback_v11";
  const MAX_SYNC_HISTORY = 60;
  const POUNDS_PER_KG = 2.2046226218;
  const PLATES = { kg: [25, 20, 15, 10, 5, 2.5, 1.25], lb: [45, 35, 25, 10, 5, 2.5, 1.25] };
  const WEEK_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const state = {
    database: null,
    liveDatabase: null,
    tab: "progress",
    inlineTab: "overview",
    exerciseId: "",
    variation: "all",
    period: "84",
    metric: "e1rm",
    open: false,
    syncing: false,
    supersetUpdating: false,
    renderQueued: false,
    databaseStamp: "",
    poll: null
  };

  function initialExtensionState() {
    return {
      version: Core.VERSION,
      plans: {},
      equipment: {},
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
    const snapshot = {
      version: Core.VERSION,
      plans: saved.plans && typeof saved.plans === "object" ? saved.plans : {},
      equipment: saved.equipment && typeof saved.equipment === "object" ? saved.equipment : {},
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
    let interrupted = false;
    snapshot.sync.queue = snapshot.sync.queue.filter((item) => item && item.status !== "confirmed").map((item) => {
      if (item.status !== "uploading") return item;
      interrupted = true;
      return { ...item, status: "pending", nextRetryAt: 0 };
    });
    if (interrupted) {
      snapshot.sync.lastState = {
        code: "pending", label: "Pending upload",
        detail: "Forge will resume the interrupted upload.", at: new Date().toISOString()
      };
    }
    return snapshot;
  }

  let extension = loadExtensionState();

  function saveExtensionState() {
    extension.version = Core.VERSION;
    return storageSet(EXT_KEY, JSON.stringify(extension));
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
    const fallback = () => safeParse(storageGet(FALLBACK_DB_KEY), null);
    try {
      const database = await openDatabase();
      const primary = await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, "readonly");
        const request = transaction.objectStore(STORE_NAME).get(DB_KEY);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error("Unable to read Forge storage."));
        transaction.oncomplete = transaction.onabort = () => database.close();
      });
      return Core.latestSavedDatabase(primary, fallback());
    } catch (_) {
      return Core.latestSavedDatabase(null, fallback());
    }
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
    const target = separator >= 0 ? variation.slice(separator + 1) : "";
    return target === "unspecified" ? "" : target;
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
      const history = Core.matchingWorkouts(state.database, exercise.id, variation === "default" ? "all" : variation);
      const latest = history[history.length - 1];
      const templateRow = (state.database.templates || []).filter((template) => !template.deletedAt)
        .flatMap((template) => (template.exercises || []).filter((row) => !row.deletedAt && String(row.exerciseId) === String(exercise.id) &&
          (!variation || ["all", "default"].includes(variation) || Core.comparableVariation(Core.sessionVariantKey({ templateId: template.id }, row), variation))))
        .find(Boolean);
      const source = latest && latest.row || templateRow;
      if (source && source.target) target = source.target;
      if (source && Array.isArray(source.sets) && source.sets.length) inferredSets = source.sets.filter(Core.isWorkSlot).length || inferredSets;
      else if (source && Array.isArray(source.setTypes) && source.setTypes.length) inferredSets = source.setTypes.filter((type) => Core.isWorkSlot({ type })).length || inferredSets;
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
    const alternate = !["default", "all", undefined].includes(variation) && Object.keys(extension.plans).find((candidate) =>
      candidate.startsWith(`${exercise.id}::`) && Core.comparableVariation(candidate.slice(String(exercise.id).length + 2), variation));
    const saved = extension.plans[key] || extension.plans[alternate] || {};
    const defaults = Core.planDefaults(exercise, prescription);
    if (!fallback.updatedAt && !saved.updatedAt) {
      defaults.method = Core.recommendMethod(state.database, exercise, variation === "default" ? "all" : variation, prescription).method;
    }
    return { ...defaults, ...fallback, ...saved };
  }

  function progressionForView(exercise, variation, parsed, plan) {
    const last = Core.matchingWorkouts(state.database, exercise.id, variation === "default" ? "all" : variation).at(-1);
    const match = ["all", "default"].includes(variation) ? last?.variantKey : variation;
    return Core.recommendProgression(state.database, exercise, plan, match, parsed);
  }

  function setTargetsMarkup(recommendation, exercise) {
    const unit = state.database.settings.weightUnit || "kg";
    return `<ol class="forge113-targets">${recommendation.setTargets.map((target, index) =>
      `<li><span>Set ${index + 1}</span><b>${target} ${recommendation.durationTarget ? "sec" : "reps"}</b><small>${escapeHtml(Core.displayedLoad(exercise, recommendation.setLoads[index] ?? null, unit))}</small></li>`).join("")}</ol>`;
  }

  function setSyncState(code, label, detail) {
    const current = extension.sync.lastState;
    if (current?.code === code && current.label === label && current.detail === detail) return;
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
    if (!session || !session.id || !session.end) return false;
    const stamp = String(session.updatedAt || session.end);
    const existing = extension.sync.queue.find((item) => item.sessionId === session.id && item.sessionStamp === stamp)
      || extension.sync.history.find((item) => item.sessionId === session.id && item.sessionStamp === stamp && item.status === "confirmed");
    if (existing) return saveExtensionState();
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
    if (!saveExtensionState()) return false;
    setSyncState("pending", "Pending upload", `${item.name} is safe on this device and waiting for cloud confirmation.`);
    processQueue();
    return true;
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
    const stamp = String(session.updatedAt || session.end);
    const retryRequestId = item.sessionStamp === stamp ? item.requestId : "";
    const requestId = retryRequestId || uid("request");
    item.sessionStamp = stamp;
    item.key = `${session.id}@${stamp}`;
    item.requestId = requestId;
    item.status = "uploading";
    item.attempts += 1;
    item.error = "";
    saveExtensionState();
    setSyncState("uploading", "Uploading", `Sending ${item.name}; local data remains available.`);
    let manifest;
    if (retryRequestId) {
      const previous = await jsonp(config.url, { action: "manifest", token: config.token }, 10000);
      if (Core.receiptMatches(requestId, previous)) manifest = previous;
    }
    if (!manifest) {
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
          changes: { sessions: [session] }
        }
      };
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);
      try {
        await fetch(config.url, {
          method: "POST",
          mode: "no-cors",
          cache: "no-store",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          signal: controller.signal,
          body: JSON.stringify(payload)
        });
      } finally {
        clearTimeout(timeout);
      }
      setSyncState("confirming", "Uploading", "Waiting for the backend to confirm this exact workout request.");
      manifest = await confirmReceipt(config.url, config.token, requestId);
    }
    item.status = "confirmed";
    item.confirmedAt = String(manifest.savedAt || new Date().toISOString());
    item.error = "";
    item.nextRetryAt = 0;
    addSyncHistory(item, "confirmed", "Exact request ID confirmed by the Google Sheets backend.");
    setSyncState("confirmed", "Cloud confirmed", `${item.name} was acknowledged by the backend.`);
  }

  async function processQueue(force, itemId) {
    if (state.syncing) return;
    const pending = extension.sync.queue.find((item) => (!itemId || item.id === itemId)
      && ["pending", "failed"].includes(item.status) && (force || !item.nextRetryAt || item.nextRetryAt <= Date.now()));
    if (!pending) return;
    if (!navigator.onLine) {
      setSyncState("pending", "Pending upload", "You are offline. Forge will retry when the connection returns.");
      return;
    }
    state.syncing = true;
    try {
      const database = await readDatabase() || state.database;
      const config = database?.settings?.sheetSync || {};
      if (!config.url || !config.token || (!force && config.autoPush === false)) {
        const detail = !config.url || !config.token
          ? "Add the Google Sheets URL and token in Data & sync, then retry."
          : "Automatic workout uploads are paused in the existing sync settings.";
        setSyncState("pending", "Pending upload", detail);
        return;
      }
      await uploadQueueItem(pending, database);
      extension.sync.queue = extension.sync.queue.filter((item) => item.id !== pending.id);
      saveExtensionState();
      setTimeout(() => processQueue(), 0);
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
    }
  }

  function captureFinishIntent(sessionId) {
    if (!sessionId) return;
    storageSet(FINISH_INTENT_KEY, JSON.stringify({ sessionId, at: new Date().toISOString() }));
    setSyncState("saving", "Saving locally", "Forge is waiting for the completed workout to be safely written on this device.");
    setTimeout(refreshDatabase, 300);
  }

  function resolveFinishIntent(database) {
    const intent = safeParse(storageGet(FINISH_INTENT_KEY), null);
    if (!intent) return;
    const since = new Date(intent.at || 0).getTime() - 300000;
    const sessions = completedSessions(database);
    const session = intent.sessionId
      ? sessions.find((entry) => entry.id === intent.sessionId)
      : sessions.find((entry) => !extension.sync.knownSessions[entry.id] && new Date(entry.end).getTime() >= since);
    if (session) {
      if (queueSession(session)) storageRemove(FINISH_INTENT_KEY);
      return;
    }
    if (Date.now() - new Date(intent.at || 0).getTime() > 15000) {
      storageRemove(FINISH_INTENT_KEY);
      setSyncState("idle", "Cloud sync ready", "Forge could not verify the completed workout in local storage.");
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

  function displayDatabase(database) {
    if (state.database === database) return;
    const stamp = `${database.meta?.updatedAt || ""}|${(database.sessions || []).length}|${database.activeSession?.updatedAt || ""}`;
    const changed = state.liveDatabase === database || stamp !== state.databaseStamp;
    state.databaseStamp = stamp;
    state.database = database;
    ensureExerciseSelection();
    enhanceExistingInterface();
    if (state.open && changed) scheduleRender();
    if (changed && state.inlineTab !== "overview") renderInlineProgression();
    if (changed) renderEmbeddedSync(true);
  }

  async function refreshDatabase() {
    try {
      const database = await readDatabase();
      if (!database) return;
      resolveFinishIntent(database);
      initializeKnownSessions(database);
      displayDatabase(state.liveDatabase || database);
      if (state.liveDatabase) enhanceSupersetControls();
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
    const dots = points.map((point, index) => `<circle cx="${x(index).toFixed(1)}" cy="${y(Number(point[metric])).toFixed(1)}" r="5"><title>${escapeHtml(formatDate(point.session.date))}: ${escapeHtml(formatNumber(metric === "reps" ? point[metric] : Core.displayNumber(point[metric], unit), 1))} ${escapeHtml(metricUnit(metric, unit))}</title></circle>`).join("");
    const dateLabels = points.length > 1 ? `<text x="${padX}" y="252">${escapeHtml(formatDate(points[0].session.date))}</text><text x="${width - padX}" y="252" text-anchor="end">${escapeHtml(formatDate(points[points.length - 1].session.date))}</text>` : `<text x="${width / 2}" y="252" text-anchor="middle">${escapeHtml(formatDate(points[0].session.date))}</text>`;
    return `<div class="forge112-chart" role="img" aria-label="${escapeHtml(metricLabel(metric))} over time">
      <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">
        <line x1="${padX}" y1="${padY}" x2="${padX}" y2="${height - padY}"></line>
        <line x1="${padX}" y1="${height - padY}" x2="${width - padX}" y2="${height - padY}"></line>
        <text x="${padX + 3}" y="${padY - 7}">${escapeHtml(formatNumber(metric === "reps" ? max : Core.displayNumber(max, unit), 1))}</text>
        <text x="${padX + 3}" y="${height - padY - 7}">${escapeHtml(formatNumber(metric === "reps" ? min : Core.displayNumber(min, unit), 1))}</text>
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
        <summary><span><strong>${escapeHtml(formatDate(point.session.date))}</strong><small>${escapeHtml(point.session.name)} · ${escapeHtml(point.row.target || "No saved target")}</small></span><span>${formatNumber(Core.displayNumber(point.volume, unit), 0)} ${escapeHtml(unit)}·reps${exerciseTiming && exerciseTiming.seconds ? ` · ${escapeHtml(formatDurationSeconds(exerciseTiming.seconds))}` : ""}${delta === null ? "" : ` · ${delta >= 0 ? "+" : ""}${delta.toFixed(1)}% e1RM`}</span></summary>
        <div class="forge112-table-wrap"><table><thead><tr><th>Set</th><th>Type</th><th>Load</th><th>Reps</th><th>Time</th><th>Volume</th><th>e1RM</th><th>RIR</th><th>RPE</th></tr></thead><tbody>
          ${point.sets.map((value, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(value.set.type || "working")}</td><td>${formatNumber(Core.displayNumber(value.rawLoad, unit), 1)} ${escapeHtml(unit)}</td><td>${formatNumber(value.reps, 0)}</td><td>${escapeHtml(formatDurationSeconds(timeline.get(String(value.set.id))))}</td><td>${formatNumber(Core.displayNumber(value.volume, unit), 0)}</td><td>${value.e1rm === null ? "—" : formatNumber(Core.displayNumber(value.e1rm, unit), 1)}</td><td>${escapeHtml(value.set.rir === "" ? "—" : value.set.rir)}</td><td>${escapeHtml(value.set.rpe === "" ? "—" : value.set.rpe)}</td></tr>`).join("")}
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
    const recommendation = progressionForView(exercise, state.variation, parsed, plan);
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
      <article><span>Heaviest load</span><strong>${records.load ? `${formatNumber(Core.displayNumber(records.load.rawLoad, unit), 1)} ${escapeHtml(unit)}` : "—"}</strong><small>${records.load ? formatDate(records.load.date) : "No matching set"}</small></article>
      <article><span>Best reps</span><strong>${records.reps ? formatNumber(records.reps.reps, 0) : "—"}</strong><small>${records.reps ? formatDate(records.reps.date) : "No matching set"}</small></article>
      <article><span>Best volume</span><strong>${records.volume ? formatNumber(Core.displayNumber(records.volume.volume, unit), 0) : "—"}</strong><small>${records.volume ? `${formatDate(records.volume.session.date)} · ${unit}·reps` : "No matching workout"}</small></article>
      <article><span>Best e1RM</span><strong>${records.e1rm && records.e1rm.e1rm !== null ? `${formatNumber(Core.displayNumber(records.e1rm.e1rm, unit), 1)} ${escapeHtml(unit)}` : "—"}</strong><small>Only external-load sets of 2–12 reps</small></article>
    </section>
    <section class="forge112-grid-two">
      <article class="forge112-card forge112-trend"><div class="forge112-card-head"><div><p class="eyebrow">${escapeHtml(metricLabel(state.metric))}</p><h3>${escapeHtml(improvement.label)}</h3></div><strong>${improvement.percent === null ? "—" : `${improvement.percent >= 0 ? "+" : ""}${improvement.percent.toFixed(1)}%`}</strong></div>${chartMarkup(series, state.metric, unit)}<p>${escapeHtml(improvement.detail)}</p></article>
      <article class="forge112-card forge112-next"><p class="eyebrow">Next matching workout</p><h3>${escapeHtml(recommendation.action)}</h3>${setTargetsMarkup(recommendation, exercise)}<p>${escapeHtml(recommendation.reason)}</p><div class="forge112-signal ${escapeHtml(plateau.level)}"><b>${escapeHtml(plateau.title)}</b><span>${escapeHtml(plateau.detail)}</span></div><small>Configured: ${escapeHtml(Core.formatPrescription(parsed))} · ${escapeHtml(Core.METHODS[recommendation.method].label)}</small></article>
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
    const recommendation = progressionForView(exercise, plannerVariation, parsed, plan);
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
          <label><span>Load increase (${escapeHtml(state.database.settings.weightUnit || "kg")})</span><input name="increment" inputmode="decimal" type="number" min="0" step="any" value="${Core.displayNumber(plan.increment, loggerUnit())}"></label>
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
        <article class="forge112-card forge112-next"><p class="eyebrow">Recommended next target</p><h3>${escapeHtml(recommendation.action)}</h3>${setTargetsMarkup(recommendation, exercise)}<p>${escapeHtml(recommendation.reason)}</p><small>${escapeHtml(recommendation.caution)}</small></article>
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

  function trainingCalendarMarkup() {
    const days = Core.trainingCalendar(state.database);
    const workouts = days.reduce((total, day) => total + day.workouts, 0);
    const sets = days.reduce((total, day) => total + day.sets, 0);
    const weeks = Array.from({ length: 4 }, (_, index) => {
      const week = days.slice(index * 7, (index + 1) * 7);
      return `<div class="forge113-week"><span>${escapeHtml(formatDate(week[0].date))}</span><ol>
        ${week.map((day) => {
          const label = `${formatDate(day.date)} · ${day.workouts} workouts · ${day.sets} working sets`;
          return `<li data-activity="${day.sets ? Math.min(4, Math.ceil(day.sets / 5)) : 0}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"><span>${Number(day.date.slice(-2))}</span></li>`;
        }).join("")}</ol></div>`;
    }).join("");
    return `<section class="forge112-card forge113-activity">
      <div class="forge112-card-head"><div><p class="eyebrow">Last 28 days</p><h3>Training consistency</h3></div><strong>${workouts} workouts · ${sets} working sets</strong></div>
      <div class="forge113-weeks">${weeks}</div>
    </section>`;
  }

  function renderCoach(exercise) {
    const weekly = Core.weeklyBalance(state.database);
    const series = Core.exerciseSeries(state.database, exercise, state.variation, 84);
    const plateau = Core.detectPlateau(series);
    const recovery = readinessSignals();
    const parsed = parsedFor(exercise, state.variation);
    const recommendation = progressionForView(exercise, state.variation, parsed, planFor(exercise, state.variation, parsed));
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
    ${trainingCalendarMarkup()}
    <section class="forge112-grid-two">
      <article class="forge112-card"><p class="eyebrow">Plateau check · ${escapeHtml(exercise.name)}</p><h3>${escapeHtml(plateau.title)}</h3><p>${escapeHtml(plateau.detail)}</p><div class="forge112-signal ${escapeHtml(plateau.level)}"><b>${escapeHtml(recommendation.action)}</b><span>${escapeHtml(recommendation.reason)}</span></div></article>
      <article class="forge112-card"><p class="eyebrow">Fatigue & recovery</p><h3>${escapeHtml(recovery.title)}</h3><p>${escapeHtml(recovery.detail)}</p><small>No medical diagnosis is inferred from workout or check-in data.</small></article>
    </section>
    <section class="forge112-card"><div class="forge112-card-head"><div><p class="eyebrow">Seven-day muscle totals</p><h3>Direct sets + 0.5 for secondary work</h3></div></div>${muscleRows.length ? `<div class="forge112-muscles">${muscleRows.map(([muscle, sets]) => `<div><span>${escapeHtml(muscle)}</span><i><b style="width:${Math.min(100, sets / Math.max(1, muscleRows[0][1]) * 100)}%"></b></i><strong>${formatNumber(sets, 1)}</strong></div>`).join("")}</div>` : '<div class="forge112-empty"><strong>No completed sets this week</strong><span>Weekly muscle totals appear after a workout is completed.</span></div>'}</section>`;
  }

  function renderSync() {
    const queue = extension.sync.queue;
    const config = state.database?.settings?.sheetSync || {};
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
    const unitFactor = state.database.settings.weightUnit === "lb" ? POUNDS_PER_KG : 1;
    const plan = {
      method: String(data.get("method") || "double"),
      sets: Math.max(1, Math.min(12, Math.round(numeric("sets", 3)))),
      repMin: Math.max(1, Math.round(numeric("repMin", 6))),
      repMax: Math.max(1, Math.round(numeric("repMax", 12))),
      increment: Math.max(0, numeric("increment", (exercise.increment || 0) * unitFactor) / unitFactor),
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
    if (target.dataset.action === "retry-all") retryAllUploads();
    if (target.dataset.action === "retry-one" && target.dataset.id) processQueue(true, target.dataset.id);
  }

  async function retryAllUploads() {
    if (state.syncing) return;
    for (const item of extension.sync.queue.slice()) await processQueue(true, item.id);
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
      const label = `Athlete OS · ${Core.VERSION}`;
      if (node.textContent !== label) node.textContent = label;
    });
    renderTrainingWeek();
    renderSyncStrip();
  }

  function renderSyncStrip() {
    const topButton = document.querySelector(".forge112-sync-button");
    const current = extension.sync.lastState;
    const pending = extension.sync.queue.filter((item) => item.status !== "confirmed").length;
    if (topButton) {
      topButton.className = `forge112-sync-button state-${current.code}`;
      const topMarkup = `<span></span><b>${escapeHtml(current.label)}</b>${pending ? `<em>${pending}</em>` : ""}`;
      if (topButton.dataset.renderSignature !== topMarkup) {
        topButton.innerHTML = topMarkup;
        topButton.dataset.renderSignature = topMarkup;
      }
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
    if (strip.dataset.renderSignature !== stripMarkup) {
      strip.innerHTML = stripMarkup;
      strip.dataset.renderSignature = stripMarkup;
    }
  }

  function loggerUnit() {
    return state.database.settings?.weightUnit === "lb" ? "lb" : "kg";
  }

  function updateTraining(edit) {
    window.dispatchEvent(new CustomEvent("forge:update-training", { detail: edit }));
    window.setTimeout(refreshDatabase, 180);
  }

  function planTemplates() {
    return (state.database?.templates || []).filter((template) => !template.deletedAt);
  }

  function renderTrainingWeek() {
    if (!state.database) return;
    const board = document.querySelector("[data-forge-week-board]");
    const todayRun = document.querySelector("[data-forge-today-run]");
    if (!board && !todayRun) return;
    const settings = state.database.settings;
    const week = Core.trainingWeek(settings.weeklyPlan);
    const today = (new Date().getDay() + 6) % 7;
    if (todayRun) {
      const run = week[today].run;
      const markup = run ? `<div><span class="eyebrow">Scheduled run</span><strong>${Core.RUN_TYPES[run.runType]}</strong></div>
        <button type="button" class="quiet-button" data-forge-open-plan>View week</button>` : "";
      if (todayRun.forgeMarkup !== markup) {
        todayRun.forgeMarkup = markup;
        todayRun.hidden = !run;
        todayRun.innerHTML = markup;
      }
    }
    if (!board) return;
    const templates = planTemplates();
    const names = new Map(templates.map(({ id, name }) => [id, name]));
    const gym = Core.activeGymProfile(settings);
    const lifts = week.filter((day) => names.has(day.template?.templateId)).length;
    const runs = week.filter((day) => day.run).length;
    const move = (day, slot, name) => `<select aria-label="Move ${name} from ${WEEK_DAYS[day]}" data-forge-week-move="${slot}" data-day="${day}">
      <option value="">Move ${name.toLowerCase()}</option>
      ${WEEK_DAYS.map((label, i) => i === day ? "" : `<option value="${i}">${label}${week[i][slot] ? " (swap)" : ""}</option>`).join("")}</select>`;
    const markup = `<div class="forge115-week-top">
      <div><h2>Weekly training</h2><p>${lifts} ${lifts === 1 ? "lift" : "lifts"} · ${runs} ${runs === 1 ? "run" : "runs"}</p></div>
      <div><button type="button" class="quiet-button" data-forge-hybrid ${templates.length ? "" : "disabled"}>3 lifts + 3 runs</button>
        <button type="button" class="quiet-button" data-forge-equipment>${escapeHtml(gym?.name || "Gym equipment")}</button></div>
      </div><div class="forge115-week-grid">${week.map(({ day, template, run }) => {
      const id = template?.templateId || "";
      const label = WEEK_DAYS[day];
      return `<article class="${day === today ? "is-today" : ""}" ${day === today ? 'aria-current="date"' : ""}>
        <h3>${label}</h3>
        <label>Lift<select data-forge-week-slot="template" data-day="${day}" aria-label="${label} lift">
          <option value="">None</option>${id && !names.has(id) ? '<option value="" selected disabled>Template unavailable</option>' : ""}
          ${templates.map((item) => `<option value="${escapeHtml(item.id)}" ${id === item.id ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}
        </select></label>
        <label>Run<select data-forge-week-slot="run" data-day="${day}" aria-label="${label} run"><option value="">None</option>
          ${Object.entries(Core.RUN_TYPES).map(([key, name]) => `<option value="${key}" ${run?.runType === key ? "selected" : ""}>${name}</option>`).join("")}
        </select></label>
        ${names.has(id) ? move(day, "template", "Lift") : ""}${run ? move(day, "run", "Run") : ""}
        ${names.has(id) ? `<button type="button" class="primary-button" data-forge-start-lift="${escapeHtml(id)}">Start lift</button>` : ""}
      </article>`;
    }).join("")}</div>`;
    if (board.forgeMarkup !== markup) {
      const focus = document.activeElement;
      const focusKey = board.contains(focus) ? focus.getAttribute("aria-label") : "";
      board.forgeMarkup = markup;
      board.innerHTML = markup;
      if (focusKey) [...board.querySelectorAll("select")].find((select) => select.getAttribute("aria-label") === focusKey)?.focus({ preventScroll: true });
    }
  }

  function createTrainingDialog(opener, id, title, html) {
    const dialog = document.createElement("dialog");
    dialog.className = "forge113-tools forge115-dialog";
    dialog.setAttribute("aria-labelledby", id);
    dialog.innerHTML = `<form method="dialog" class="forge113-tools-heading"><h2 id="${id}">${title}</h2>
      <button type="submit" class="quiet-button">Close</button></form>${html}`;
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    }, { once: true });
    document.body.append(dialog);
    return dialog;
  }

  function confirmTrainingWrite(dialog, match, success, failed) {
    const deadline = Date.now() + 7000;
    async function check() {
      if (!dialog.open) return;
      const saved = await readDatabase().catch(() => null);
      if (!dialog.open) return;
      if (saved && match(saved)) {
        refreshDatabase();
        success(saved);
      } else if (Date.now() < deadline) {
        window.setTimeout(check, 250);
      } else {
        failed();
      }
    }
    window.setTimeout(check, 200);
  }

  function showHybridWeek(opener) {
    const templates = planTemplates();
    if (!templates.length) return;
    const week = Core.trainingWeek(state.database.settings.weeklyPlan);
    const existing = week.flatMap((day) => day.template ? [day.template.templateId] : []);
    const dialog = createTrainingDialog(opener, "forge115-hybrid-title", "3 lifts + 3 runs", `
      <p>Apply a new weekly layout. This replaces your current scheduled lifts and runs.</p>
      <form class="forge115-form" data-forge-hybrid-form>
        ${["Monday lift", "Wednesday lift", "Friday lift"].map((label, index) => {
          const candidate = existing[index] || templates[Math.min(index, templates.length - 1)].id;
          return `<label>${label}<select name="lift" required>${templates.map((item) =>
            `<option value="${escapeHtml(item.id)}" ${item.id === candidate ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}</select></label>`;
        }).join("")}
        <p>Tue easy run · Thu intervals · Sat long run · Sun open</p>
        <p role="status"></p><button type="submit" class="primary-button">Apply weekly layout</button>
      </form>`);
    const form = dialog.querySelector("[data-forge-hybrid-form]");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const templates = new FormData(form).getAll("lift");
      const button = form.querySelector("button");
      const status = form.querySelector("[role=status]");
      button.disabled = true;
      status.textContent = "Saving weekly layout…";
      updateTraining({ area: "week", kind: "hybrid", templates });
      confirmTrainingWrite(dialog, (database) => {
        const schedule = Core.trainingWeek(database.settings.weeklyPlan);
        return templates.every((id, i) => schedule[i * 2].template?.templateId === id && schedule[i * 2 + 1].run?.runType === Object.keys(Core.RUN_TYPES)[i]);
      }, () => dialog.close(), () => { button.disabled = false; status.textContent = "The layout could not be confirmed. Try again."; });
    });
    dialog.showModal();
  }

  function liveRecommendation(context) {
    const { session, row, exercise } = context;
    const workingCount = row.sets.filter(Core.isWorkSlot).length || 1;
    const variation = Core.sessionVariantKey(session, row);
    const parsed = Core.parsePrescription(row.target, { sets: workingCount, min: exercise.repMin, max: exercise.repMax });
    const plan = planFor(exercise, variation, parsed);
    if (!extension.plans[planKey(exercise.id, variation)]?.updatedAt && plan.method !== "manual") {
      Object.assign(plan, { usePrescription: true, sets: Math.max(workingCount, parsed.minSets), requiredSets: parsed.minSets,
        totalGoal: parsed.ranges.slice(0, parsed.minSets).reduce((total, range) => total + range.max, 0) });
    }
    if (!plan.updatedAt) plan.targetRir = Core.number(row.targetRir, plan.targetRir);
    return { plan, recommendation: Core.recommendProgression(state.database, exercise, plan, variation, parsed,
      { allowAlternate: !!row.swapFromExerciseId }) };
  }

  function targetEvidenceMarkup(recommendation, exercise) {
    const { evidence, gate, gymName, durationTarget } = recommendation;
    const measure = durationTarget ? "sec" : "reps";
    const rule = gate.increments
      ? `<p><strong>To progress load</strong> · ${gate.required} working ${gate.required === 1 ? "set" : "sets"} at ${gate.perSet.join(" / ")} ${measure}${gate.total === null ? "" : ` and ${gate.total} total reps`}. Log ${gate.effortMode === "rpe" ? `RPE ≤ ${gate.effort}` : `RIR ≥ ${gate.effort}`} on each set.</p>`
      : "";
    const sets = evidence?.sets || [];
    return `<details class="forge115-evidence"><summary>Why this target?</summary>
      ${sets.length ? `<p><strong>${evidence.alternate ? "Reference workout" : "Last matching workout"}</strong> · ${escapeHtml(evidence.workout || "Workout")} · ${escapeHtml(formatDate(evidence.date))}</p>
      <ol>${sets.map(({ number, reps, load, effort }) => `<li><span>Set ${number}</span>
        <b>${reps} ${measure}${load === null || durationTarget || exercise.loadMode === "reps" ? "" : ` · ${escapeHtml(Core.displayedLoad(exercise, load, loggerUnit()))}`}</b>
        <small>${effort.rir !== null ? `${effort.rir} RIR` : effort.rpe !== null ? `${effort.rpe} RPE` : "Effort unlogged"}</small></li>`).join("")}</ol>`
      : "<p>Log a working set to establish a history-based target.</p>"}
      ${rule}${gymName ? `<p>Equipment · ${escapeHtml(gymName)}</p>` : ""}
      </details>`;
  }

  function enhanceLiveTarget() {
    const context = liveWorkoutContext();
    if (!context) return;
    const { session, panel, exercise, row } = context;
    const slot = panel.querySelector("[data-forge-coach]");
    if (!slot) return;
    const { plan, recommendation } = liveRecommendation(context);
    const target = Core.liveSetTarget(row, recommendation, plan);
    const setCount = row.sets.filter(Core.isWorkSlot).length;
    const doneCount = row.sets.filter(Core.isWorkingSet).length;
    const load = target ? Core.displayedLoad(exercise, target.load, loggerUnit()) : "";
    const headline = !target ? `${doneCount} of ${setCount} logged` : target.target === null ? "Enter hold time" :
      `${target.target} ${target.field === "duration" ? "sec" : "reps"} <span>·</span> ${escapeHtml(load)}`;
    const overlap = Core.overlappingSets(state.database, session, row, exercise);
    const overlapText = overlap >= 3
      ? `<span class="forge113-overlap">${overlap} overlapping sets already logged</span>` : "";
    const markup = `<div class="forge113-coach-top">
      <div><p class="eyebrow">${target ? `Next working set · ${target.number}` : "Working sets"}</p>
      <strong>${headline}</strong></div>
      ${target?.canApply ? '<button type="button" data-forge-apply>Fill target</button>' : ""}
    </div>
    ${target ? `<p>${escapeHtml(target.reason)}</p>${target.target === null ? "" : targetEvidenceMarkup(recommendation, exercise)}` : ""}
    <div class="forge113-coach-end"><span>${doneCount}/${setCount} working sets</span>${overlapText}
      <button type="button" data-forge-training-tools>Warm-up &amp; plates</button>
    </div>`;
    if (slot.forgeMarkup !== markup) {
      const wasOpen = slot.dataset.exerciseId === String(exercise.id) && slot.querySelector(".forge115-evidence")?.open;
      slot.dataset.exerciseId = String(exercise.id);
      slot.forgeMarkup = markup;
      slot.innerHTML = markup;
      if (wasOpen) {
        const details = slot.querySelector(".forge115-evidence");
        if (details) details.open = true;
      }
    }
  }

  function liveWorkoutContext() {
    const session = state.database?.activeSession;
    const panel = document.querySelector(".exercise-panel[data-forge-row]");
    if (!session || !panel || panel.dataset.forgeSession !== String(session.id)) return null;
    const row = session.exercises.find((item) => String(item.id) === panel.dataset.forgeRow && !item.deletedAt);
    const exercise = row && state.database.exercises.find((entry) => !entry.deletedAt && String(entry.id) === String(row.exerciseId));
    return exercise ? { session, panel, exercise, row } : null;
  }

  function editLiveWorkout(context, edit) {
    const detail = { ...edit, sessionId: context.session.id, rowId: context.row.id };
    window.dispatchEvent(new CustomEvent("forge:edit-workout", {
      detail
    }));
    return detail.accepted === true;
  }

  function showExerciseSwap(opener) {
    const context = liveWorkoutContext();
    if (!context) return;
    const { row, exercise, session } = context;
    const openCount = row.sets.filter((set) => Core.isWorkSlot(set) && !Core.hasLoggedWork(set)).length;
    if (!openCount) return;
    const dialog = createTrainingDialog(opener, "forge115-swap-title", "Swap exercise", `
      <p>${escapeHtml(exercise.name)} · ${openCount} remaining ${openCount === 1 ? "set" : "sets"}</p>
      <p>Logged sets stay with the original exercise. Unlogged entries start fresh for the replacement.</p>
      <form class="forge115-form" data-forge-swap-form>
        <label>Find a replacement<input type="search" name="query" placeholder="Exercise, muscle or equipment" autocomplete="off" autofocus></label>
        <div class="forge115-swap-results" data-results></div>
        <p role="status"></p>
        <button class="primary-button" type="submit" disabled>Swap remaining sets</button>
      </form>`);
    const form = dialog.querySelector("[data-forge-swap-form]");
    const result = form.querySelector("[data-results]");
    const status = form.querySelector("[role=status]");
    const button = form.querySelector("button");
    const search = form.elements.namedItem("query");
    const newRowId = uid("session-exercise");
    const logged = new Set(completedSessions(state.database).flatMap((entry) =>
      (entry.exercises || []).filter((item) => !item.deletedAt && (item.sets || []).some(Core.isWorkingSet))
        .map((item) => String(item.exerciseId))));
    function renderResults() {
      const results = Core.swapOptions(state.database, exercise, search.value);
      result.innerHTML = results.length ? results.slice(0, 24).map((item) => {
        return `<label><input type="radio" name="replacement" value="${escapeHtml(item.id)}">
          <span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.equipment || "Equipment unspecified")}${logged.has(String(item.id)) ? " · logged before" : ""}</small></span></label>`;
      }).join("") : "<p>No exercises found.</p>";
      button.disabled = true;
    }
    search.addEventListener("input", renderResults);
    result.addEventListener("change", () => { button.disabled = !form.elements.namedItem("replacement")?.value; });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (button.disabled) return;
      const exerciseId = new FormData(form).get("replacement");
      if (!exerciseId) return;
      button.disabled = true;
      search.disabled = true;
      result.querySelectorAll("input").forEach((input) => { input.disabled = true; });
      status.textContent = "Saving replacement…";
      editLiveWorkout(context, { kind: "swap", newRowId, sourceExerciseId: exercise.id, exerciseId });
      confirmTrainingWrite(dialog, (database) => database.activeSession?.id === session.id &&
        database.activeSession.exercises.some((entry) => entry.id === newRowId && entry.exerciseId === exerciseId), () => {
        dialog.close();
        const queue = [...document.querySelectorAll("[data-forge-queue-row]")].find((node) => node.dataset.forgeQueueRow === newRowId);
        queue?.click();
        window.requestAnimationFrame(() => {
          const heading = document.querySelector(".exercise-heading h2");
          heading?.focus({ preventScroll: true });
          heading?.scrollIntoView({ block: "start" });
        });
      }, () => {
        search.disabled = false;
        result.querySelectorAll("input").forEach((input) => { input.disabled = false; });
        button.disabled = false;
        status.textContent = "The swap could not be confirmed. Make sure the original exercise still has unfinished sets.";
      });
    });
    renderResults();
    dialog.showModal();
  }

  function showGymEquipment(opener) {
    if (!state.database) return;
    const settings = state.database.settings;
    const profiles = Core.gymProfiles(settings);
    const active = Core.activeGymProfile(settings);
    const dialog = createTrainingDialog(opener, "forge115-gym-title", "Gym equipment", `
      <p>Recommendations use the available loads in your active profile.</p>
      <form class="forge115-form" data-forge-gym-form>
        <label>Saved profile<select name="profile"><option value="">New profile</option>${profiles.map(({ id, name }) =>
          `<option value="${escapeHtml(id)}" ${active?.id === id ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}</select></label>
        <div class="forge115-gym-fields">
          <label>Gym name<input name="name" required maxlength="64" placeholder="Home gym"></label>
          <label>Equipment unit<select name="unit"><option value="kg">kg</option><option value="lb">lb</option></select></label>
          <label class="forge115-wide">Dumbbell weights per hand<input name="dumbbells" placeholder="5, 7.5, 10, 12.5"></label>
          <label>Empty bar weight<input name="bar" type="number" min="0" max="1000" step="any"></label>
          <label>Plates per side<input name="plates" placeholder="1.25, 2.5, 5, 10, 20"></label>
          <label>First cable weight<input name="cableStart" type="number" min="0" max="1000" step="any"></label>
          <label>Cable increment<input name="cableStep" type="number" min="0.01" max="1000" step="any"></label>
          <label>Cable maximum (optional)<input name="cableMax" type="number" min="0" max="2000" step="any"></label>
        </div>
        <p role="status"></p>
        <div class="forge115-actions"><button type="submit" class="primary-button">Save &amp; use</button>
          ${active ? '<button type="button" class="quiet-button" data-default-equipment>Use defaults</button>' : ""}</div>
      </form>`);
    const form = dialog.querySelector("[data-forge-gym-form]");
    const profile = form.elements.namedItem("profile");
    const status = form.querySelector("[role=status]");
    const save = form.querySelector("[type=submit]");
    const defaults = form.querySelector("[data-default-equipment]");
    const fields = ["name", "unit", "dumbbells", "bar", "plates", "cableStart", "cableStep", "cableMax"];
    function fill() {
      const selected = profiles.find((item) => item.id === profile.value);
      for (const field of fields) {
        const value = selected?.[field] ?? (field === "unit" ? loggerUnit() : "");
        form.elements.namedItem(field).value = Array.isArray(value) ? value.join(", ") : value;
      }
      status.textContent = selected?.id === active?.id && selected ? "Active profile" : "";
    }
    profile.addEventListener("change", fill);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (save.disabled) return;
      const data = Object.fromEntries(new FormData(form));
      const next = Core.normalizeGymProfile({ ...data, id: profile.value || uid("gym") });
      if (!next || (!next.dumbbells.length && next.bar === null && next.cableStep === null) ||
        (next.plates.length && next.bar === null)) {
        status.textContent = "Enter valid equipment loads and include an empty bar weight if you list plates.";
        return;
      }
      save.disabled = true;
      if (defaults) defaults.disabled = true;
      status.textContent = "Saving profile…";
      updateTraining({ area: "gym", kind: "save", profile: next });
      confirmTrainingWrite(dialog, (database) => JSON.stringify(Core.activeGymProfile(database.settings)) === JSON.stringify(next),
        () => dialog.close(), () => {
          save.disabled = false;
          if (defaults) defaults.disabled = false;
          status.textContent = "The profile could not be confirmed. Try again.";
        });
    });
    defaults?.addEventListener("click", () => {
      save.disabled = true;
      defaults.disabled = true;
      updateTraining({ area: "gym", kind: "activate", id: "" });
      confirmTrainingWrite(dialog, (database) => !database.settings.forgeActiveGymId, () => dialog.close(), () => {
        defaults.disabled = false;
        save.disabled = false;
        status.textContent = "The active profile could not be changed. Try again.";
      });
    });
    fill();
    dialog.showModal();
  }

  function showWorkoutQueue(opener) {
    const context = liveWorkoutContext();
    if (!context) return;
    const { session, row } = context;
    const activeRows = session.exercises.filter((item) => !item.deletedAt);
    const groups = [...new Set(activeRows.map((item) => item.groupId).filter(Boolean))];
    const dialog = document.createElement("dialog");
    dialog.className = "forge113-tools forge114-queue-dialog";
    dialog.setAttribute("aria-labelledby", "forge114-queue-title");
    dialog.innerHTML = `<form method="dialog" class="forge113-tools-heading">
        <h2 id="forge114-queue-title">Workout queue</h2>
        <button type="submit" class="quiet-button">Close</button>
      </form>
      <ol>${activeRows.map((item, index) => {
        const working = item.sets.filter(Core.isWorkSlot);
        const done = working.filter(Core.isWorkingSet).length;
        const isActive = item.id === row.id;
        const group = groups.indexOf(item.groupId);
        const tag = group >= 0 ? ` · Superset ${group + 1}` : "";
        return `<li><button type="button" data-forge-jump="${escapeHtml(item.id)}" ${isActive ? 'aria-current="step" autofocus' : ""}>
          <span>${index + 1}</span><strong>${escapeHtml(item.name || "Exercise")}</strong><small>${done}/${working.length} sets${tag}</small>
        </button></li>`;
      }).join("")}</ol>`;
    let chosen = false;
    dialog.addEventListener("click", (event) => {
      const item = event.target.closest("[data-forge-jump]");
      if (!item) return;
      const button = [...document.querySelectorAll("[data-forge-queue-row]")].find((entry) =>
        entry.dataset.forgeQueueRow === item.dataset.forgeJump);
      if (!button) return;
      chosen = true;
      dialog.close();
      button.click();
      window.requestAnimationFrame(() => {
        const heading = document.querySelector(".exercise-heading h2");
        heading?.focus({ preventScroll: true });
        heading?.scrollIntoView({ block: "start" });
      });
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (!chosen && opener.isConnected) opener.focus();
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  }

  function showSaveTemplate(opener) {
    const context = liveWorkoutContext();
    if (!context) return;
    const { session } = context;
    const dialog = document.createElement("dialog");
    dialog.className = "forge113-tools forge114-template-dialog";
    dialog.setAttribute("aria-labelledby", "forge114-template-title");
    dialog.innerHTML = `<form>
      <div class="forge113-tools-heading">
        <h2 id="forge114-template-title">Save workout as a template</h2>
        <button type="button" class="quiet-button" data-close-template>Close</button>
      </div>
      <p>Keep the exercise order, set types, targets and supersets for your next workout.</p>
      <label>Template name<input name="name" required maxlength="80" value="${escapeHtml(session.name || "Workout")}" autofocus></label>
      <p class="forge114-template-status" role="status"></p>
      <button type="submit" class="primary-button">Save to Plan</button>
    </form>`;
    document.body.append(dialog);
    const form = dialog.querySelector("form");
    const status = form.querySelector("[role=status]");
    const submit = form.querySelector("[type=submit]");
    const templateId = uid("template");
    let checking = 0;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const name = form.elements.namedItem("name").value.trim();
      if (!name) {
        status.textContent = "Enter a name for your template.";
        return;
      }
      submit.disabled = true;
      status.textContent = "Saving template…";
      editLiveWorkout(context, { kind: "template", templateId, name });
      const timeLimit = Date.now() + 6000;
      async function confirmSaved() {
        const database = await readDatabase().catch(() => null);
        if (!dialog.open) return;
        if (database?.templates?.some((entry) => entry.id === templateId)) {
          status.textContent = "Saved to Plan.";
          submit.textContent = "Saved";
          form.elements.namedItem("name").readOnly = true;
        } else if (Date.now() >= timeLimit) {
          status.textContent = "Save could not be confirmed. Try again.";
          submit.disabled = false;
        } else {
          checking = window.setTimeout(confirmSaved, 500);
        }
      }
      checking = window.setTimeout(confirmSaved, 500);
    });
    dialog.querySelector("[data-close-template]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      window.clearTimeout(checking);
      dialog.remove();
      if (opener.isConnected) opener.focus();
    }, { once: true });
    dialog.showModal();
  }

  function showTrainingTools(opener) {
    const context = liveWorkoutContext();
    if (!context) return;
    const { row, exercise } = context;
    const profile = Core.activeGymProfile(state.database.settings);
    const unit = profile?.unit || loggerUnit();
    const factor = unit === "lb" ? POUNDS_PER_KG : 1;
    const saved = profile && profile.bar !== null ? { bar: profile.bar, plates: profile.plates.join(", ") } : extension.equipment[unit] || {};
    const equipment = exercise.equipment || "";
    const isBarbell = /^barbell/i.test(equipment) && !exercise.loadPerSide;
    const supportsWarmups = exercise.loadMode === "external" && /barbell|dumbbell|machine|cable|kettlebell/i.test(equipment);
    const weights = !isBarbell ? Core.loadOptions(exercise, profile)?.map((weight) => weight * factor) : null;
    const { plan, recommendation } = liveRecommendation(context);
    const next = Core.liveSetTarget(row, recommendation, plan);
    const hasWarmup = row.sets.some((set) => !set.deletedAt && !Core.isWorkSlot(set));
    const canAdd = supportsWarmups && !hasWarmup && !row.sets.some(Core.isWorkingSet);
    const dialog = document.createElement("dialog");
    dialog.className = "forge113-tools";
    dialog.forgeOpener = opener;
    dialog.setAttribute("aria-labelledby", "forge113-tools-title");
    dialog.innerHTML = `<form method="dialog" class="forge113-tools-heading">
      <div><p class="eyebrow">${escapeHtml(exercise.name)}</p><h2 id="forge113-tools-title">Warm-up &amp; plates</h2></div>
      <button type="submit" class="quiet-button">Close</button>
    </form>
    <button type="button" class="quiet-button forge115-equipment-entry" data-forge-equipment>${escapeHtml(profile?.name || "Gym equipment")}</button>
    <div class="forge113-tools-fields">
      <label>Target weight (${unit}${exercise.loadPerSide ? " each" : ""})
        <input data-tool="target" type="number" inputmode="decimal" min="0" max="2000" step="any" value="${next?.load == null ? "" : Core.displayNumber(next.load, unit)}"></label>
      <label>Empty bar (${unit})<input data-tool="bar" type="number" inputmode="decimal" min="0" max="2000" step="any" value="${escapeHtml(saved.bar ?? (unit === "lb" ? 45 : 20))}"></label>
      <label class="forge113-wide">Available plate sizes (${unit})<input data-tool="plates" value="${escapeHtml(saved.plates ?? PLATES[unit].join(", "))}"></label>
    </div>
    <section class="forge113-tool-result"><h3>Barbell plates per side</h3><p data-tool="plate-result" aria-live="polite"></p></section>
    ${supportsWarmups ? `<section class="forge113-tool-result"><h3>Warm-up sets</h3><ol class="forge113-targets" data-tool="warmup-result"></ol>
      <p data-tool="warmup-message">${!canAdd ? hasWarmup ? "Warm-up sets are already in this exercise." : "Warm-up sets can be inserted before logging work." : ""}</p>
      <button class="primary-button" type="button" data-tool="add-warmups">Add warm-up sets</button></section>` : ""}`;
    document.body.append(dialog);
    const field = (name) => dialog.querySelector(`[data-tool="${name}"]`);
    let warmups = [];
    function calculate() {
      const target = field("target").valueAsNumber;
      const bar = field("bar").valueAsNumber;
      const plateInput = field("plates").value.trim();
      const plates = plateInput ? plateInput.split(",").map((item) => Number(item.trim())) : [];
      const valid = plates.length <= 15 && plates.every((value) => Number.isFinite(value) && value > 0 && value <= 200);
      const usableBar = field("bar").validity.valid && Number.isFinite(bar);
      const layout = valid && usableBar ? Core.plateLayout(target, bar, plates) : null;
      const perSide = layout?.plates.map(([size, count]) => `${count} × ${size} ${unit}`).join(" + ") || "Empty bar";
      field("plate-result").textContent = !valid ? "Enter up to 15 positive plate sizes separated by commas." :
        !layout ? "Enter a target at or above the empty bar." :
          `${perSide} · ${layout.exact ? "" : "closest below target: "}${layout.total} ${unit}`;
      if (!profile && valid && usableBar) extension.equipment[unit] = { bar, plates: plateInput };
      if (!supportsWarmups) return;
      warmups = !field("target").validity.valid || (isBarbell && (!valid || !usableBar)) ? [] :
        Core.warmupTargets(target, { bar: isBarbell ? bar : null, plates,
          step: (Core.number(plan.increment, 0) || 2.5) * factor, available: weights });
      field("warmup-result").innerHTML = warmups.map((set) => `<li><b>${set.reps} reps</b><small>${set.load} ${unit}${exercise.loadPerSide ? " each" : ""}</small></li>`).join("");
      if (canAdd) field("warmup-message").textContent = warmups.length ? "" : "Enter a working weight with room for lighter warm-up sets.";
      field("add-warmups").disabled = !canAdd || !warmups.length;
    }
    dialog.addEventListener("input", calculate);
    dialog.addEventListener("close", () => {
      saveExtensionState();
      dialog.remove();
      if (opener.isConnected) opener.focus();
    }, { once: true });
    field("add-warmups")?.addEventListener("click", () => {
      editLiveWorkout(context, { kind: "warmup", sets: warmups.map((set) => ({ ...set, load: set.load / factor })) });
      dialog.close();
    });
    calculate();
    dialog.showModal();
  }

  function previousWorkoutRow(context) {
    const variation = Core.sessionVariantKey(context.session, context.row);
    return Core.referenceWorkouts(state.database, context.exercise.id, variation, !!context.row.swapFromExerciseId).history.at(-1)?.row;
  }

  function copyPreviousWorkout(button) {
    if (button.disabled) return;
    const context = liveWorkoutContext();
    const previous = context && previousWorkoutRow(context);
    if (!previous || !Core.repeatableSetEntries(context.row, previous.sets, context.exercise).length) return;
    editLiveWorkout(context, { kind: "repeat", previous: previous.sets });
  }

  function supersetKey(sessionId, groupId) {
    return `${sessionId}::${groupId}`;
  }

  async function waitForRound(sessionId, entries, done) {
    const until = Date.now() + 2500;
    while (Date.now() < until) {
      const session = state.database?.activeSession;
      if (session?.id !== sessionId) return null;
      if (entries.every(({ rowId, setId }) =>
        session.exercises.find((row) => row.id === rowId)?.sets.find((set) => set.id === setId)?.done === done)) return session;
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }
    return null;
  }

  function supersetRows(context) {
    return (context.session.exercises || [])
      .filter((row) => row.groupId === context.row.groupId && !row.deletedAt)
      .sort((a, b) => Core.number(a.order, 0) - Core.number(b.order, 0));
  }

  async function handleSupersetRound(button, targetDone) {
    const context = liveWorkoutContext();
    if (!context || !context.row.groupId || state.supersetUpdating) return;
    const rounds = Core.supersetRoundsFor(supersetRows(context));
    const round = Core.number(button.dataset.round, 0);
    const entries = rounds[round - 1];
    if (!entries) return;
    const key = supersetKey(context.session.id, context.row.groupId);
    const started = extension.timing.supersetStarts[key];
    if (targetDone && started?.round !== round) {
      extension.timing.supersetStarts[key] = { round, at: new Date().toISOString() };
      saveExtensionState();
      enhanceSupersetControls();
      return;
    }
    const pressedAt = new Date().toISOString();
    const members = entries.map(({ row, set }) => ({ rowId: row.id, setId: set.id }));
    state.supersetUpdating = true;
    try {
      const accepted = editLiveWorkout(context, { kind: "round", groupId: context.row.groupId, round,
        entries: members, done: targetDone, at: pressedAt });
      if (!accepted) return;
      const session = await waitForRound(context.session.id, members, targetDone);
      if (!session) return;
      extension.timing.supersetRounds = extension.timing.supersetRounds.filter((entry) => !(entry.sessionId === context.session.id && entry.groupId === context.row.groupId && entry.round === round));
      if (targetDone) {
        const seconds = Math.round((Date.parse(pressedAt) - Date.parse(started.at)) / 1000);
        extension.timing.supersetRounds.push({
          sessionId: context.session.id, groupId: context.row.groupId, round,
          exerciseIds: entries.map(({ row }) => row.exerciseId), startedAt: started.at, completedAt: pressedAt,
          durationSeconds: Core.plausibleSetInterval(seconds) ? seconds : null
        });
      }
      extension.timing.supersetRounds = extension.timing.supersetRounds.slice(-300);
      const updated = Core.supersetRoundsFor(session.exercises.filter((row) => !row.deletedAt && row.groupId === context.row.groupId));
      const next = updated.findIndex((members) => members.some(({ set }) => !set.done)) + 1;
      if (next) extension.timing.supersetStarts[key] = { round: next, at: pressedAt };
      else delete extension.timing.supersetStarts[key];
      saveExtensionState();
    } finally {
      state.supersetUpdating = false;
      enhanceSupersetControls();
    }
  }

  function enhanceSupersetControls() {
    const context = liveWorkoutContext();
    const existing = document.querySelector(".forge112-superset-control");
    if (!context || !context.row.groupId) {
      if (existing) existing.remove();
      return;
    }
    const rows = supersetRows(context);
    const rounds = Core.supersetRoundsFor(rows);
    if (!rounds.length) {
      existing?.remove();
      return;
    }
    const completed = rounds.map((entries) => entries.every(({ set }) => set.done));
    const completeRounds = completed.filter(Boolean).length;
    const maxRounds = rounds.length;
    const nextRound = completed.indexOf(false) + 1;
    const reopenRound = completed.lastIndexOf(true) + 1;
    const key = supersetKey(context.session.id, context.row.groupId);
    const started = extension.timing.supersetStarts[key];
    const running = !!nextRound && started?.round === nextRound;
    const elapsed = running ? Math.max(0, Math.round((Date.now() - Date.parse(started.at)) / 1000)) : 0;
    const control = existing || document.createElement("div");
    control.className = "forge112-superset-control";
    const groupIds = [...new Set((context.session.exercises || []).map((row) => row.groupId).filter(Boolean))];
    const groupIndex = Math.max(0, groupIds.indexOf(context.row.groupId));
    const groupLabel = String.fromCharCode(65 + groupIndex);
    const roundButton = running ? `Complete round ${nextRound}${elapsed ? ` · ${formatDurationSeconds(elapsed)}` : ""}` : `Start round ${nextRound}`;
    const markup = `<div><p class="eyebrow">Superset ${groupLabel} · ${rows.length} exercises</p><strong>${escapeHtml(rows.map((row) => row.name || "Exercise").join(" + "))}</strong><small>${completeRounds}/${maxRounds} rounds complete · this group has its own clock</small></div><div class="forge112-superset-actions">${nextRound ? `<button type="button" class="primary-button" data-forge-superset-round data-round="${nextRound}">${roundButton}</button>` : '<span class="forge112-round-complete">All rounds complete</span>'}${reopenRound ? `<button type="button" class="quiet-button" data-forge-reopen-superset data-round="${reopenRound}">Reopen round ${reopenRound}</button>` : ""}</div>`;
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
      const set = (context.row.sets || [])[index];
      card.classList.toggle("forge112-cluster", set?.type === "cluster" && !!set.segments?.length);
      const main = card.querySelector(".set-card-main");
      if (!set || !main) return;
      if (set.type === "cluster" && set.segments?.length) {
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
    let copy = actions.querySelector("[data-forge-copy-previous]");
    if (!copy) {
      copy = document.createElement("button");
      copy.className = "quiet-button";
      copy.type = "button";
      copy.dataset.forgeCopyPrevious = "true";
      copy.textContent = "Repeat last sets";
      actions.appendChild(copy);
    }
    const previous = previousWorkoutRow(context);
    copy.disabled = !previous || !Core.repeatableSetEntries(context.row, previous.sets, context.exercise).length;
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
    const swap = event.target.closest("[data-forge-swap]");
    if (swap) { showExerciseSwap(swap); return; }
    const equipment = event.target.closest("[data-forge-equipment]");
    if (equipment) {
      const parent = equipment.closest("dialog");
      if (parent) parent.close();
      showGymEquipment(parent?.forgeOpener || equipment);
      return;
    }
    const hybrid = event.target.closest("[data-forge-hybrid]");
    if (hybrid) { showHybridWeek(hybrid); return; }
    const start = event.target.closest("[data-forge-start-lift]");
    if (start) { updateTraining({ area: "view", kind: "start", id: start.dataset.forgeStartLift }); return; }
    if (event.target.closest("[data-forge-open-plan]")) { updateTraining({ area: "view", kind: "plan" }); return; }
    const queue = event.target.closest("[data-forge-open-queue]");
    if (queue) {
      showWorkoutQueue(queue);
      return;
    }
    const saveTemplate = event.target.closest("[data-forge-save-template]");
    if (saveTemplate) {
      showSaveTemplate(saveTemplate);
      return;
    }
    const fill = event.target.closest("[data-forge-apply]");
    if (fill) {
      const context = liveWorkoutContext();
      if (!context) return;
      const { plan, recommendation } = liveRecommendation(context);
      const target = Core.liveSetTarget(context.row, recommendation, plan);
      if (target?.canApply) editLiveWorkout(context, { ...target, kind: "apply", setId: target.id });
      return;
    }
    const tools = event.target.closest("[data-forge-training-tools]");
    if (tools) {
      showTrainingTools(tools);
      return;
    }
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
      handleSupersetRound(superset, true);
      return;
    }
    const reopen = event.target.closest("[data-forge-reopen-superset]");
    if (reopen) {
      event.preventDefault();
      event.stopImmediatePropagation();
      handleSupersetRound(reopen, false);
      return;
    }
  }, true);

  window.addEventListener("forge:database-rendered", (event) => {
    if (!event.detail?.settings) return;
    state.liveDatabase = event.detail;
    displayDatabase(event.detail);
  });
  window.addEventListener("forge:workout-finishing", (event) => captureFinishIntent(event.detail?.sessionId));
  window.addEventListener("online", () => processQueue());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { refreshDatabase(); processQueue(); } });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && state.open) closeOverlay(); });
  document.addEventListener("DOMContentLoaded", () => {
    document.addEventListener("click", (event) => {
      if (event.target.closest("#forge112-inline-content, #forge112-inline-sync, #forge112-overlay")) handleOverlayClick(event);
    });
    document.addEventListener("change", (event) => {
      const move = event.target.closest("[data-forge-week-move]");
      const slot = event.target.closest("[data-forge-week-slot]");
      if (move && move.value !== "") {
        updateTraining({ area: "week", kind: "move", day: Number(move.dataset.day), slot: move.dataset.forgeWeekMove, to: Number(move.value) });
        move.value = "";
      }
      if (slot) updateTraining({ area: "week", kind: "schedule", day: Number(slot.dataset.day), slot: slot.dataset.forgeWeekSlot, value: slot.value });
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
    window.setInterval(() => processQueue(), 15000);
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
