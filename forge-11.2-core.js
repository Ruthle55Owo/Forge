(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.Forge112Core = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = "11.5.2";
  const RUN_TYPES = { easy: "Easy run", intervals: "Intervals", long: "Long run" };
  const LOAD_TOLERANCE = 0.051;
  const METHODS = {
    double: {
      label: "Double progression",
      summary: "Add reps inside the range, then add load only after every planned set reaches the top with acceptable recorded effort."
    },
    rep: {
      label: "Rep progression",
      summary: "Keep load steady and add a rep to one or more sets while technique and the configured effort target hold."
    },
    load: {
      label: "Load progression",
      summary: "Keep reps fixed and add the configured load increment only after every planned set is completed with acceptable recorded effort."
    },
    total: {
      label: "Total-rep progression",
      summary: "Build total reps across the planned sets; add load only after the total goal and minimum per-set reps are both achieved."
    },
    topback: {
      label: "Top set + back-off sets",
      summary: "Progress the priority top set and the higher-rep back-off work separately, requiring both targets and effort evidence before adding load."
    },
    manual: {
      label: "Manual targets",
      summary: "Use the exact set targets you enter. Forge reports recent performance but never changes the load for you."
    }
  };

  function number(value, fallback) {
    const parsed = numericEntry(value);
    return parsed ?? (fallback === undefined ? 0 : fallback);
  }

  function numericEntry(value) {
    if ((typeof value !== "number" && typeof value !== "string") || String(value).trim() === "") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function cleanTarget(value) {
    return String(value || "")
      .replace(/[×✕✖*]/g, "x")
      .replace(/[‐‑‒–—−]/g, "-")
      .replace(/\s+/g, " ")
      .trim();
  }

  function rangeFromText(value) {
    const text = cleanTarget(value);
    const match = text.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) return null;
    const first = Math.max(1, number(match[1], 1));
    const second = Math.max(1, number(match[2], first));
    return { min: Math.min(first, second), max: Math.max(first, second) };
  }

  function parseRepList(value) {
    const text = cleanTarget(value);
    if (!/[\/,;]/.test(text)) return null;
    const parts = text.split(/[\/,;]/).map((part) => rangeFromText(part.trim()));
    if (!parts.length || parts.some((part) => !part)) return null;
    return parts;
  }

  function repeatRange(range, count) {
    return Array.from({ length: Math.max(1, count) }, () => ({ min: range.min, max: range.max }));
  }

  function parsePrescription(value, fallback) {
    const defaults = {
      sets: Math.max(1, number(fallback && fallback.sets, 3)),
      min: Math.max(1, number(fallback && fallback.min, 6)),
      max: Math.max(1, number(fallback && fallback.max, 12))
    };
    if (defaults.max < defaults.min) defaults.max = defaults.min;
    const text = cleanTarget(value);
    const invalid = !text || /^(?:1\s+){2,}1$/.test(text);
    if (invalid) {
      return {
        raw: text,
        valid: false,
        minSets: defaults.sets,
        maxSets: defaults.sets,
        ranges: repeatRange({ min: defaults.min, max: defaults.max }, defaults.sets),
        kind: "fallback"
      };
    }

    const combinedParts = text.split(/\s*\+\s*/).filter(Boolean);
    if (combinedParts.length > 1) {
      const ranges = [];
      let valid = true;
      combinedParts.forEach((part) => {
        const parsed = parsePrescription(part, defaults);
        if (!parsed.valid) valid = false;
        ranges.push(...parsed.ranges.slice(0, parsed.minSets));
      });
      if (valid && ranges.length) {
        return { raw: text, valid: true, minSets: ranges.length, maxSets: ranges.length, ranges, kind: "combined" };
      }
    }

    const times = text.match(/^(\d+)(?:\s*-\s*(\d+))?\s*(?:x|×)\s*(.+)$/i);
    if (times) {
      const setA = Math.max(1, number(times[1], defaults.sets));
      const setB = Math.max(1, number(times[2], setA));
      const minSets = Math.min(setA, setB);
      const maxSets = Math.max(setA, setB);
      const listed = parseRepList(times[3]);
      if (listed) {
        const count = Math.max(minSets, listed.length);
        return {
          raw: text,
          valid: true,
          minSets: count,
          maxSets: Math.max(maxSets, count),
          ranges: Array.from({ length: count }, (_, index) => listed[Math.min(index, listed.length - 1)]),
          kind: "per-set"
        };
      }
      const reps = rangeFromText(times[3]);
      if (reps) {
        return { raw: text, valid: true, minSets, maxSets, ranges: repeatRange(reps, minSets), kind: "sets-reps" };
      }
    }

    const listed = parseRepList(text);
    if (listed) {
      return { raw: text, valid: true, minSets: listed.length, maxSets: listed.length, ranges: listed, kind: "per-set" };
    }
    const reps = rangeFromText(text);
    if (reps) {
      return {
        raw: text,
        valid: true,
        minSets: defaults.sets,
        maxSets: defaults.sets,
        ranges: repeatRange(reps, defaults.sets),
        kind: "reps"
      };
    }
    return {
      raw: text,
      valid: false,
      minSets: defaults.sets,
      maxSets: defaults.sets,
      ranges: repeatRange({ min: defaults.min, max: defaults.max }, defaults.sets),
      kind: "fallback"
    };
  }

  function formatRange(range) {
    return range.min === range.max ? String(range.min) : `${range.min}–${range.max}`;
  }

  function formatPrescription(parsed) {
    const setLabel = parsed.minSets === parsed.maxSets ? String(parsed.minSets) : `${parsed.minSets}–${parsed.maxSets}`;
    const same = parsed.ranges.every((range) => range.min === parsed.ranges[0].min && range.max === parsed.ranges[0].max);
    return same ? `${setLabel} × ${formatRange(parsed.ranges[0])}` : parsed.ranges.map(formatRange).join(" / ");
  }

  function effectiveLoad(exercise, set, bodyweight) {
    const entered = number(set && (set.load !== undefined ? set.load : set.weight), 0);
    const mode = exercise && exercise.loadMode || "external";
    if (mode === "bodyweight-full") return Math.max(0, number(bodyweight, 0) + entered);
    if (mode === "bodyweight-partial") return Math.max(0, number(bodyweight, 0) * number(exercise.bodyweightFactor, 0.66) + entered);
    if (mode === "assisted") return Math.max(0, number(bodyweight, 0) - entered);
    if (mode === "reps" || mode === "timed") return entered;
    return entered * (exercise && exercise.loadPerSide ? 2 : 1);
  }

  function isWorkingSet(set) {
    return isWorkSlot(set) && !!set.done;
  }

  function isWorkSlot(set) {
    return !!set && !set.deletedAt && !["warmup", "warm-up", "warm up"].includes(String(set.type || "").toLowerCase());
  }

  function setMetric(exercise, set) {
    return exercise?.loadMode === "timed" || set?.type === "isometric" ? "duration" : "reps";
  }

  function savedTime(record) {
    const time = Date.parse(record?.updatedAt || record?.createdAt || "");
    return Number.isFinite(time) ? time : -Infinity;
  }

  function latestSavedDatabase(primary, fallback) {
    const valid = (value) => value && typeof value === "object" && !Array.isArray(value) &&
      (Array.isArray(value.sessions) || (value.settings && typeof value.settings === "object" && !Array.isArray(value.settings)));
    if (!valid(primary)) return valid(fallback) ? fallback : null;
    return valid(fallback) && savedTime(fallback.meta) > savedTime(primary.meta) ? fallback : primary;
  }

  function canRecoverDraft(database, draft) {
    if (!draft?.id || draft.end || draft.deletedAt || !Array.isArray(draft.exercises)) return false;
    if ((database.sessions || []).some((session) => String(session.id) === String(draft.id) && (session.end || session.deletedAt))) return false;
    const current = database.activeSession;
    const threshold = current?.id === draft.id ? savedTime(current) : Math.max(savedTime(database.meta), savedTime(current));
    return savedTime(draft) > threshold;
  }

  function workoutCompletionPlan(database, edit) {
    const session = database?.activeSession;
    const stale = { error: "The workout changed. Try again from the current exercise." };
    if (!session || session.id !== edit.sessionId || typeof edit.done !== "boolean") return stale;
    const rows = (session.exercises || []).filter((row) => !row.deletedAt);
    const row = rows.find((item) => item.id === edit.rowId);
    if (!row) return stale;
    let entries;
    if (edit.kind === "round") {
      if (!row.groupId || row.groupId !== edit.groupId) return stale;
      const group = rows.filter((item) => item.groupId === edit.groupId)
        .sort((a, b) => number(a.order, 0) - number(b.order, 0));
      entries = supersetRoundsFor(group)[edit.round - 1];
      if (!entries || !Array.isArray(edit.entries) || entries.length !== edit.entries.length ||
        entries.some((item, index) => item.row.id !== edit.entries[index].rowId || item.set.id !== edit.entries[index].setId)) return stale;
    } else if (edit.kind === "set") {
      const set = (row.sets || []).find((item) => item.id === edit.setId && !item.deletedAt);
      if (!set) return stale;
      entries = [{ row, set }];
    } else return stale;

    const changes = entries.filter(({ set }) => !!set.done !== edit.done);
    if (edit.done) {
      const exercises = new Map((database.exercises || []).map((item) => [item.id, item]));
      for (const { row, set } of changes) {
        const metric = setMetric(exercises.get(row.exerciseId), set);
        const label = metric === "duration" ? "seconds" : "reps";
        const name = row.name || exercises.get(row.exerciseId)?.name || "this exercise";
        if (set.type === "cluster" && set.segments?.length) {
          if (!set.segments.every((segment) => number(segment[metric], 0) > 0)) {
            return { error: `Enter ${label} for each mini-set of ${name}.` };
          }
        } else if (!(number(set[metric], 0) > 0) &&
          !set.segments?.some((segment) => segment.done && number(segment[metric], 0) > 0)) {
          return { error: `Enter ${label} for ${name} before completing the set.` };
        }
      }
    }
    return { session, changes };
  }

  function applyWorkoutCompletion(database, edit, stamp) {
    const plan = workoutCompletionPlan(database, edit);
    if (plan.error || !plan.changes.length) return false;
    const completedAt = edit.done ? edit.at || new Date().toISOString() : "";
    for (const { row, set } of plan.changes) {
      set.done = edit.done;
      set.completedAt = completedAt;
      if (set.type === "cluster") (set.segments || []).forEach((segment) => { segment.done = edit.done; });
      stamp(set);
      stamp(row);
    }
    stamp(plan.session);
    return true;
  }

  function nextWorkingSetTarget(sets, targets) {
    const working = (sets || []).filter(isWorkSlot);
    const index = working.findIndex((set) => !set.done);
    return index >= 0 && index < targets.length ? { number: index + 1, reps: targets[index] } : null;
  }

  function supersetRoundsFor(rows) {
    const rounds = [];
    rows.forEach((row) => {
      workingSlots(row).forEach(({ set, index, round }) => {
        (rounds[round] ||= []).push({ row, set, index });
      });
    });
    return rounds.filter((entries) => entries.length >= 2);
  }

  function workingSlots(row) {
    let position = 0;
    return (row.sets || []).flatMap((set, index) => {
      if (!isWorkSlot(set)) return [];
      const round = row.groupId && Number.isInteger(set.supersetSlot) && set.supersetSlot >= 0 && set.supersetSlot < 120
        ? set.supersetSlot : position;
      position = Math.max(position, round + 1);
      return [{ set, index, round }];
    });
  }

  function effortEvidence(set) {
    if (!set) return { known: false, rir: null, rpe: null };
    const rir = numericEntry(set.rir);
    const rpe = numericEntry(set.rpe);
    const hasRir = rir !== null && rir >= 0 && rir <= 10;
    const hasRpe = rpe !== null && rpe >= 1 && rpe <= 10;
    return {
      known: hasRir || hasRpe,
      rir: hasRir ? Number(set.rir) : null,
      rpe: hasRpe ? Number(set.rpe) : null
    };
  }

  function effortAcceptable(set, plan) {
    const evidence = effortEvidence(set);
    if (!evidence.known) return false;
    const mode = plan.effortMode === "rpe" ? "rpe" : "rir";
    if (mode === "rpe") {
      const target = number(plan.targetRpe, 8);
      return evidence.rpe !== null ? evidence.rpe <= target : evidence.rir >= Math.max(0, 10 - target);
    }
    const target = number(plan.targetRir, 2);
    return evidence.rir !== null ? evidence.rir >= target : evidence.rpe <= Math.min(10, 10 - target);
  }

  function sessionVariantKey(session, row) {
    const target = (cleanTarget(row && row.target).toLowerCase() || "unspecified")
      .replace(/\s*(?:x|×)\s*/g, " × ")
      .replace(/\s+/g, " ")
      .trim();
    return `${session && session.templateId || "adhoc"}|${target}`;
  }

  function comparableVariation(left, right) {
    if (left === right) return true;
    if (!left || !right) return false;
    const leftSplit = left.indexOf("|");
    const rightSplit = right.indexOf("|");
    if (leftSplit < 0 || rightSplit < 0 || left.slice(0, leftSplit) !== right.slice(0, rightSplit)) return false;
    const a = parsePrescription(left.slice(leftSplit + 1));
    const b = parsePrescription(right.slice(rightSplit + 1));
    return a.valid && b.valid && (a.kind === "reps") === (b.kind === "reps") &&
      a.minSets === b.minSets && a.maxSets === b.maxSets && a.ranges.every((range, index) =>
        range.min === b.ranges[index]?.min && range.max === b.ranges[index]?.max);
  }

  function collectExerciseSessions(database, exerciseId, variation) {
    const sessions = Array.isArray(database && database.sessions) ? database.sessions : [];
    return sessions
      .filter((session) => session && session.end && !session.deletedAt)
      .flatMap((session) => (session.exercises || [])
        .filter((row) => row && String(row.exerciseId) === String(exerciseId) && !row.deletedAt)
        .filter((row) => !variation || variation === "all" || comparableVariation(sessionVariantKey(session, row), variation))
        .map((row) => ({ session, row, variantKey: sessionVariantKey(session, row) })))
      .sort((a, b) => String(a.session.end || a.session.date).localeCompare(String(b.session.end || b.session.date)));
  }

  function planDefaults(exercise, prescription) {
    const parsed = prescription || parsePrescription("", {
      sets: 3,
      min: number(exercise && exercise.repMin, 6),
      max: number(exercise && exercise.repMax, 12)
    });
    return {
      method: "double",
      sets: parsed.minSets,
      repMin: parsed.ranges[0].min,
      repMax: parsed.ranges[0].max,
      increment: number(exercise && exercise.increment, 2.5),
      effortMode: "rir",
      targetRir: 2,
      targetRpe: 8,
      totalGoal: parsed.minSets * parsed.ranges[0].max,
      backoffMin: Math.max(6, parsed.ranges[0].min),
      backoffMax: Math.max(10, parsed.ranges[0].max),
      backoffPercent: 10,
      manualTargets: parsed.ranges.map(formatRange).join(" / ")
    };
  }

  function recommendMethod(database, exercise, variation, prescription) {
    const parsed = prescription || parsePrescription("", {
      sets: 3,
      min: number(exercise && exercise.repMin, 6),
      max: number(exercise && exercise.repMax, 12)
    });
    const rangeMin = Math.max(1, number(parsed.ranges[0] && parsed.ranges[0].min, 6));
    const rangeMax = Math.max(rangeMin, number(parsed.ranges[0] && parsed.ranges[0].max, 12));
    const plannedSets = Math.max(1, number(parsed.minSets, 3));
    const loadMode = String(exercise && exercise.loadMode || "external");
    const history = collectExerciseSessions(database, exercise && exercise.id, variation);
    const series = exerciseSeries(database, exercise, variation, null);
    const recent = series.slice(-4);
    const latest = recent[recent.length - 1];
    const first = recent[0];
    const latestSets = latest ? latest.sets : [];
    const firstSets = first ? first.sets : [];
    const latestLoad = latestSets.length ? Math.max(...latestSets.map((item) => number(item.rawLoad, 0))) : 0;
    const firstLoad = firstSets.length ? Math.max(...firstSets.map((item) => number(item.rawLoad, 0))) : 0;
    const latestReps = latestSets.reduce((sum, item) => sum + number(item.reps, 0), 0);
    const firstReps = firstSets.reduce((sum, item) => sum + number(item.reps, 0), 0);
    const increment = Math.max(0, number(exercise && exercise.increment, 0));
    const coarseStep = latestLoad > 0 && increment / latestLoad >= 0.075;
    const plateau = detectPlateau(series);
    let method = "double";
    let reason = "A moderate rep range fits double progression: build repetitions first, then change load after the whole range is earned.";

    if (loadMode === "reps" || loadMode === "timed") {
      method = plannedSets >= 3 ? "total" : "rep";
      reason = loadMode === "timed"
        ? "This is time-based, so progressing total work is more meaningful than inventing an external-load increase."
        : "This movement is tracked mainly by repetitions, so rep-based progression fits the data that can actually be measured.";
    } else if (rangeMax <= 6 && rangeMin === rangeMax) {
      method = "load";
      reason = "The prescription uses fixed low reps. Earn the fixed target at your chosen effort before moving the weight.";
    } else if (rangeMin >= 12) {
      method = plannedSets >= 3 ? "total" : "rep";
      reason = method === "total"
        ? "This is higher-rep work across several sets, so total reps avoid forcing a large load jump because one set briefly peaks."
        : "This is higher-rep work with few sets, so steady-load rep progression is simple and measurable.";
    }

    if (recent.length >= 3) {
      const loadMoved = latestLoad > firstLoad + 0.001;
      const repsMoved = latestReps > firstReps;
      if (plateau.level !== "good" && plateau.level !== "none" && rangeMax > rangeMin) {
        if (plannedSets >= 3 && rangeMax > rangeMin) {
          method = "total";
          reason = "Recent comparable performance is flat. A total-rep goal gives several small ways to progress without forcing a premature load increase.";
        } else {
          method = "rep";
          reason = "Recent comparable performance is flat and the exercise has few sets. Hold load and make the smallest measurable change: one additional rep.";
        }
      } else if (loadMoved && !repsMoved && rangeMax <= 8 && rangeMax === rangeMin) {
        method = "load";
        reason = "Your recent data already shows load rising while repetitions remain stable in a lower rep range, so load progression matches how this movement is advancing.";
      } else if (!loadMoved && repsMoved) {
        method = rangeMin >= 12 || coarseStep ? "rep" : "double";
        reason = method === "rep"
          ? "Your recent data shows progress through repetitions while load stays stable; keep using that measurable route instead of forcing a coarse load jump."
          : "Your recent data shows repetitions improving at a stable load, which is the first phase of double progression.";
      }
    }

    if (loadMode !== "reps" && loadMode !== "timed" && parsed.kind === "combined" && parsed.ranges.length > 1) {
      method = "topback";
      reason = "The prescription has separate blocks. Preserve the reps and logged load of each set when progressing.";
    }

    return {
      method,
      confidence: history.length >= 4 ? "high" : history.length >= 2 ? "medium" : "starting",
      sessions: history.length,
      reason,
      evidence: "Research supports both repetition and load progression; Forge chooses between them using rep-range specificity, exercise structure, increment size and your recent comparable sessions."
    };
  }

  function recoveryConcern(database) {
    const latest = [...(database && database.body || [])]
      .filter((entry) => entry && !entry.deletedAt)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    if (!latest) return null;
    const ageDays = (Date.now() - new Date(`${latest.date}T00:00:00`).getTime()) / 86400000;
    if (!Number.isFinite(ageDays) || ageDays < -1 || ageDays > 2) return null;
    if (latest.pain) return "Pain was reported in the latest check-in.";
    if (latest.illness) return "Illness was reported in the latest check-in.";
    if (number(latest.sleep, 8) < 5.5) return "The latest check-in records under 5.5 hours of sleep.";
    if (number(latest.soreness, 1) >= 5) return "The latest check-in records severe soreness.";
    if (number(latest.energy, 4) <= 1) return "The latest check-in records very low energy.";
    return null;
  }

  function setLoad(set) {
    const value = numericEntry(set && (set.load ?? set.weight));
    return value !== null && value >= 0 ? value : null;
  }

  function matchingWorkouts(database, exerciseId, variation) {
    return collectExerciseSessions(database, exerciseId, variation).filter(({ row }) =>
      (row.sets || []).some((set) => isWorkingSet(set) &&
        Math.max(number(set.reps, 0), number(set.duration, 0)) > 0));
  }

  function referenceWorkouts(database, exerciseId, variation, allowAlternate) {
    const exact = matchingWorkouts(database, exerciseId, variation);
    if (exact.length || !allowAlternate) return { history: exact, alternate: false };
    const all = matchingWorkouts(database, exerciseId, "all");
    const reps = (key) => "reference" + String(key).slice(String(key).indexOf("|"));
    const sameTarget = all.filter((entry) => comparableVariation(reps(entry.variantKey), reps(variation)));
    return { history: (sameTarget.length ? sameTarget : all).slice(-1), alternate: all.length > 0 };
  }

  function hasLoggedWork(set) {
    return !!set && !set.deletedAt && (set.done || set.segments?.some((segment) => segment.done));
  }

  function removeWorkoutSet(database, { sessionId, rowId, setId, allowLogged }, stamp) {
    const session = database.activeSession;
    if (!session || session.id !== sessionId) return false;
    const row = session.exercises.find((item) => item.id === rowId && !item.deletedAt);
    const sets = (row?.sets || []).filter((set) => !set.deletedAt);
    const set = sets.find((item) => item.id === setId);
    if (!set || sets.length < 2 || (!allowLogged && hasLoggedWork(set))) return false;
    row.sets = row.sets.filter((item) => item.id !== setId);
    stamp(row);
    stamp(session);
    return true;
  }

  function swapOptions(database, exercise, query = "") {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const muscle = new Set((exercise.primaryMuscles || []).map((name) => name.toLowerCase()));
    const movement = String(exercise.movement || "").toLowerCase();
    return (database.exercises || [])
      .filter((item) => item && !item.deletedAt && !item.archived && String(item.id) !== String(exercise.id))
      .map((item) => {
        const haystack = [item.name, item.equipment, item.movement, ...(item.aliases || []), ...(item.primaryMuscles || [])].join(" ").toLowerCase();
        const matches = (item.primaryMuscles || []).filter((name) => muscle.has(name.toLowerCase())).length;
        const samePattern = !!movement && String(item.movement || "").toLowerCase() === movement;
        return { item, haystack, score: matches * 4 + (samePattern ? 5 : 0) + (item.loadMode === exercise.loadMode ? 1 : 0) };
      })
      .filter(({ haystack }) => tokens.every((token) => haystack.includes(token)))
      .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
      .map(({ item }) => item);
  }

  function swapWorkoutExercise(database, edit, makeSet, stamp, makeRow) {
    const session = database.activeSession;
    if (!session || session.id !== edit.sessionId || !edit.newRowId || session.exercises.some((item) => item.id === edit.newRowId)) return false;
    const index = session.exercises.findIndex((item) => item.id === edit.rowId && !item.deletedAt && item.exerciseId === edit.sourceExerciseId);
    const row = session.exercises[index];
    const exercise = (database.exercises || []).find((item) => item.id === edit.exerciseId && !item.deletedAt && !item.archived);
    if (!row || !exercise || row.exerciseId === exercise.id) return false;
    const slots = workingSlots(row);
    const remaining = slots.filter(({ set }) => !hasLoggedWork(set));
    if (!remaining.length) return false;
    const original = database.exercises.find((item) => item.id === row.exerciseId);
    const compatible = (original?.loadMode === "timed") === (exercise.loadMode === "timed");
    const parsed = parsePrescription(row.target, { sets: slots.length, min: exercise.repMin, max: exercise.repMax });
    const range = { min: Math.max(1, number(exercise.repMin, 6)), max: Math.max(1, number(exercise.repMax, 12)) };
    range.max = Math.max(range.min, range.max);
    const targets = remaining.map((slot) => formatRange(compatible && parsed.valid
      ? parsed.ranges[Math.min(slots.indexOf(slot), parsed.ranges.length - 1)] : range));
    const target = targets.every((value) => value === targets[0]) ? `${targets.length} x ${targets[0]}` : targets.join(" / ");
    const replacement = {
      ...makeRow(edit.newRowId), exerciseId: exercise.id, name: exercise.name, target,
      groupId: row.groupId || "", swapFromExerciseId: row.exerciseId, targetRir: row.targetRir ?? "2",
      restSeconds: Math.max(1, number(row.restSeconds, number(exercise.restSeconds, 120))), notes: "", painNote: "",
      sets: remaining.map(({ round }) => makeSet("working", row.groupId ? { supersetSlot: round } : {}))
    };
    const logged = row.sets.filter(hasLoggedWork);
    if (logged.length) {
      if (row.groupId) slots.forEach(({ set, round }) => { if (hasLoggedWork(set)) set.supersetSlot = round; });
      row.sets = logged;
      stamp(row);
      session.exercises.splice(index + 1, 0, replacement);
    } else {
      session.exercises[index] = replacement;
    }
    session.exercises.forEach((item, order) => { item.order = order; });
    stamp(session);
    return true;
  }

  function weekKind(entry) {
    if (entry?.templateId && (!entry.type || entry.type === "template")) return "template";
    if (entry?.type === "run" && Object.hasOwn(RUN_TYPES, entry.runType)) return "run";
    return null;
  }

  function trainingWeek(plan) {
    const days = Array.from({ length: 7 }, (_, day) => ({ day, template: null, run: null }));
    (Array.isArray(plan) ? plan : []).forEach((entry) => {
      const kind = weekKind(entry);
      if (kind && Number.isInteger(entry.day) && days[entry.day] && !days[entry.day][kind]) days[entry.day][kind] = entry;
    });
    return days;
  }

  function updateTrainingWeek(database, edit) {
    const settings = database.settings;
    const plan = Array.isArray(settings.weeklyPlan) ? settings.weeklyPlan : [];
    const week = trainingWeek(plan);
    const validTemplate = (id) => (database.templates || []).some((item) => item.id === id && !item.deletedAt);
    if (edit.kind === "hybrid") {
      if (!Array.isArray(edit.templates) || edit.templates.length !== 3 || !edit.templates.every(validTemplate)) return false;
      settings.weeklyPlan = [
        ...plan.filter((entry) => !weekKind(entry)),
        ...edit.templates.map((templateId, index) => ({ day: index * 2, type: "template", templateId })),
        ...["easy", "intervals", "long"].map((runType, index) => ({ day: index * 2 + 1, type: "run", runType }))
      ];
      return true;
    }
    const { day, slot } = edit;
    if (!Number.isInteger(day) || !week[day] || !["template", "run"].includes(slot)) return false;
    if (edit.kind === "move") {
      const to = edit.to;
      if (!Number.isInteger(to) || !week[to] || !week[day][slot] || day === to) return false;
      settings.weeklyPlan = plan.map((entry) => weekKind(entry) !== slot ? entry :
        entry.day === day ? { ...entry, day: to } : entry.day === to ? { ...entry, day } : entry);
      return true;
    }
    if (edit.kind !== "schedule") return false;
    const value = edit.value;
    if (value && !(slot === "template" ? validTemplate(value) : Object.hasOwn(RUN_TYPES, value))) return false;
    settings.weeklyPlan = plan.filter((entry) => entry?.day !== day || weekKind(entry) !== slot);
    if (value) settings.weeklyPlan.push(slot === "template"
      ? { day, type: slot, templateId: value } : { day, type: slot, runType: value });
    return true;
  }

  function previousSetFor(activeRow, previousRow, set) {
    if (!isWorkSlot(set)) return null;
    const index = activeRow.sets.filter(isWorkSlot).findIndex((item) => item.id === set.id);
    const previous = previousRow?.sets.filter(isWorkSlot)[index];
    return isWorkingSet(previous) && (previous.type || "working") === (set.type || "working") ? previous : null;
  }

  function equipmentList(value) {
    const values = Array.isArray(value) ? value : String(value || "").split(/[\s,;]+/).filter(Boolean);
    if (values.length > 60 || values.some((item) => !(numericEntry(item) > 0) || Number(item) > 1000)) return null;
    return [...new Set(values.map(Number))].sort((a, b) => a - b);
  }

  function normalizeGymProfile(value) {
    const id = typeof value?.id === "string" ? value.id.trim() : "";
    const name = typeof value?.name === "string" ? value.name.trim().slice(0, 64) : "";
    if (!id || !name) return null;
    const dumbbells = equipmentList(value.dumbbells);
    const plates = equipmentList(value.plates);
    const bar = numericEntry(value.bar);
    const cableStep = numericEntry(value.cableStep);
    const cableStart = numericEntry(value.cableStart) ?? 0;
    const cableMax = numericEntry(value.cableMax);
    if (!dumbbells || !plates || plates.length > 15 || (bar !== null && (bar < 0 || bar > 1000)) ||
      (cableStep !== null && (cableStep <= 0 || cableStep > 1000)) || cableStart < 0 || cableStart > 1000 ||
      (cableMax !== null && (cableMax < cableStart || cableMax > 2000))) return null;
    return { id, name, unit: value.unit === "lb" ? "lb" : "kg", dumbbells, bar, plates, cableStep, cableStart, cableMax };
  }

  function gymProfiles(settings) {
    return (Array.isArray(settings?.forgeGymProfiles) ? settings.forgeGymProfiles : []).map(normalizeGymProfile).filter(Boolean);
  }

  function activeGymProfile(settings) {
    return gymProfiles(settings).find((profile) => profile.id === settings?.forgeActiveGymId) || null;
  }

  function updateGymProfiles(settings, edit) {
    const profiles = gymProfiles(settings);
    if (edit.kind === "activate") {
      if (edit.id && !profiles.some((profile) => profile.id === edit.id)) return false;
      settings.forgeActiveGymId = edit.id || "";
      return true;
    }
    if (edit.kind !== "save") return false;
    const profile = normalizeGymProfile(edit.profile);
    if (!profile || (!profile.dumbbells.length && profile.bar === null && profile.cableStep === null)) return false;
    settings.forgeGymProfiles = [...profiles.filter((item) => item.id !== profile.id), profile];
    settings.forgeActiveGymId = profile.id;
    return true;
  }

  const availableBars = new Map();
  function barbellWeights(profile) {
    const key = JSON.stringify([profile.bar, profile.plates]);
    if (availableBars.has(key)) return availableBars.get(key);
    const weights = profile.plates.map((plate) => Math.round(plate * 200)).filter((value) => value > 0);
    const cap = Math.max(0, Math.round((1000 - profile.bar) * 100));
    const reachable = new Uint8Array(cap + 1);
    reachable[0] = 1;
    const loads = [];
    for (let i = 0; i <= cap; i++) {
      if (!reachable[i]) continue;
      loads.push(profile.bar + i / 100);
      for (const weight of weights) {
        if (i + weight <= cap) reachable[i + weight] = 1;
      }
    }
    if (availableBars.size >= 8) availableBars.delete(availableBars.keys().next().value);
    availableBars.set(key, loads);
    return loads;
  }

  function loadOptions(exercise, profile) {
    if (!profile || exercise.loadMode !== "external") return null;
    const equipment = String(exercise.equipment || "").toLowerCase();
    const factor = profile.unit === "lb" ? 2.2046226218 : 1;
    if (/dumbbell/.test(equipment) && profile.dumbbells.length) return profile.dumbbells.map((load) => load / factor);
    if (/^barbell\b/.test(equipment) && profile.bar !== null) return barbellWeights(profile).map((load) => load / factor);
    if (/cable/.test(equipment) && profile.cableStep) {
      const available = Math.max(0, Math.floor(((profile.cableMax ?? 1000) - profile.cableStart) / profile.cableStep));
      return Array.from({ length: Math.min(2000, available) + 1 }, (_, index) =>
        (profile.cableStart + index * profile.cableStep) / factor);
    }
    return null;
  }

  function floorEquipmentLoad(options, load) {
    if (!options || load === null) return load;
    return options.findLast((value) => value <= load + LOAD_TOLERANCE) ?? null;
  }

  function displayNumber(value, unit) {
    return Math.round(value * (unit === "lb" ? 2.2046226218 : 1) * 100) / 100;
  }

  function displayedLoad(exercise, rawLoad, unit) {
    if (exercise.loadMode === "reps" || exercise.loadMode === "timed") return "No added load";
    if (rawLoad === null) return "Choose load";
    const value = displayNumber(rawLoad, unit);
    if (exercise.loadMode === "assisted") return value > 0 ? `${value} ${unit} assistance` : "Unassisted";
    if (/^bodyweight-/.test(exercise.loadMode)) return value > 0 ? `+${value} ${unit}` : "Bodyweight";
    return `${value} ${unit}${exercise.loadPerSide ? " each" : ""}`;
  }

  function recommendProgression(database, exercise, planInput, variation, prescription, { allowAlternate = false } = {}) {
    const { history, alternate } = referenceWorkouts(database, exercise.id, variation, allowAlternate);
    const latest = history.at(-1);
    const parsed = prescription || parsePrescription("", {
      sets: 3, min: number(exercise.repMin, 6), max: number(exercise.repMax, 12)
    });
    const plan = { ...planDefaults(exercise, parsed), ...planInput };
    const method = METHODS[plan.method] ? plan.method : "double";
    const unit = database?.settings?.weightUnit || "kg";
    const gym = activeGymProfile(database?.settings);
    const available = loadOptions(exercise, gym);
    const count = clamp(Math.round(number(plan.sets, parsed.minSets)), 1, 12);
    const requiredCount = clamp(Math.round(number(plan.requiredSets, count)), 1, count);
    const uniform = { min: Math.max(1, number(plan.repMin, 6)), max: Math.max(1, number(plan.repMin, 6), number(plan.repMax, 12)) };
    const backoff = { min: Math.max(1, number(plan.backoffMin, 8)), max: Math.max(1, number(plan.backoffMin, 8), number(plan.backoffMax, 12)) };
    const manual = method === "manual" && parsePrescription(plan.manualTargets, { sets: count, ...uniform });
    const prescribed = parsed.ranges;
    const preserveRanges = !planInput?.updatedAt || plan.usePrescription || parsed.kind === "combined" || parsed.kind === "per-set";
    let ranges = Array.from({ length: count }, (_, index) => {
      if (manual?.valid) return manual.ranges[Math.min(index, manual.ranges.length - 1)];
      if (method === "topback" && index > 0 && parsed.kind !== "combined" && parsed.kind !== "per-set") return backoff;
      return preserveRanges ? prescribed[Math.min(index, prescribed.length - 1)] : uniform;
    });
    if (manual?.valid) ranges = manual.ranges;
    if (method === "load" && !plan.usePrescription && parsed.kind !== "combined" && parsed.kind !== "per-set") {
      ranges = ranges.map((range) => ({ min: range.min, max: range.min }));
    }

    const latestSlots = (latest?.row.sets || []).filter(isWorkSlot);
    const durationTarget = exercise.loadMode === "timed";
    const hasLoadTarget = !durationTarget && exercise.loadMode !== "reps";
    const assisted = exercise.loadMode === "assisted";
    const bodyweight = /^bodyweight-/.test(exercise.loadMode);
    const current = ranges.map((range, index) => {
      const set = latestSlots[index];
      const field = durationTarget ? "duration" : "reps";
      if (setMetric(exercise, set) !== field) return null;
      const reps = numericEntry(set?.[field]);
      const load = setLoad(set) ?? (bodyweight && isWorkingSet(set) ? 0 : null);
      if (!isWorkingSet(set) || !(reps > 0) || set.segments?.length) return null;
      return { set, reps, load };
    });
    const required = current.slice(0, requiredCount);
    const complete = required.every(Boolean);
    const effortOk = complete && required.every((entry) => effortAcceptable(entry.set, plan));
    const tooHard = required.some((entry) => entry && effortEvidence(entry.set).known && !effortAcceptable(entry.set, plan));
    const minimumsMet = complete && required.every((entry, index) => entry.reps >= ranges[index].min);
    const goal = Math.max(ranges.slice(0, requiredCount).reduce((sum, range) => sum + range.min, 0), number(plan.totalGoal, count * uniform.max));
    const total = required.reduce((sum, entry) => sum + (entry?.reps || 0), 0);
    const met = method === "total" ? minimumsMet && total >= goal :
      complete && required.every((entry, index) => entry.reps >= ranges[index].max);

    const increment = Math.max(0, number(plan.increment, 0));
    const loadsKnown = required.every((entry) => entry?.load !== null && entry?.load !== undefined);
    const moveLoad = (load, direction) => {
      if (load === null) return null;
      const desired = Math.round(Math.max(0, load + direction * (assisted ? -1 : 1) * increment) * 10000) / 10000;
      if (!available) return desired;
      if (direction < 0) return floorEquipmentLoad(available, desired) ?? floorEquipmentLoad(available, load);
      if (!increment || !available.some((weight) => Math.abs(weight - load) <= LOAD_TOLERANCE)) return floorEquipmentLoad(available, load);
      const next = available.find((weight) => weight > load + LOAD_TOLERANCE);
      const closer = floorEquipmentLoad(available, desired);
      return closer > load + LOAD_TOLERANCE ? closer : next ?? load;
    };
    const coarseStep = exercise.loadMode === "external" && (available || !plan.updatedAt) &&
      required.some((entry) => entry?.load > 0 && (moveLoad(entry.load, 1) - entry.load) / entry.load > 0.15);

    let targets = ranges.map((range, index) => {
      const achieved = current[index]?.reps;
      return achieved > 0 ? Math.min(achieved, range.max) : range.min;
    });
    const recordedLoads = current.map((entry) => hasLoadTarget ? entry?.load ?? null : null);
    let loads = recordedLoads.map((load) => floorEquipmentLoad(available, load));
    const adjusted = !!available && recordedLoads.some((load, index) => load !== null &&
      (loads[index] === null || Math.abs(load - loads[index]) > LOAD_TOLERANCE));
    let action = durationTarget ? "Repeat your holds" : "Repeat your targets";
    let reason = "Repeat the latest comparable working sets.";
    let canIncreaseLoad = false;
    let recoveryWarning = null;

    if (method === "manual") {
      action = "Use manual targets";
      targets = ranges.map((range) => range.min);
      reason = "Your saved per-set targets set the plan. Each load comes from the matching logged set when available.";
    } else if (!current.some(Boolean)) {
      action = "Establish a baseline";
      reason = "Log a completed working set for this variation to establish your starting targets.";
    } else if ((recoveryWarning = recoveryConcern(database))) {
      action = hasLoadTarget && increment > 0 && loads.some((load) => load !== null && moveLoad(load, -1) !== load)
        ? (assisted ? "Increase assistance" : "Reduce load")
        : "Reduce the dose";
      loads = recordedLoads.map((load) => moveLoad(load, -1));
      targets = targets.map((target, index) => Math.min(target, ranges[index].min));
      reason = recoveryWarning + " Use an easier target and reassess after the first set.";
    } else if (alternate) {
      action = "Start with logged history";
      reason = "Use the replacement exercise's own logged sets as a baseline for this workout.";
    } else if (adjusted) {
      action = "Match available equipment";
      reason = "Some recorded weights differ from the selected gym. Use a lighter available weight or choose a starting load.";
    } else if (!complete) {
      action = "Complete the planned sets";
      reason = "The previous workout is missing a comparable working set. Fill that slot before increasing the target.";
    } else if (!minimumsMet || tooHard) {
      action = method === "load" && !minimumsMet ? "Rebuild to the fixed target" : "Hold progression";
      reason = tooHard ? "At least one set was harder than your effort target. Repeat the logged work before progressing." :
        "A set fell below its rep or duration goal. Build it back up before increasing the other targets.";
    } else if (met && effortOk && coarseStep && method !== "rep") {
      action = "Hold for a smaller step";
      reason = available ? "The next available jump exceeds 15% on a working set. Repeat the available load." :
        "The default jump exceeds 15% on a working set. Repeat this load or set your gym's actual increment in Planner.";
    } else if (met && effortOk && hasLoadTarget && loadsKnown && method !== "rep" &&
      increment > 0 && required.some((entry) => Math.abs(moveLoad(entry.load, 1) - entry.load) > LOAD_TOLERANCE)) {
      action = assisted ? "Reduce assistance" : method === "topback" ? "Progress top and back-offs" : "Increase load";
      canIncreaseLoad = true;
      loads = recordedLoads.map((load) => moveLoad(load, 1));
      targets = ranges.map((range, index) => !available || loads[index] !== recordedLoads[index] ? range.min : targets[index]);
      reason = available ? "The planned sets reached their targets at the logged effort. Each weight uses the selected gym's equipment." :
        "The planned sets reached their targets at the logged effort. The configured step applies to each set's own load.";
    } else {
      const slot = targets.findIndex((target, index) => index < requiredCount && target < ranges[index].max);
      if (slot >= 0 && (effortOk || (!met && !tooHard && method !== "load"))) {
        targets[slot] += 1;
        action = durationTarget ? "Add one second" : "Add one rep";
        reason = effortOk ? "Build the first set with room in its range at the same load." :
          `Build one ${durationTarget ? "second" : "rep"} within the range. Record effort to refine the next target.`;
      } else if (met && !effortOk) {
        action = "Hold and log effort";
        reason = "Targets were met. Record RIR or RPE on each planned set to qualify for progression.";
      } else if (met) {
        action = "Repeat your best sets";
        reason = "You reached this range. Repeat it until your plan has a usable next step.";
      }
    }

    const setLoads = loads.slice(0, targets.length);
    const evidence = latest ? {
      date: latest.session.date || latest.session.end, workout: latest.session.name, alternate,
      sets: current.flatMap((entry, index) => entry ? [{
        number: index + 1, reps: entry.reps, load: entry.load, effort: effortEvidence(entry.set)
      }] : [])
    } : null;
    const gate = {
      required: requiredCount, perSet: ranges.slice(0, requiredCount).map((range) => method === "total" ? range.min : range.max),
      total: method === "total" ? goal : null, effortMode: plan.effortMode === "rpe" ? "rpe" : "rir",
      effort: plan.effortMode === "rpe" ? number(plan.targetRpe, 8) : number(plan.targetRir, 2),
      increments: hasLoadTarget && method !== "manual" && method !== "rep" && increment > 0
    };
    return {
      action, load: setLoads[0] ?? null, setLoads, setTargets: targets,
      loadLabel: displayedLoad(exercise, setLoads[0] ?? null, unit),
      confidence: history.length >= 4 ? "high" : history.length >= 2 ? "medium" : "low",
      canIncreaseLoad, reason, method, durationTarget, recoveryWarning, evidence, gate, gymName: available ? gym.name : "",
      caution: canIncreaseLoad ? "Reassess after the first working set." : ""
    };
  }
  function canPrefillSet(set) {
    return isWorkSlot(set) && !set.done &&
      ["working", "top", "backoff", "timed", "isometric", ""].includes(set.type || "") &&
      !set.segments?.length;
  }

  function liveSetTarget(row, recommendation, plan) {
    const sets = (row.sets || []).filter(isWorkSlot);
    const index = sets.findIndex((set) => !set.done);
    if (index < 0) return null;
    const set = sets[index];
    const unitField = recommendation.durationTarget ? "duration" : "reps";
    const currentField = setMetric({ loadMode: recommendation.durationTarget ? "timed" : "" }, set);
    if (currentField !== unitField) {
      return { id: set.id, number: index + 1, load: null, field: currentField, target: null,
        canApply: false, reason: "Enter your hold time in seconds." };
    }
    if (index >= recommendation.setTargets.length) return null;
    const load = recommendation.setLoads[index] ?? null;
    const target = recommendation.setTargets[index];
    const previous = sets[index - 1];
    const actual = number(previous?.[unitField], 0);
    const sameLoad = load === null ? recommendation.durationTarget : Math.abs((setLoad(previous) ?? -1) - load) < 0.01;
    const harder = recommendation.method !== "manual" && previous?.done && previous.type === set.type &&
      sameLoad && actual > 0 && actual < target && effortEvidence(previous).known && !effortAcceptable(previous, plan);
    return {
      id: set.id, number: index + 1, load, field: unitField,
      target: harder ? actual : target,
      canApply: canPrefillSet(set),
      reason: harder ? "The preceding set at this load was harder than planned. Match what you just completed." : recommendation.reason
    };
  }

  function overlappingSets(database, session, row, exercise) {
    const muscles = new Set((exercise.primaryMuscles || []).map((muscle) => muscle.toLowerCase()));
    if (!muscles.size) return 0;
    const exercises = new Map((database.exercises || []).map((item) => [String(item.id), item]));
    return (session.exercises || []).reduce((total, other) => {
      if (other.id === row.id || other.deletedAt) return total;
      const movement = exercises.get(String(other.exerciseId));
      const primary = movement?.primaryMuscles || [];
      const secondary = movement?.secondaryMuscles || [];
      const overlap = primary.some((muscle) => muscles.has(muscle.toLowerCase())) ? 1 :
        secondary.some((muscle) => muscles.has(muscle.toLowerCase())) ? 0.5 : 0;
      return total + (other.sets || []).filter(isWorkingSet).length * overlap;
    }, 0);
  }

  function trainingCalendar(database, now = new Date()) {
    const days = Array.from({ length: 28 }, (_, index) => {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (27 - index));
      const key = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
      return { date: key, workouts: 0, sets: 0 };
    });
    const byDate = new Map(days.map((day) => [day.date, day]));
    (database.sessions || []).forEach((session) => {
      const day = byDate.get(session.date);
      if (!day || !session.end || session.deletedAt) return;
      const sets = (session.exercises || []).filter((row) => !row.deletedAt)
        .reduce((total, row) => total + (row.sets || []).filter(isWorkingSet).length, 0);
      if (!sets) return;
      day.workouts += 1;
      day.sets += sets;
    });
    return days;
  }

  function plateLayout(target, bar, plates) {
    if (![target, bar].every((value) => Number.isFinite(value) && value >= 0 && value <= 2000) || target < bar) return null;
    const available = [...new Set(plates.filter((value) => Number.isFinite(value) && value > 0))]
      .sort((a, b) => b - a).map((value) => ({ value, ticks: Math.round(value * 200) }))
      .filter((plate) => plate.ticks >= 2);
    const capacity = Math.round((target - bar) * 100);
    const counts = new Float64Array(capacity + 1).fill(Infinity);
    const previous = new Int32Array(capacity + 1);
    const last = new Int32Array(capacity + 1);
    counts[0] = 0;
    for (let weight = 1; weight <= capacity; weight += 1) {
      available.forEach((plate, index) => {
        if (plate.ticks <= weight && counts[weight - plate.ticks] + 1 < counts[weight]) {
          counts[weight] = counts[weight - plate.ticks] + 1;
          previous[weight] = weight - plate.ticks;
          last[weight] = index;
        }
      });
    }
    let loaded = capacity;
    while (loaded && !Number.isFinite(counts[loaded])) loaded -= 1;
    const perSide = new Map();
    for (let cursor = loaded; cursor > 0; cursor = previous[cursor]) {
      const plate = available[last[cursor]].value;
      perSide.set(plate, (perSide.get(plate) || 0) + 1);
    }
    return {
      total: Math.round((bar + loaded / 100) * 100) / 100,
      exact: loaded === capacity,
      plates: [...perSide.entries()].sort((a, b) => b[0] - a[0])
    };
  }

  function warmupTargets(target, { bar = null, plates = [], step = 2.5, available = null } = {}) {
    if (!(target > 0)) return [];
    const warmups = [];
    const increment = step > 0 ? step : 2.5;
    for (const [fraction, reps] of [[0.45, 6], [0.65, 4], [0.8, 2]]) {
      const weight = target * fraction;
      const load = available ? floorEquipmentLoad(available, weight) :
        bar === null ? Math.round(Math.floor(weight / increment + 1e-9) * increment * 100) / 100 :
        plateLayout(Math.max(bar, weight), bar, plates)?.total;
      if (load > 0 && load < target && warmups.at(-1)?.load !== load) warmups.push({ load, reps });
    }
    return warmups;
  }

  function workoutProgress(session, activeIndex) {
    const rows = session?.exercises || [];
    const current = rows[activeIndex];
    const work = rows.map((row) => (row && !row.deletedAt ? row.sets || [] : []).filter(isWorkSlot));
    const indices = [...rows.keys()];
    const order = current ? indices.slice(activeIndex + 1).concat(indices.slice(0, activeIndex)) : indices;
    const remaining = order.filter((index) => work[index].some((set) => !set.done));
    const partner = current?.groupId && remaining.find((index) => rows[index].groupId === current.groupId);
    return {
      done: work.reduce((total, sets) => total + sets.filter(isWorkingSet).length, 0),
      total: work.reduce((total, sets) => total + sets.length, 0),
      nextIndex: (typeof partner === "number" ? partner : remaining[0]) ?? null
    };
  }

  function restSecondsAt(timer, now) {
    return timer.endsAt === null ? timer.seconds : Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
  }

  function updateRestTimer(timer, command, now) {
    const current = restSecondsAt(timer, now);
    const active = timer.endsAt !== null && timer.endsAt > now;
    if (command.kind === "running") {
      return { seconds: current, endsAt: command.value && current > 0 ? (active ? timer.endsAt : now + current * 1000) : null };
    }
    const change = typeof command.value === "function";
    const seconds = clamp(Math.round(number(change ? command.value(current) : command.value, 0)), 0, 3600);
    const endsAt = active && seconds > 0
      ? (change ? timer.endsAt + (seconds - current) * 1000 : now + seconds * 1000)
      : null;
    return { seconds, endsAt };
  }

  function templateFromWorkout(database, session, id, name, makeId, stamp) {
    const title = String(name || "").trim().slice(0, 80);
    const exerciseIds = new Set((database.exercises || []).filter((exercise) => !exercise.deletedAt).map((exercise) => exercise.id));
    const rows = (session.exercises || []).filter((row) => !row.deletedAt && exerciseIds.has(row.exerciseId));
    if (!title || !rows.length) return null;
    const groups = new Map();
    return {
      ...stamp(id), name: title, description: "", category: "Custom",
      timeCap: Math.max(1, number(session.timeCap, 60)), pinned: false,
      exercises: rows.map((row, order) => {
        if (row.groupId && !groups.has(row.groupId)) groups.set(row.groupId, makeId("template-superset"));
        const sets = (row.sets || []).filter((set) => set && !set.deletedAt);
        const types = sets.map((set) => set.type || "working");
        const supersetSlots = row.groupId && sets.some((set) => Number.isInteger(set.supersetSlot))
          ? sets.map((set) => Number.isInteger(set.supersetSlot) ? set.supersetSlot : null) : null;
        return {
          ...stamp(makeId("template-row")), exerciseId: row.exerciseId, order,
          target: row.target || "", restSeconds: Math.max(1, number(row.restSeconds, 120)),
          groupId: groups.get(row.groupId) || "", targetRir: String(row.targetRir ?? "2"),
          notes: row.notes || "", setTypes: types.length ? types : ["working"],
          ...(supersetSlots ? { supersetSlots } : {})
        };
      })
    };
  }

  function saveWorkoutTemplate(database, edit, makeId, stamp) {
    const session = database.activeSession;
    if (!session || session.id !== edit.sessionId || !edit.templateId || database.templates.some((item) => item.id === edit.templateId)) return false;
    const template = templateFromWorkout(database, session, edit.templateId, edit.name, makeId, stamp);
    if (!template) return false;
    database.templates.push(template);
    return true;
  }

  function instantiateTemplateRows(template, exercises, makeRow, makeSet) {
    const catalog = new Map(exercises.filter((exercise) => !exercise.deletedAt).map((exercise) => [exercise.id, exercise]));
    return (template.exercises || []).filter((row) => row && !row.deletedAt && catalog.has(row.exerciseId)).map((row, order) => {
      const exercise = catalog.get(row.exerciseId);
      const prescription = parsePrescription(row.target, { sets: 3, min: exercise.repMin, max: exercise.repMax });
      const types = row.setTypes?.length ? row.setTypes : Array(clamp(prescription.minSets, 1, 12)).fill("working");
      return {
        ...makeRow(), exerciseId: row.exerciseId, name: exercise.name, order,
        groupId: row.groupId || "", restSeconds: number(row.restSeconds, number(exercise.restSeconds, 120)),
        target: row.target || "", targetRir: String(row.targetRir ?? "2"), notes: row.notes || "", painNote: "",
        sets: types.map((type, index) => Number.isInteger(row.supersetSlots?.[index])
          ? makeSet(type || "working", { supersetSlot: row.supersetSlots[index] }) : makeSet(type || "working"))
      };
    });
  }

  function editWorkoutTargets(database, edit, makeSet, stamp) {
    const session = database.activeSession;
    if (!session || session.id !== edit.sessionId) return false;
    const row = (session.exercises || []).find((item) => item.id === edit.rowId && !item.deletedAt);
    if (!row) return false;
    const exercise = (database.exercises || []).find((item) => String(item.id) === String(row.exerciseId) && !item.deletedAt);
    if (edit.kind === "apply") {
      const set = row.sets.find((item) => item.id === edit.setId);
      const load = numericEntry(edit.load);
      const field = setMetric(exercise, set);
      if (!canPrefillSet(set) || edit.field !== field || !Number.isInteger(edit.target) || edit.target <= 0) return false;
      if (load !== null && load >= 0) set.load = String(load);
      set[field] = String(edit.target);
      stamp(set);
    } else if (edit.kind === "repeat") {
      const entries = repeatableSetEntries(row, edit.previous, exercise);
      if (!entries.length) return false;
      for (const { set, field, target, load } of entries) {
        set[field] = String(target);
        if (load !== null) set.load = String(load);
        stamp(set);
      }
    } else if (edit.kind === "warmup") {
      if (row.sets.some((set) => !set.deletedAt && (!isWorkSlot(set) || set.done))) return false;
      if (!Array.isArray(edit.sets) || edit.sets.length === 0 || edit.sets.length > 3) return false;
      const warmups = edit.sets.filter((set) => set.load > 0 && Number.isFinite(set.load) &&
        Number.isInteger(set.reps) && set.reps > 0);
      if (!warmups.length) return false;
      row.sets.unshift(...warmups.map(({ load, reps }) => makeSet("warmup", { load: String(load), reps: String(reps) })));
    } else return false;
    stamp(row);
    stamp(session);
    return true;
  }

  function repeatableSetEntries(row, previous, exercise) {
    const sourceSets = (previous || []).filter(isWorkSlot);
    return (row.sets || []).filter(isWorkSlot).flatMap((set, index) => {
      const source = sourceSets[index];
      if (!canPrefillSet(set) || !isWorkingSet(source) ||
        (set.type || "working") !== (source.type || "working") || source.segments?.length) return [];
      const field = setMetric(exercise, set);
      const target = numericEntry(source[field]);
      return target > 0 ? [{ set, field, target, load: setLoad(source) }] : [];
    });
  }

  function exerciseSeries(database, exercise, variation, days) {
    const cutoff = days && Number.isFinite(days) ? Date.now() - days * 86400000 : 0;
    return collectExerciseSessions(database, exercise.id, variation)
      .filter(({ session }) => !cutoff || new Date(session.end || `${session.date}T23:59:59`).getTime() >= cutoff)
      .map(({ session, row, variantKey }) => {
        const sets = (row.sets || []).filter(isWorkingSet);
        const values = sets.map((set) => {
          const reps = number(set.reps, 0);
          const load = effectiveLoad(exercise, set, session.bodyweightSnapshot);
          const rawLoad = number(set.load !== undefined ? set.load : set.weight, 0);
          const volume = load * reps;
          const e1rm = reps >= 2 && reps <= 12 && !["reps", "timed"].includes(exercise.loadMode) ? load * (1 + reps / 30) : null;
          return { set, reps, load, rawLoad, volume, e1rm };
        });
        return {
          session,
          row,
          variantKey,
          sets: values,
          load: values.length ? Math.max(...values.map((value) => value.rawLoad)) : 0,
          reps: values.length ? Math.max(...values.map((value) => value.reps)) : 0,
          volume: values.reduce((sum, value) => sum + value.volume, 0),
          e1rm: values.some((value) => value.e1rm !== null) ? Math.max(...values.filter((value) => value.e1rm !== null).map((value) => value.e1rm)) : null
        };
      });
  }

  function personalRecords(series) {
    const allSets = series.flatMap((point) => point.sets.map((value) => ({ ...value, date: point.session.date })));
    const maxBy = (key) => allSets.length ? allSets.reduce((best, value) => number(value[key], -Infinity) > number(best[key], -Infinity) ? value : best, allSets[0]) : null;
    return {
      load: maxBy("rawLoad"),
      reps: maxBy("reps"),
      volume: series.length ? series.reduce((best, value) => value.volume > best.volume ? value : best, series[0]) : null,
      e1rm: maxBy("e1rm")
    };
  }

  function improvementSummary(series, metric) {
    const valid = series.filter((point) => point[metric] !== null && Number.isFinite(Number(point[metric])));
    if (valid.length < 2) return { percent: null, label: "More sessions needed", detail: "Log another matching workout to measure change." };
    const latest = number(valid[valid.length - 1][metric], 0);
    const previous = valid.slice(Math.max(0, valid.length - 4), -1);
    const baseline = previous.reduce((sum, point) => sum + number(point[metric], 0), 0) / Math.max(1, previous.length);
    const percent = baseline ? (latest - baseline) / baseline * 100 : 0;
    return {
      percent,
      label: Math.abs(percent) < 1 ? "Holding steady" : percent > 0 ? "Recent improvement" : "Recent dip",
      detail: `${percent >= 0 ? "+" : ""}${percent.toFixed(1)}% versus the previous ${previous.length} matching workout${previous.length === 1 ? "" : "s"}.`
    };
  }

  function detectPlateau(series) {
    if (series.length < 3) return { level: "none", title: "Building a trend", detail: "At least three matching workouts are needed for stall detection." };
    const recent = series.slice(-4);
    const best = Math.max(...recent.map((point) => point.e1rm || point.load || point.reps || 0));
    const worst = Math.min(...recent.map((point) => point.e1rm || point.load || point.reps || 0));
    const spanDays = Math.max(0, (new Date(recent[recent.length - 1].session.date) - new Date(recent[0].session.date)) / 86400000);
    const hardSets = recent.flatMap((point) => point.sets).filter((value) => {
      const effort = effortEvidence(value.set);
      return (effort.rir !== null && effort.rir <= 0) || (effort.rpe !== null && effort.rpe >= 9.5);
    }).length;
    if (spanDays >= 14 && best > 0 && (best - worst) / best < 0.015) {
      return {
        level: hardSets >= 2 ? "warn" : "watch",
        title: hardSets >= 2 ? "Possible fatigue-driven stall" : "Possible plateau",
        detail: hardSets >= 2 ? "Performance has been flat while several sets were near failure. Hold or reduce the dose before adding load." : "Performance has stayed within 1.5% across recent matching workouts. Review technique, recovery and the chosen progression step."
      };
    }
    return { level: "good", title: "Progress is moving", detail: "Recent matching workouts do not meet the stall threshold." };
  }

  function median(values) {
    const sorted = (Array.isArray(values) ? values : [])
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value))
      .sort((a, b) => a - b);
    if (!sorted.length) return null;
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function plausibleSetInterval(seconds) {
    const value = Number(seconds);
    return Number.isFinite(value) && value >= 10 && value <= 1800;
  }

  function sessionSetTimeline(session) {
    if (!session) return [];
    const entries = (session.exercises || []).flatMap((row) => (row.sets || [])
      .filter((set) => set && set.done && !set.deletedAt && set.completedAt)
      .map((set) => ({
        exerciseId: row.exerciseId,
        rowId: row.id,
        groupId: row.groupId || "",
        setId: set.id,
        completedAt: set.completedAt,
        at: new Date(set.completedAt).getTime(),
        type: set.type || "working"
      })))
      .filter((entry) => Number.isFinite(entry.at))
      .sort((a, b) => a.at - b.at);
    let previousAt = new Date(session.start || 0).getTime();
    const timed = [];
    entries.forEach((entry) => {
      const interval = Number.isFinite(previousAt) ? Math.round((entry.at - previousAt) / 1000) : null;
      previousAt = entry.at;
      const previous = timed[timed.length - 1];
      const sharedSuperset = !!entry.groupId && previous && previous.groupId === entry.groupId && interval >= 0 && interval < 10;
      timed.push({
        ...entry,
        durationSeconds: sharedSuperset ? previous.durationSeconds : plausibleSetInterval(interval) ? interval : null,
        sharedSuperset
      });
    });
    return timed;
  }

  function sessionExerciseDurations(session) {
    const result = {};
    const timeline = sessionSetTimeline(session);
    timeline.forEach((entry) => {
      const key = String(entry.exerciseId);
      if (!result[key]) result[key] = { seconds: 0, measuredSets: 0, completedSets: 0, source: "measured" };
      result[key].completedSets += 1;
      if (entry.durationSeconds !== null) {
        result[key].seconds += entry.durationSeconds;
        result[key].measuredSets += 1;
      }
    });
    (session && session.exercises || []).forEach((row) => {
      const key = String(row.exerciseId);
      const completedSets = (row.sets || []).filter((set) => set && set.done && !set.deletedAt).length;
      if (!result[key]) result[key] = { seconds: 0, measuredSets: 0, completedSets, source: "measured" };
      else result[key].completedSets = Math.max(result[key].completedSets, completedSets);
    });

    const hasMeasured = Object.values(result).some((entry) => entry.measuredSets > 0);
    const start = new Date(session && session.start || 0).getTime();
    const end = new Date(session && session.end || 0).getTime();
    const totalSeconds = Math.round((end - start) / 1000);
    const totalSets = Object.values(result).reduce((sum, entry) => sum + entry.completedSets, 0);
    if (!hasMeasured && session && session.end && totalSets && plausibleSetInterval(totalSeconds / Math.max(1, totalSets))) {
      Object.values(result).forEach((entry) => {
        entry.seconds = Math.round(totalSeconds * entry.completedSets / totalSets);
        entry.source = "session estimate";
      });
    }
    return result;
  }

  function historicalExerciseSeconds(database, exerciseId) {
    const samples = (database && database.sessions || [])
      .filter((session) => session && session.end && !session.deletedAt)
      .map((session) => sessionExerciseDurations(session)[String(exerciseId)])
      .filter((entry) => entry && entry.seconds >= 30 && entry.seconds <= 7200)
      .slice(-8)
      .map((entry) => entry.seconds);
    return { seconds: median(samples), samples: samples.length };
  }

  function estimateTemplateMinutes(database, template) {
    const rows = (template && template.exercises || []).filter((row) => row && !row.deletedAt);
    const fallbackMinutes = Math.max(5, number(template && template.timeCap, number(database && database.settings && database.settings.defaultTimeCap, 60)));
    if (!rows.length) return { minutes: fallbackMinutes, coverage: 0, source: "template cap" };
    const totalSets = rows.reduce((sum, row) => sum + parsePrescription(row.target, { sets: (row.setTypes || []).length || 3, min: 6, max: 12 }).minSets, 0);
    const fallbackPerSet = fallbackMinutes * 60 / Math.max(1, totalSets);
    let covered = 0;
    const estimates = rows.map((row) => {
      const sample = historicalExerciseSeconds(database, row.exerciseId);
      const sets = parsePrescription(row.target, { sets: (row.setTypes || []).length || 3, min: 6, max: 12 }).minSets;
      if (sample.seconds !== null) {
        covered += 1;
        return { groupId: row.groupId || "", seconds: sample.seconds };
      }
      return { groupId: row.groupId || "", seconds: fallbackPerSet * sets };
    });
    const grouped = new Map();
    let seconds = 0;
    estimates.forEach((entry) => {
      if (!entry.groupId) {
        seconds += entry.seconds;
        return;
      }
      grouped.set(entry.groupId, Math.max(grouped.get(entry.groupId) || 0, entry.seconds));
    });
    grouped.forEach((value) => { seconds += value; });
    const rounded = Math.max(5, Math.min(240, Math.round(seconds / 300) * 5));
    return {
      minutes: rounded,
      coverage: covered / rows.length,
      source: covered ? "personal history" : "template cap"
    };
  }

  function weeklyBalance(database, now) {
    const end = now ? new Date(now).getTime() : Date.now();
    const cutoff = end - 7 * 86400000;
    const muscles = {};
    const ranges = { strength: 0, moderate: 0, high: 0 };
    (database.sessions || []).filter((session) => session.end && !session.deletedAt && new Date(session.end).getTime() >= cutoff).forEach((session) => {
      (session.exercises || []).forEach((row) => {
        const exercise = (database.exercises || []).find((item) => item.id === row.exerciseId);
        if (!exercise) return;
        (row.sets || []).filter(isWorkingSet).forEach((set) => {
          const reps = number(set.reps, 0);
          if (reps <= 5) ranges.strength += 1;
          else if (reps <= 12) ranges.moderate += 1;
          else ranges.high += 1;
          (exercise.primaryMuscles || []).forEach((muscle) => { muscles[muscle] = (muscles[muscle] || 0) + 1; });
          (exercise.secondaryMuscles || []).forEach((muscle) => { muscles[muscle] = (muscles[muscle] || 0) + 0.5; });
        });
      });
    });
    return { muscles, ranges, total: ranges.strength + ranges.moderate + ranges.high };
  }

  function upsertQueue(queue, item) {
    const list = Array.isArray(queue) ? queue.slice() : [];
    const version = (entry) => entry.sessionStamp ?? entry.sessionUpdatedAt ?? "";
    const key = item.key || `${item.sessionId}@${version(item)}`;
    const index = list.findIndex((entry) => entry.key === key || (entry.sessionId === item.sessionId && version(entry) === version(item)));
    const next = { ...item, key };
    if (index >= 0) list[index] = { ...list[index], ...next };
    else list.push(next);
    return list;
  }

  function receiptMatches(requestId, manifest) {
    return !!requestId && !!manifest && manifest.requestId === requestId;
  }

  function nextRetryAt(attempts, now) {
    const delay = Math.min(5 * 60 * 1000, 15000 * Math.pow(2, Math.max(0, number(attempts, 1) - 1)));
    return number(now, Date.now()) + delay;
  }

  return {
    VERSION,
    RUN_TYPES,
    METHODS,
    number,
    clamp,
    cleanTarget,
    parsePrescription,
    formatRange,
    formatPrescription,
    effectiveLoad,
    isWorkingSet,
    isWorkSlot,
    setMetric,
    latestSavedDatabase,
    canRecoverDraft,
    workoutCompletionPlan,
    applyWorkoutCompletion,
    nextWorkingSetTarget,
    supersetRoundsFor,
    effortEvidence,
    effortAcceptable,
    sessionVariantKey,
    comparableVariation,
    collectExerciseSessions,
    matchingWorkouts,
    referenceWorkouts,
    hasLoggedWork,
    removeWorkoutSet,
    swapOptions,
    swapWorkoutExercise,
    trainingWeek,
    updateTrainingWeek,
    normalizeGymProfile,
    gymProfiles,
    activeGymProfile,
    updateGymProfiles,
    loadOptions,
    previousSetFor,
    planDefaults,
    recommendMethod,
    recommendProgression,
    displayedLoad,
    displayNumber,
    liveSetTarget,
    overlappingSets,
    trainingCalendar,
    plateLayout,
    warmupTargets,
    workoutProgress,
    restSecondsAt,
    updateRestTimer,
    saveWorkoutTemplate,
    instantiateTemplateRows,
    editWorkoutTargets,
    repeatableSetEntries,
    exerciseSeries,
    personalRecords,
    improvementSummary,
    detectPlateau,
    median,
    plausibleSetInterval,
    sessionSetTimeline,
    sessionExerciseDurations,
    historicalExerciseSeconds,
    estimateTemplateMinutes,
    weeklyBalance,
    upsertQueue,
    receiptMatches,
    nextRetryAt
  };
});
