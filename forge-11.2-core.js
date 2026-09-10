(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.Forge112Core = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = "11.2.0";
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
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : (fallback === undefined ? 0 : fallback);
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function cleanTarget(value) {
    return String(value || "")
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
    return !!set && !set.deletedAt && !!set.done && set.type !== "warmup";
  }

  function effortEvidence(set) {
    if (!set) return { known: false, rir: null, rpe: null };
    const hasRir = set.rir !== "" && set.rir !== null && set.rir !== undefined && Number.isFinite(Number(set.rir));
    const hasRpe = set.rpe !== "" && set.rpe !== null && set.rpe !== undefined && Number.isFinite(Number(set.rpe));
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

  function collectExerciseSessions(database, exerciseId, variation) {
    const sessions = Array.isArray(database && database.sessions) ? database.sessions : [];
    return sessions
      .filter((session) => session && session.end && !session.deletedAt)
      .flatMap((session) => (session.exercises || [])
        .filter((row) => row && String(row.exerciseId) === String(exerciseId) && !row.deletedAt)
        .filter((row) => !variation || variation === "all" || sessionVariantKey(session, row) === variation)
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
    const label = String(`${exercise && exercise.name || ""} ${exercise && exercise.movement || ""}`).toLowerCase();
    const compound = /squat|deadlift|hinge|press|row|pull[- ]?up|chin[- ]?up|dip|clean|snatch|jerk/.test(label);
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
    const repDrop = latestSets.length > 1
      ? number(latestSets[0].reps, 0) - number(latestSets[latestSets.length - 1].reps, 0)
      : 0;
    let method = "double";
    let reason = "A moderate rep range fits double progression: build repetitions first, then change load after the whole range is earned.";

    if (loadMode === "reps" || loadMode === "timed") {
      method = plannedSets >= 3 ? "total" : "rep";
      reason = loadMode === "timed"
        ? "This is time-based, so progressing total work is more meaningful than inventing an external-load increase."
        : "This movement is tracked mainly by repetitions, so rep-based progression fits the data that can actually be measured.";
    } else if (rangeMax <= 6) {
      method = compound && plannedSets >= 3 && repDrop >= 2 ? "topback" : "load";
      reason = method === "topback"
        ? "This is low-rep compound work with a clear set-to-set drop, so one priority set plus controlled back-offs is the better practical fit."
        : "This is low-rep strength work, where load specificity matters; progress load only after the fixed reps and effort target are met.";
    } else if (rangeMin >= 12) {
      method = plannedSets >= 3 ? "total" : "rep";
      reason = method === "total"
        ? "This is higher-rep work across several sets, so total reps avoid forcing a large load jump because one set briefly peaks."
        : "This is higher-rep work with few sets, so steady-load rep progression is simple and measurable.";
    }

    if (recent.length >= 3) {
      const loadMoved = latestLoad > firstLoad + 0.001;
      const repsMoved = latestReps > firstReps;
      if (plateau.level !== "good" && plateau.level !== "none") {
        if (rangeMax <= 6 && compound && plannedSets >= 3) {
          method = "topback";
          reason = "Recent comparable performance is flat on low-rep compound work. Separating a priority top set from back-off volume may make the next progression step easier to manage.";
        } else if (plannedSets >= 3) {
          method = "total";
          reason = "Recent comparable performance is flat. A total-rep goal gives several small ways to progress without forcing a premature load increase.";
        } else {
          method = "rep";
          reason = "Recent comparable performance is flat and the exercise has few sets. Hold load and make the smallest measurable change: one additional rep.";
        }
      } else if (loadMoved && !repsMoved && rangeMax <= 8) {
        method = "load";
        reason = "Your recent data already shows load rising while repetitions remain stable in a lower rep range, so load progression matches how this movement is advancing.";
      } else if (!loadMoved && repsMoved) {
        method = rangeMin >= 12 || coarseStep ? "rep" : "double";
        reason = method === "rep"
          ? "Your recent data shows progress through repetitions while load stays stable; keep using that measurable route instead of forcing a coarse load jump."
          : "Your recent data shows repetitions improving at a stable load, which is the first phase of double progression.";
      }
    }

    if (coarseStep && method === "load" && rangeMax > 6) {
      method = "double";
      reason = "The available load increment is large relative to the current load, so earning the rep range before increasing weight is the safer progression step.";
    }

    return {
      method,
      confidence: history.length >= 4 ? "high" : history.length >= 2 ? "medium" : "starting",
      sessions: history.length,
      reason,
      evidence: "Research supports both repetition and load progression; Forge chooses between them using rep-range specificity, exercise structure, increment size and your recent comparable sessions."
    };
  }

  function nextRepTargets(current, ranges, sets) {
    const targetRanges = Array.from({ length: sets }, (_, index) => ranges[Math.min(index, ranges.length - 1)] || ranges[0]);
    if (!current.length) return targetRanges.map((range) => range.min);
    const reps = targetRanges.map((range, index) => clamp(number(current[index] && current[index].reps, range.min), range.min, range.max));
    const nextIndex = reps.findIndex((rep, index) => rep < targetRanges[index].max);
    if (nextIndex >= 0) reps[nextIndex] += 1;
    return reps;
  }

  function recoveryConcern(database) {
    const latest = [...(database && database.body || [])]
      .filter((entry) => entry && !entry.deletedAt)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    if (!latest) return null;
    const ageDays = (Date.now() - new Date(`${latest.date}T12:00:00`).getTime()) / 86400000;
    if (!Number.isFinite(ageDays) || ageDays > 2) return null;
    if (latest.pain) return "Pain was reported in the latest check-in.";
    if (latest.illness) return "Illness was reported in the latest check-in.";
    if (number(latest.sleep, 8) < 5.5) return "The latest check-in records under 5.5 hours of sleep.";
    if (number(latest.soreness, 1) >= 5) return "The latest check-in records severe soreness.";
    if (number(latest.energy, 4) <= 1) return "The latest check-in records very low energy.";
    return null;
  }

  function displayedLoad(exercise, rawLoad, unit) {
    const value = Math.round(number(rawLoad, 0) * 10) / 10;
    if ((exercise && exercise.loadMode) === "reps" || (exercise && exercise.loadMode) === "timed") return "No added load target";
    if ((exercise && exercise.loadMode) === "assisted") return `${value} ${unit} assistance`;
    if ((exercise && (exercise.loadMode === "bodyweight-full" || exercise.loadMode === "bodyweight-partial"))) {
      return value > 0 ? `+${value} ${unit}` : "Bodyweight";
    }
    return `${value} ${unit}`;
  }

  function recommendProgression(database, exercise, planInput, variation, prescription) {
    const parsed = prescription || parsePrescription("", {
      sets: 3,
      min: number(exercise && exercise.repMin, 6),
      max: number(exercise && exercise.repMax, 12)
    });
    const plan = Object.assign(planDefaults(exercise, parsed), planInput || {});
    plan.sets = clamp(Math.round(number(plan.sets, parsed.minSets)), 1, 12);
    plan.repMin = Math.max(1, number(plan.repMin, parsed.ranges[0].min));
    plan.repMax = Math.max(plan.repMin, number(plan.repMax, parsed.ranges[0].max));
    const history = collectExerciseSessions(database, exercise.id, variation);
    const latest = history[history.length - 1];
    const current = latest ? (latest.row.sets || []).filter(isWorkingSet).slice(0, plan.sets) : [];
    const unit = database && database.settings && database.settings.weightUnit || "kg";
    const method = METHODS[plan.method] ? plan.method : "double";
    const savedPlanRange = !!(planInput && planInput.updatedAt);
    const baseRanges = Array.from({ length: plan.sets }, (_, index) => {
      const configured = savedPlanRange ? { min: plan.repMin, max: plan.repMax } : parsed.ranges[Math.min(index, parsed.ranges.length - 1)];
      return configured || { min: plan.repMin, max: plan.repMax };
    }).map((range) => ({ min: Math.max(1, number(range.min, plan.repMin)), max: Math.max(number(range.min, plan.repMin), number(range.max, plan.repMax)) }));

    if (!latest || !current.length) {
      const manual = method === "manual" ? parsePrescription(plan.manualTargets, { sets: plan.sets, min: plan.repMin, max: plan.repMax }) : null;
      const targets = manual && manual.valid ? manual.ranges.slice(0, manual.minSets).map((range) => range.min) : baseRanges.map((range) => range.min);
      return {
        action: "Establish a baseline",
        load: null,
        loadLabel: "Choose a conservative starting load",
        setTargets: targets,
        confidence: "low",
        canIncreaseLoad: false,
        reason: "There is no matching completed workout yet. Start inside the configured range and record RIR or RPE before Forge considers a load increase.",
        caution: "No load increase is inferred without matching history and effort evidence.",
        method
      };
    }

    const rawLoad = number(current[0] && (current[0].load !== undefined ? current[0].load : current[0].weight), 0);
    const allEffortKnown = current.length >= plan.sets && current.every((set) => effortEvidence(set).known);
    const effortOk = allEffortKnown && current.every((set) => effortAcceptable(set, plan));
    const complete = current.length >= plan.sets;
    const latestReps = current.map((set) => number(set.reps, 0));
    const increment = Math.max(0, number(plan.increment, number(exercise.increment, 0)));
    let action = "Maintain load";
    let reason = "Repeat the load and build the configured reps with clean technique.";
    let canIncreaseLoad = false;
    let targets = nextRepTargets(current, baseRanges, plan.sets);
    let nextLoad = rawLoad;

    if (method === "manual") {
      const manual = parsePrescription(plan.manualTargets, { sets: plan.sets, min: plan.repMin, max: plan.repMax });
      targets = manual.ranges.slice(0, manual.minSets).map((range) => range.min);
      action = "Use manual target";
      reason = "Forge is following the exact targets you entered and will not change the load automatically.";
    } else if (method === "rep") {
      action = "Add a rep";
      reason = "Load stays fixed for rep progression; the next incomplete point in the range receives one rep.";
    } else if (method === "load") {
      const fixed = current.every((set) => number(set.reps, 0) >= plan.repMin);
      canIncreaseLoad = complete && fixed && effortOk && increment > 0;
      if (canIncreaseLoad) {
        action = exercise.loadMode === "assisted" ? "Reduce assistance" : "Increase load";
        nextLoad = exercise.loadMode === "assisted" ? Math.max(0, rawLoad - increment) : rawLoad + increment;
        targets = Array(plan.sets).fill(plan.repMin);
        reason = "All planned reps were completed and every working set has acceptable effort evidence.";
      } else {
        targets = Array(plan.sets).fill(plan.repMin);
        reason = !allEffortKnown ? "Hold the load: at least one working set has no RIR/RPE evidence." : "Hold the load until every planned set reaches the fixed rep target at the configured effort.";
      }
    } else if (method === "total") {
      const goal = Math.max(plan.sets * plan.repMin, number(plan.totalGoal, plan.sets * plan.repMax));
      const total = latestReps.reduce((sum, value) => sum + value, 0);
      const minimumsMet = complete && latestReps.every((rep) => rep >= plan.repMin);
      canIncreaseLoad = minimumsMet && total >= goal && effortOk && increment > 0;
      if (canIncreaseLoad) {
        action = exercise.loadMode === "assisted" ? "Reduce assistance" : "Increase load";
        nextLoad = exercise.loadMode === "assisted" ? Math.max(0, rawLoad - increment) : rawLoad + increment;
        targets = Array(plan.sets).fill(plan.repMin);
        reason = `The ${goal}-rep goal, every per-set minimum, and the effort target were all met.`;
      } else {
        action = "Add to the total";
        reason = !allEffortKnown && total >= goal ? "The rep goal was reached, but effort is incomplete, so load stays unchanged." : `Build from ${total} toward ${goal} total reps without dropping below ${plan.repMin} on any set.`;
      }
    } else if (method === "topback") {
      const backMin = Math.max(1, number(plan.backoffMin, 8));
      const backMax = Math.max(backMin, number(plan.backoffMax, 12));
      const ranges = [{ min: plan.repMin, max: plan.repMax }, ...Array(Math.max(0, plan.sets - 1)).fill(null).map(() => ({ min: backMin, max: backMax }))];
      targets = nextRepTargets(current, ranges, plan.sets);
      const rangesMet = complete && current.every((set, index) => number(set.reps, 0) >= ranges[index].max);
      canIncreaseLoad = rangesMet && effortOk && increment > 0;
      if (canIncreaseLoad) {
        action = exercise.loadMode === "assisted" ? "Reduce assistance" : "Progress top and back-offs";
        nextLoad = exercise.loadMode === "assisted" ? Math.max(0, rawLoad - increment) : rawLoad + increment;
        targets = ranges.map((range) => range.min);
        reason = "The top set and every back-off set reached their ranges with acceptable effort evidence.";
      } else {
        reason = !allEffortKnown && rangesMet ? "Targets were reached, but effort is incomplete, so load stays unchanged." : "Build the top set and back-off ranges separately before progressing recorded loads.";
      }
    } else {
      const atTop = complete && current.every((set, index) => number(set.reps, 0) >= baseRanges[index].max);
      canIncreaseLoad = atTop && effortOk && increment > 0;
      if (canIncreaseLoad) {
        action = exercise.loadMode === "assisted" ? "Reduce assistance" : "Increase load";
        nextLoad = exercise.loadMode === "assisted" ? Math.max(0, rawLoad - increment) : rawLoad + increment;
        targets = baseRanges.map((range) => range.min);
        reason = "Every planned set reached the top of its configured range with acceptable recorded effort.";
      } else {
        action = "Add a rep";
        reason = atTop && !allEffortKnown ? "The rep targets were reached, but effort is missing, so load stays unchanged." : "Add one total rep inside the configured ranges while keeping the same load.";
      }
    }

    const recoveryWarning = method === "manual" ? null : recoveryConcern(database);
    if (recoveryWarning) {
      action = exercise.loadMode === "assisted" ? "Increase assistance" : (exercise.loadMode === "reps" || exercise.loadMode === "timed") ? "Reduce the dose" : "Reduce load";
      nextLoad = exercise.loadMode === "assisted" ? rawLoad + increment : Math.max(0, rawLoad - increment);
      targets = baseRanges.map((range) => range.min);
      canIncreaseLoad = false;
      reason = `${recoveryWarning} Use a conservative reduction and reassess after the first working set.`;
    }

    return {
      action,
      load: nextLoad,
      loadLabel: displayedLoad(exercise, nextLoad, unit),
      setTargets: targets,
      confidence: history.length >= 4 ? "high" : history.length >= 2 ? "medium" : "low",
      canIncreaseLoad,
      reason,
      caution: canIncreaseLoad ? "Use the configured equipment increment and reassess after the first set." : "No load increase is recommended from incomplete performance or missing effort data.",
      method
    };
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
    const key = item.key || `${item.sessionId}@${item.sessionUpdatedAt || ""}`;
    const index = list.findIndex((entry) => entry.key === key || (entry.sessionId === item.sessionId && entry.sessionUpdatedAt === item.sessionUpdatedAt));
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
    METHODS,
    number,
    clamp,
    cleanTarget,
    parsePrescription,
    formatRange,
    formatPrescription,
    effectiveLoad,
    isWorkingSet,
    effortEvidence,
    effortAcceptable,
    sessionVariantKey,
    collectExerciseSessions,
    planDefaults,
    recommendMethod,
    recommendProgression,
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
