const assert = require("assert");
const Core = require("./forge-11.2-core.js");

let checks = 0;
function check(name, fn) {
  fn();
  checks += 1;
  process.stdout.write(`ok ${checks} - ${name}\n`);
}

const exercise = {
  id: "bench",
  name: "Bench Press",
  loadMode: "external",
  loadPerSide: false,
  repMin: 6,
  repMax: 10,
  increment: 2.5,
  primaryMuscles: ["Chest"],
  secondaryMuscles: ["Triceps"]
};

function set(id, load, reps, rir, type = "working") {
  return { id, load: String(load), reps: String(reps), rir: rir === null ? "" : String(rir), rpe: "", type, done: true, deletedAt: "" };
}

function session(id, date, target, sets, templateId = "heavy") {
  return {
    id,
    date,
    start: `${date}T10:00:00.000Z`,
    end: `${date}T11:00:00.000Z`,
    updatedAt: `${date}T11:00:00.000Z`,
    name: "Upper",
    templateId,
    bodyweightSnapshot: 75,
    exercises: [{ id: `${id}-row`, exerciseId: "bench", name: "Bench Press", target, sets }]
  };
}

const database = {
  settings: { weightUnit: "kg" },
  exercises: [exercise],
  templates: [],
  body: [],
  sessions: [
    session("s1", "2026-08-01", "3 × 6–10", [set("a", 60, 8, 2), set("b", 60, 8, 2), set("c", 60, 7, 2)]),
    session("s2", "2026-08-08", "3 × 6–10", [set("d", 60, 10, 2), set("e", 60, 10, 2), set("f", 60, 10, 2)])
  ]
};

check("version is 11.5.2", () => assert.equal(Core.VERSION, "11.5.2"));
check("parses 3 × 6–10", () => {
  const parsed = Core.parsePrescription("3 × 6–10", { sets: 3, min: 5, max: 8 });
  assert.equal(parsed.minSets, 3);
  assert.deepEqual(parsed.ranges[0], { min: 6, max: 10 });
});
check("parses a set-count range separately from reps", () => {
  const parsed = Core.parsePrescription("2–3 × 8–12", { sets: 3, min: 6, max: 10 });
  assert.equal(parsed.minSets, 2);
  assert.equal(parsed.maxSets, 3);
  assert.deepEqual(parsed.ranges[0], { min: 8, max: 12 });
});
check("parses fixed reps", () => {
  const parsed = Core.parsePrescription("3 x 5", { sets: 3, min: 6, max: 10 });
  assert.deepEqual(parsed.ranges, [{ min: 5, max: 5 }, { min: 5, max: 5 }, { min: 5, max: 5 }]);
});
check("parses different targets for each set", () => {
  const parsed = Core.parsePrescription("6 / 8 / 10", { sets: 3, min: 6, max: 10 });
  assert.deepEqual(parsed.ranges, [{ min: 6, max: 6 }, { min: 8, max: 8 }, { min: 10, max: 10 }]);
});
check("parses top-set and back-off notation", () => {
  const parsed = Core.parsePrescription("1 × 4–6 + 2 × 8–12", { sets: 3, min: 6, max: 10 });
  assert.deepEqual(parsed.ranges, [{ min: 4, max: 6 }, { min: 8, max: 12 }, { min: 8, max: 12 }]);
});
check("does not turn corrupt 1 1 1 into a prescription", () => {
  const parsed = Core.parsePrescription("1 1 1", { sets: 3, min: 6, max: 10 });
  assert.equal(parsed.valid, false);
  assert.deepEqual(parsed.ranges[0], { min: 6, max: 10 });
});
check("preserves a deliberate single-rep target", () => {
  const parsed = Core.parsePrescription("1", { sets: 3, min: 6, max: 10 });
  assert.equal(parsed.valid, true);
  assert.deepEqual(parsed.ranges[0], { min: 1, max: 1 });
});
check("double progression increases load only after all sets and effort qualify", () => {
  const recommendation = Core.recommendProgression(database, exercise, { method: "double", sets: 3, repMin: 6, repMax: 10, increment: 2.5, effortMode: "rir", targetRir: 2, updatedAt: "now" }, "all");
  assert.equal(recommendation.canIncreaseLoad, true);
  assert.equal(recommendation.load, 62.5);
  assert.deepEqual(recommendation.setTargets, [6, 6, 6]);
});
check("missing effort blocks a load increase", () => {
  const db = JSON.parse(JSON.stringify(database));
  db.sessions[1].exercises[0].sets[2].rir = "";
  const recommendation = Core.recommendProgression(db, exercise, { method: "double", sets: 3, repMin: 6, repMax: 10, increment: 2.5, updatedAt: "now" }, "all");
  assert.equal(recommendation.canIncreaseLoad, false);
  assert.equal(recommendation.load, 60);
});
check("severe current recovery data produces a reduce-load suggestion", () => {
  const db = JSON.parse(JSON.stringify(database));
  db.body = [{ id: "today", date: new Date().toISOString().slice(0, 10), sleep: "5", soreness: "5", energy: "1" }];
  const recommendation = Core.recommendProgression(db, exercise, { method: "double", sets: 3, repMin: 6, repMax: 10, increment: 2.5, targetRir: 2, updatedAt: "now" }, "all");
  assert.equal(recommendation.action, "Reduce load");
  assert.equal(recommendation.load, 57.5);
  assert.equal(recommendation.canIncreaseLoad, false);
});
check("rep progression keeps load unchanged", () => {
  const recommendation = Core.recommendProgression(database, exercise, { method: "rep", sets: 3, repMin: 6, repMax: 12, increment: 2.5, updatedAt: "now" }, "all");
  assert.equal(recommendation.canIncreaseLoad, false);
  assert.equal(recommendation.load, 60);
});
check("fixed-rep load progression works with complete effort evidence", () => {
  const recommendation = Core.recommendProgression(database, exercise, { method: "load", sets: 3, repMin: 10, repMax: 10, increment: 2.5, targetRir: 2, updatedAt: "now" }, "all");
  assert.equal(recommendation.canIncreaseLoad, true);
});
check("total-rep progression respects its goal", () => {
  const recommendation = Core.recommendProgression(database, exercise, { method: "total", sets: 3, repMin: 6, repMax: 12, totalGoal: 30, increment: 2.5, targetRir: 2, updatedAt: "now" }, "all");
  assert.equal(recommendation.canIncreaseLoad, true);
});
check("total-rep goal never overrides missing effort", () => {
  const db = JSON.parse(JSON.stringify(database));
  db.sessions[1].exercises[0].sets.forEach((item) => { item.rir = ""; });
  const recommendation = Core.recommendProgression(db, exercise, { method: "total", sets: 3, repMin: 6, repMax: 12, totalGoal: 30, increment: 2.5, updatedAt: "now" }, "all");
  assert.equal(recommendation.canIncreaseLoad, false);
});
check("top set plus back-offs keeps separate targets", () => {
  const db = { ...database, sessions: [session("tb", "2026-08-20", "1 × 4–6 + 2 × 8–12", [set("t", 80, 6, 2, "top"), set("u", 70, 12, 2, "backoff"), set("v", 70, 12, 2, "backoff")], "mixed")] };
  const recommendation = Core.recommendProgression(db, exercise, { method: "topback", sets: 3, repMin: 4, repMax: 6, backoffMin: 8, backoffMax: 12, increment: 2.5, targetRir: 2, updatedAt: "now" }, "all");
  assert.equal(recommendation.canIncreaseLoad, true);
  assert.deepEqual(recommendation.setTargets, [4, 8, 8]);
});
check("manual mode follows exact per-set targets without load invention", () => {
  const recommendation = Core.recommendProgression(database, exercise, { method: "manual", sets: 3, repMin: 6, repMax: 10, manualTargets: "8 / 7 / 6", updatedAt: "now" }, "all");
  assert.equal(recommendation.canIncreaseLoad, false);
  assert.deepEqual(recommendation.setTargets, [8, 7, 6]);
});
check("heavy and high-rep variations stay distinguishable", () => {
  const heavy = session("heavy", "2026-08-22", "3 × 4–6", [set("h1", 80, 5, 2)], "strength");
  const high = session("high", "2026-08-23", "3 × 12–15", [set("x1", 50, 14, 2)], "volume");
  assert.notEqual(Core.sessionVariantKey(heavy, heavy.exercises[0]), Core.sessionVariantKey(high, high.exercises[0]));
});
check("series calculates load, reps and volume", () => {
  const series = Core.exerciseSeries(database, exercise, "all", null);
  assert.equal(series.length, 2);
  assert.equal(series[1].load, 60);
  assert.equal(series[1].reps, 10);
  assert.equal(series[1].volume, 1800);
});
check("high-rep sets do not create estimated-strength points", () => {
  const db = { ...database, sessions: [session("high", "2026-08-23", "1 × 15", [set("x", 40, 15, 2)])] };
  assert.equal(Core.exerciseSeries(db, exercise, "all", null)[0].e1rm, null);
});
check("analytics leave source data and stable IDs untouched", () => {
  const before = JSON.stringify(database);
  Core.exerciseSeries(database, exercise, "all", null);
  Core.weeklyBalance(database, new Date("2026-08-09T00:00:00Z"));
  assert.equal(JSON.stringify(database), before);
  assert.equal(database.sessions[0].exercises[0].sets[0].id, "a");
});
check("personal records use full history", () => {
  const records = Core.personalRecords(Core.exerciseSeries(database, exercise, "all", null));
  assert.equal(records.load.rawLoad, 60);
  assert.equal(records.reps.reps, 10);
});
check("recent improvement reports a finite percentage", () => {
  const result = Core.improvementSummary(Core.exerciseSeries(database, exercise, "all", null), "volume");
  assert.ok(Number.isFinite(result.percent));
});
check("plateau detection waits for enough history", () => {
  assert.equal(Core.detectPlateau(Core.exerciseSeries(database, exercise, "all", null)).level, "none");
});
check("weekly muscle totals exclude warm-ups", () => {
  const db = JSON.parse(JSON.stringify(database));
  db.sessions[1].exercises[0].sets.push(set("warm", 20, 10, 5, "warmup"));
  const totals = Core.weeklyBalance(db, new Date("2026-08-09T00:00:00Z"));
  assert.equal(totals.muscles.Chest, 3);
  assert.equal(totals.muscles.Triceps, 1.5);
});
check("upload queue de-duplicates a workout version", () => {
  const first = { id: "q1", key: "s2@stamp", sessionId: "s2", sessionStamp: "stamp", status: "pending" };
  const second = { id: "q2", key: "s2@stamp", sessionId: "s2", sessionStamp: "stamp", status: "uploading" };
  const queue = Core.upsertQueue(Core.upsertQueue([], first), second);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].status, "uploading");
});
check("cloud success requires the exact receipt", () => {
  assert.equal(Core.receiptMatches("request-a", { requestId: "request-b" }), false);
  assert.equal(Core.receiptMatches("request-a", { requestId: "request-a" }), true);
});
check("failed uploads receive a future retry time", () => {
  assert.ok(Core.nextRetryAt(2, 1000) > 1000);
});
check("assisted progression moves assistance downward", () => {
  const assisted = { ...exercise, loadMode: "assisted" };
  const db = JSON.parse(JSON.stringify(database));
  const recommendation = Core.recommendProgression(db, assisted, { method: "double", sets: 3, repMin: 6, repMax: 10, increment: 2.5, targetRir: 2, updatedAt: "now" }, "all");
  assert.equal(recommendation.load, 57.5);
});
check("bodyweight effective load includes the saved workout snapshot", () => {
  assert.equal(Core.effectiveLoad({ loadMode: "bodyweight-full" }, { load: "10" }, 75), 85);
});

check("method advice uses total reps for multi-set high-rep work", () => {
  const highRep = { ...exercise, id: "raise", name: "Cable Lateral Raise", movement: "Isolation", repMin: 12, repMax: 20, increment: 2.5 };
  const advice = Core.recommendMethod({ ...database, sessions: [] }, highRep, "all", Core.parsePrescription("3 × 12–20"));
  assert.equal(advice.method, "total");
});

check("method advice keeps load progression specific to low-rep strength work", () => {
  const strength = { ...exercise, repMin: 3, repMax: 5 };
  const advice = Core.recommendMethod({ ...database, sessions: [] }, strength, "all", Core.parsePrescription("3 x 5"));
  assert.equal(advice.method, "load");
});

check("alternate formatting matches only the same template and rep range", () => {
  const variation = Core.sessionVariantKey({ templateId: "heavy" }, { target: "3×6–10" });
  assert.equal(Core.matchingWorkouts(database, exercise.id, variation).length, 2);
  assert.equal(Core.matchingWorkouts(database, exercise.id, "other|3 x 6-10").length, 0);
  assert.equal(Core.matchingWorkouts(database, exercise.id, "heavy|3 x 8-12").length, 0);
});
check("hard, missed, and skipped sets do not trigger a rep or load hike", () => {
  const sets = [set("a", 72.5, 5, 0), set("b", 70, 8, 2), set("c", 65, 9, 2)];
  const db = { ...database, sessions: [session("s", "2026-08-08", "3 x 6-10", sets)] };
  const parsed = Core.parsePrescription("3 x 6-10");
  const out = Core.recommendProgression(db, exercise, undefined, "all", parsed);
  assert.deepEqual(out.setTargets, [5, 8, 9]);
  assert.deepEqual(out.setLoads, [72.5, 70, 65]);
  assert.equal(out.canIncreaseLoad, false);
  sets[0].done = false;
  assert.deepEqual(Core.recommendProgression(db, exercise, undefined, "all", parsed).setLoads, [null, 70, 65]);
});
check("mixed sets get their own load increments and rep targets", () => {
  const parsed = Core.parsePrescription("1 x 4-6 + 2 x 8-12");
  const db = { ...database, sessions: [session("s", "2026-08-08", parsed.raw, [
    set("a", 80, 6, 2), set("b", 72.5, 12, 2), set("c", 70, 12, 2)
  ])] };
  const out = Core.recommendProgression(db, exercise, { method: "topback", updatedAt: "now" }, "all", parsed);
  assert.deepEqual(out.setLoads, [82.5, 75, 72.5]);
  assert.deepEqual(out.setTargets, [4, 8, 8]);
});
check("blank effort, pounds, zero assistance, and timed work handle their units", () => {
  assert.equal(Core.effortEvidence({ rir: "  ", rpe: "12" }).known, false);
  assert.equal(Core.effortEvidence({ rir: "0" }).known, true);
  assert.equal(Core.displayedLoad({ loadMode: "external", loadPerSide: true }, 20, "lb"), "44.09 lb each");
  assert.equal(Core.displayedLoad({ loadMode: "assisted" }, 0, "kg"), "Unassisted");
  const db = { ...database, sessions: [session("s", "2026-08-08", "1 x 20-40", [{ ...set("a", "", "", 2), duration: "25" }])] };
  const out = Core.recommendProgression(db, { ...exercise, loadMode: "timed" }, undefined, "all", Core.parsePrescription("1 x 20-40"));
  assert.deepEqual(out.setTargets, [26]);
  assert.deepEqual(out.setLoads, [null]);
});
check("a hard live set can lower the following same-load target", () => {
  const row = { sets: [set("w", 40, 5, 3, "warmup"), set("a", 70, 6, 0), { ...set("b", "", "", null), done: false }] };
  const target = Core.liveSetTarget(row, { setTargets: [8, 8], setLoads: [70, 70], method: "double" }, { targetRir: 2 });
  assert.equal(target.id, "b");
  assert.equal(target.number, 2);
  assert.equal(target.target, 6);
  assert.equal(target.canApply, true);
});
check("balanced plates use an exact combination when possible", () => {
  assert.deepEqual(Core.plateLayout(36, 20, [6, 4]), { exact: true, total: 36, plates: [[4, 2]] });
  assert.deepEqual(Core.plateLayout(27, 20, [2.5]), { exact: false, total: 25, plates: [[2.5, 1]] });
  assert.equal(Core.plateLayout(19, 20, [5]), null);
  assert.deepEqual(Core.warmupTargets(25, { bar: 20, plates: [2.5] }), [{ load: 20, reps: 6 }]);
});
check("a default increment cannot jump a light dumbbell by 50 percent", () => {
  const parsed = Core.parsePrescription("3 x 8-10");
  const db = { ...database, sessions: [session("s", "2026-08-08", parsed.raw, [
    set("a", 5, 10, 2), set("b", 5, 10, 2), set("c", 5, 10, 2)
  ])] };
  const out = Core.recommendProgression(db, exercise, undefined, "all", parsed);
  assert.equal(out.action, "Hold for a smaller step");
  assert.deepEqual(out.setLoads, [5, 5, 5]);
});
check("consistency counts completed working sets and excludes deleted workouts", () => {
  const day = new Date(2026, 7, 8);
  const db = { ...database, sessions: [...database.sessions, { ...database.sessions[1], deletedAt: "now" }] };
  assert.deepEqual(Core.trainingCalendar(db, day).at(-1), { date: "2026-08-08", workouts: 1, sets: 3 });
});
check("native editing inserts warmups once and protects completed sets", () => {
  const work = { ...set("b", "", "", null), done: false };
  const db = { activeSession: { id: "live", exercises: [{ id: "r", sets: [work] }] } };
  const makeSet = (type, fields) => ({ ...fields, type, id: "w", done: false });
  const stamp = (item) => { item.updatedAt = "now"; };
  const ids = { sessionId: "live", rowId: "r" };
  const warmup = { ...ids, kind: "warmup", sets: [{ load: 20, reps: 6 }] };
  assert.equal(Core.editWorkoutTargets(db, warmup, makeSet, stamp), true);
  assert.equal(Core.editWorkoutTargets(db, warmup, makeSet, stamp), false);
  const apply = { ...ids, kind: "apply", setId: "b", load: 50, target: 8, field: "reps" };
  assert.equal(Core.editWorkoutTargets(db, apply, makeSet, stamp), true);
  assert.equal(work.reps, "8");
  assert.equal(work.load, "50");
  work.done = true;
  assert.equal(Core.editWorkoutTargets(db, { ...apply, target: 11 }, makeSet, stamp), false);
  assert.equal(work.reps, "8");
});

check("workout progress excludes warm-ups and the next button prioritizes an unfinished superset partner", () => {
  const open = { id: "set", type: "working", done: false };
  const done = { id: "set", type: "working", done: true };
  const session = { exercises: [
    { id: "a", groupId: "super", sets: [done, { type: "warmup", done: true }] },
    { id: "b", sets: [open] },
    { id: "c", groupId: "super", sets: [open] },
    { id: "d", deletedAt: "now", sets: [open] }
  ] };
  assert.deepEqual(Core.workoutProgress(session, 0), { done: 1, total: 3, nextIndex: 2 });
  session.exercises[2].sets = [done];
  assert.deepEqual(Core.workoutProgress(session, 0), { done: 2, total: 3, nextIndex: 1 });
  session.exercises[1].sets = [done];
  assert.deepEqual(Core.workoutProgress(session, 0), { done: 3, total: 3, nextIndex: null });
  assert.equal(Core.workoutProgress({ exercises: [] }, -1).nextIndex, null);
});

check("the rest timer catches up after suspension and preserves timing when adding rest", () => {
  const empty = { seconds: 0, endsAt: null };
  let timer = Core.updateRestTimer(empty, { kind: "seconds", value: 120 }, 1000);
  timer = Core.updateRestTimer(timer, { kind: "running", value: true }, 1000);
  assert.equal(Core.restSecondsAt(timer, 71001), 50);
  timer = Core.updateRestTimer(timer, { kind: "seconds", value: (seconds) => seconds + 30 }, 71001);
  assert.equal(timer.endsAt, 151000);
  assert.equal(Core.restSecondsAt(timer, 152000), 0);
  timer = Core.updateRestTimer(timer, { kind: "running", value: false }, 100000);
  assert.deepEqual(timer, { seconds: 51, endsAt: null });
  timer = Core.updateRestTimer(timer, { kind: "running", value: true }, 108000);
  assert.equal(timer.endsAt, 159000);
});

check("a quick workout can save and restart a template using custom movements and supersets", () => {
  const custom = { id: "custom", name: "Custom row", repMin: 8, repMax: 12, restSeconds: 45 };
  const db = { exercises: [exercise, custom], templates: [], activeSession: { id: "live", templateId: "", timeCap: 37, exercises: [
    { id: "r1", exerciseId: "bench", groupId: "same", target: "1 x 5 + 2 x 8-12", restSeconds: 82,
      targetRir: "0", notes: "Pause", sets: [{ type: "warmup", done: true, load: "25" }, { type: "top", done: true }] },
    { id: "r2", exerciseId: "custom", groupId: "same", target: "2 x 10", sets: [{ type: "working" }, { type: "working" }] }
  ] } };
  let index = 0;
  const saved = { sessionId: "live", templateId: "routine", name: " Friday session " };
  const makeId = (type) => `${type}-${++index}`;
  const stamp = (id) => ({ id, updatedAt: "now" });
  assert.equal(Core.saveWorkoutTemplate(db, saved, makeId, stamp), true);
  assert.equal(Core.saveWorkoutTemplate(db, saved, makeId, stamp), false);
  assert.equal(db.activeSession.templateId, "");
  assert.equal(db.templates[0].name, "Friday session");
  const rows = Core.instantiateTemplateRows(db.templates[0], db.exercises, () => ({ id: makeId("row") }),
    (type) => ({ type, done: false, load: "" }));
  assert.equal(rows[0].target, "1 x 5 + 2 x 8-12");
  assert.equal(rows[0].targetRir, "0");
  assert.equal(rows[0].restSeconds, 82);
  assert.deepEqual(rows[0].sets, [{ type: "warmup", done: false, load: "" }, { type: "top", done: false, load: "" }]);
  assert.equal(rows[1].name, custom.name);
  assert.equal(rows[0].groupId, rows[1].groupId);
});

check("logger controls start rest, switch exercise, and pass the native template generator", () => {
  const fs = require("node:fs");
  const bundle = fs.readFileSync(require("node:path").join(__dirname, "0wt75ywxvo0qo-r20.js"), "utf8");
  const code = bundle.slice(bundle.indexOf("function ew("), bundle.indexOf("function ef("));
  const noop = () => {};
  const jsx = (type, props) => ({ type, ...props });
  let handler, selected, rest, running, command, serial = 0;
  const browser = {
    Forge112Core: Core, addEventListener: (_, callback) => { handler = callback; },
    requestAnimationFrame: (callback) => callback()
  };
  const logger = new Function("t", "s", "window", "document", "ep", "ef", "em", "j", "Z", "y", "eh", code + "\nreturn ew;")(
    { useState: (value) => [value, noop], useEffect: (effect) => effect() }, { jsx, jsxs: jsx }, browser, { querySelector: () => null },
    () => "2 min", noop, noop, (type) => ({ type }), noop, (type) => `${type}-${++serial}`, (id) => ({ id })
  );
  const movements = ["a", "b"];
  const db = { settings: { weightUnit: "kg" }, templates: [], sessions: [],
    exercises: movements.map((id) => ({ id, name: id, primaryMuscles: [], secondaryMuscles: [] })),
    activeSession: { id: "live", name: "Workout", exercises: movements.map((id, order) => ({
      id, exerciseId: id, name: id, order, restSeconds: 83, sets: [{ done: order === 0 }]
    })) }
  };
  const view = logger({ database: db, activeIndex: 0, restSeconds: 0, timerRunning: false,
    setActiveIndex: (index) => { selected = index; }, setRestSeconds: (value) => { rest = value; },
    setTimerRunning: (value) => { running = value; }, mutate: (callback) => callback(db),
    completeWorkoutSets: (value) => { command = value; return true; }
  });
  const dock = view.children.find((node) => node?.className === "forge114-mobile-dock");
  const queue = dock.children.find((node) => node["data-forge-open-queue"] === "");
  assert.equal(queue.children, "Queue");
  assert.equal(queue["aria-haspopup"], "dialog");
  dock.children.find((node) => node.children === "Start").onClick();
  assert.deepEqual({ rest, running }, { rest: 83, running: true });
  dock.children.find((node) => node.className === "forge114-dock-next").onClick();
  assert.equal(selected, 1);
  handler({ detail: { kind: "template", sessionId: "live", templateId: "saved", name: "Saved session" } });
  assert.equal(db.templates[0].name, "Saved session");
  assert.notEqual(db.templates[0].exercises[0].id, db.templates[0].exercises[1].id);
  const edit = { kind: "round", sessionId: "live", rowId: "a", done: true };
  handler({ detail: edit });
  assert.equal(command, edit);
  assert.equal(edit.accepted, true);
  assert.equal(selected, 1);
});

check("set timing ignores an accidental rapid second tick", () => {
  const timed = session("timed", "2026-08-25", "2 × 6–10", [
    { ...set("ta", 60, 8, 2), completedAt: "2026-08-25T10:02:00.000Z" },
    { ...set("tb", 60, 8, 2), completedAt: "2026-08-25T10:02:05.000Z" }
  ]);
  const timeline = Core.sessionSetTimeline(timed);
  assert.equal(timeline[0].durationSeconds, 120);
  assert.equal(timeline[1].durationSeconds, null);
});

check("superset partners share one near-simultaneous round interval", () => {
  const timed = session("superset", "2026-08-26", "1 × 8", [
    { ...set("sa", 60, 8, 2), completedAt: "2026-08-26T10:02:00.000Z" }
  ]);
  timed.exercises[0].groupId = "group-a";
  timed.exercises.push({
    id: "superset-row-2",
    exerciseId: "row",
    name: "Row",
    groupId: "group-a",
    target: "1 × 8",
    sets: [{ ...set("sb", 50, 8, 2), completedAt: "2026-08-26T10:02:04.000Z" }]
  });
  const timeline = Core.sessionSetTimeline(timed);
  assert.equal(timeline[0].durationSeconds, 120);
  assert.equal(timeline[1].durationSeconds, 120);
  assert.equal(timeline[1].sharedSuperset, true);
});

check("reopened sets disappear from timing", () => {
  const timed = session("reopened", "2026-08-27", "1 × 8", [
    { ...set("ra", 60, 8, 2), done: false, completedAt: "" }
  ]);
  assert.equal(Core.sessionSetTimeline(timed).length, 0);
});

check("template estimates retain a safe fallback without history", () => {
  const template = { id: "tpl", timeCap: 45, exercises: [{ exerciseId: "bench", target: "3 × 6–10", setTypes: ["working", "working", "working"] }] };
  const estimate = Core.estimateTemplateMinutes({ settings: { defaultTimeCap: 60 }, sessions: [] }, template);
  assert.equal(estimate.minutes, 45);
  assert.equal(estimate.coverage, 0);
});

check("swapping keeps logged sets, the remaining rep slots, and superset rounds", () => {
  const a = { id: "a", name: "Bench", loadMode: "external", repMin: 6, repMax: 10 };
  const b = { ...a, id: "b", name: "Dumbbell press", equipment: "Dumbbell" };
  const row = { id: "row", exerciseId: "a", name: "Bench", groupId: "pair", target: "6 / 8 / 10",
    sets: [{ id: "first", done: true, reps: "6", load: "60" }, { id: "middle", done: false, load: "62.5" }, { id: "third", done: true, reps: "10", load: "50" }] };
  const partner = { id: "partner", exerciseId: "partner", groupId: "pair", sets: [1, 2, 3].map((id) => ({ id })) };
  const db = { exercises: [a, b], activeSession: { id: "live", exercises: [row, partner] } };
  const edit = { sessionId: "live", rowId: "row", newRowId: "new", sourceExerciseId: "a", exerciseId: "b" };
  const makeSet = (type, values) => ({ id: "fresh", type, done: false, ...values });
  assert.equal(Core.swapWorkoutExercise(db, edit, makeSet, () => {}, (id) => ({ id })), true);
  assert.deepEqual(db.activeSession.exercises.map(({ id }) => id), ["row", "new", "partner"]);
  assert.deepEqual(row.sets.map(({ id, load }) => [id, load]), [["first", "60"], ["third", "50"]]);
  assert.equal(db.activeSession.exercises[1].target, "1 x 8");
  assert.equal(db.activeSession.exercises[1].sets[0].load, undefined);
  assert.deepEqual(Core.supersetRoundsFor(db.activeSession.exercises).map((round) => round.map(({ row }) => row.exerciseId)),
    [["a", "partner"], ["b", "partner"], ["a", "partner"]]);
  assert.equal(Core.swapWorkoutExercise(db, edit, makeSet, () => {}, (id) => ({ id })), false);
});

check("alternate prescriptions reference only the replacement's own logged history", () => {
  const exercise = { id: "new", loadMode: "external", equipment: "Cable", repMin: 8, repMax: 10 };
  const db = { settings: { weightUnit: "kg" }, sessions: [
    { end: "2026-11-20T10:00:00Z", date: "2026-11-20", name: "Upper", templateId: "upper", exercises: [
      { exerciseId: "new", target: "2 x 8-10", sets: [{ done: true, reps: 10, load: 20, rir: 2 }, { done: true, reps: 9, load: 20, rir: 2 }] },
      { exerciseId: "old", target: "2 x 8-10", sets: [{ done: true, reps: 10, load: 80, rir: 2 }] }
    ] }
  ] };
  const recommendation = Core.recommendProgression(db, exercise, {}, "other|2 x 8-10", Core.parsePrescription("2 x 8-10"), { allowAlternate: true });
  assert.deepEqual(recommendation.setLoads, [20, 20]);
  assert.deepEqual(recommendation.setTargets, [10, 9]);
  assert.equal(recommendation.evidence.alternate, true);
  assert.equal(recommendation.evidence.workout, "Upper");
  assert.equal(recommendation.evidence.sets[1].effort.rir, 2);
  assert.equal(recommendation.canIncreaseLoad, false);
  assert.deepEqual(recommendation.gate.perSet, [10, 10]);
});

check("gym profiles constrain dumbbell, cable, and barbell loads in their native units", () => {
  const profile = { id: "gym", name: "Gym", unit: "kg", dumbbells: "10, 20, 22.5", bar: 20, plates: "5, 10", cableStart: 2.5, cableStep: 5, cableMax: 22.5 };
  const settings = { weightUnit: "kg" };
  assert.equal(Core.updateGymProfiles(settings, { kind: "save", profile }), true);
  const gym = Core.activeGymProfile(settings);
  assert.deepEqual(Core.loadOptions({ equipment: "Cable", loadMode: "external" }, gym), [2.5, 7.5, 12.5, 17.5, 22.5]);
  assert.deepEqual(Core.loadOptions({ equipment: "Barbell", loadMode: "external" }, gym).slice(0, 5), [20, 30, 40, 50, 60]);
  const exercise = { id: "lift", loadMode: "external", equipment: "Dumbbell", increment: 1, repMin: 8, repMax: 10 };
  const workout = { exerciseId: "lift", target: "1 x 8-10", sets: [{ done: true, reps: 10, load: 20, rir: 3 }] };
  const db = { settings, sessions: [{ date: "2026-11-26", end: "2026-11-26T10:00:00Z", exercises: [workout] }] };
  const target = Core.parsePrescription(workout.target);
  const next = () => Core.recommendProgression(db, exercise, {}, "adhoc|1 x 8-10", target);
  assert.equal(next().load, 22.5);
  assert.equal(next().canIncreaseLoad, true);
  workout.sets[0].load = 21;
  assert.equal(next().load, 20);
  assert.equal(next().canIncreaseLoad, false);
  workout.sets[0].load = 10;
  assert.equal(next().load, 10);
  assert.equal(next().canIncreaseLoad, false);
  const pounds = Core.normalizeGymProfile({ id: "lb", name: "Pounds", unit: "lb", dumbbells: "35, 40" });
  assert.equal(Core.displayNumber(Core.loadOptions(exercise, pounds)[1], "lb"), 40);
  settings.weightUnit = "lb";
  assert.equal(Core.updateGymProfiles(settings, { kind: "save", profile: pounds }), true);
  workout.sets[0].load = 15.9;
  assert.equal(next().loadLabel, "40 lb");
  assert.equal(next().canIncreaseLoad, true);
});

check("the weekly model schedules 3+3 and can move a lift independently of a same-day run", () => {
  const db = { templates: ["A", "B", "C"].map((id) => ({ id })), settings: { weeklyPlan: [{ day: 0, templateId: "A" }] } };
  assert.equal(Core.trainingWeek(db.settings.weeklyPlan)[0].template.templateId, "A");
  assert.equal(Core.updateTrainingWeek(db, { kind: "hybrid", templates: ["A", "B", "C"] }), true);
  assert.equal(Core.updateTrainingWeek(db, { kind: "move", day: 1, to: 0, slot: "run" }), true);
  assert.equal(Core.updateTrainingWeek(db, { kind: "move", day: 0, to: 2, slot: "template" }), true);
  const days = Core.trainingWeek(db.settings.weeklyPlan);
  assert.equal(days[0].template.templateId, "B");
  assert.equal(days[0].run.runType, "easy");
  assert.equal(days[2].template.templateId, "A");
  assert.equal(days.filter((day) => day.template).length, 3);
  assert.equal(days.filter((day) => day.run).length, 3);
  assert.equal(Core.updateTrainingWeek(db, { kind: "schedule", day: 0, slot: "run", value: "" }), true);
  assert.equal(Core.trainingWeek(db.settings.weeklyPlan)[0].template.templateId, "B");
});

check("an incomplete or stale superset round cannot partially log", () => {
  const press = { id: "a", exerciseId: "pa", name: "Press", groupId: "g", order: 0, sets: [{ id: "s1", reps: "8", done: false }] };
  const row = { id: "b", exerciseId: "pb", name: "Row", groupId: "g", order: 1, sets: [{ id: "s2", reps: "", done: false }] };
  const db = { exercises: [], activeSession: { id: "live", exercises: [row, press] } };
  const edit = { kind: "round", sessionId: "live", rowId: "a", groupId: "g", round: 1, done: true, at: "2026-11-26T12:00:00.000Z",
    entries: [{ rowId: "a", setId: "s1" }, { rowId: "b", setId: "s2" }] };
  const stamp = (record) => { record.updatedAt = edit.at; };
  assert.match(Core.workoutCompletionPlan(db, edit).error, /reps for Row/);
  assert.equal(Core.applyWorkoutCompletion(db, edit, stamp), false);
  assert.equal(press.sets[0].done, false);
  row.sets[0].reps = "10";
  assert.equal(Core.applyWorkoutCompletion(db, { ...edit, entries: [...edit.entries].reverse() }, stamp), false);
  assert.equal(Core.applyWorkoutCompletion(db, edit, stamp), true);
  assert.equal(press.sets[0].completedAt, row.sets[0].completedAt);
  assert.equal(db.activeSession.updatedAt, edit.at);
  assert.equal(Core.applyWorkoutCompletion(db, edit, stamp), false);
  assert.equal(Core.applyWorkoutCompletion(db, { ...edit, done: false }, stamp), true);
  assert.equal(press.sets[0].completedAt, "");
  assert.equal(row.sets[0].done, false);
});

check("an already-logged set keeps its timestamp when the rest of its round completes", () => {
  const row = (id, done) => ({ id, groupId: "g", sets: [{ id: "s-" + id, reps: "8", done, completedAt: done ? "earlier" : "" }] });
  const first = row("first", true);
  const second = row("second", false);
  const db = { exercises: [], activeSession: { id: "live", exercises: [first, second] } };
  const edit = { kind: "round", sessionId: "live", rowId: "first", groupId: "g", round: 1, done: true, at: "now",
    entries: [{ rowId: "first", setId: "s-first" }, { rowId: "second", setId: "s-second" }] };
  assert.equal(Core.applyWorkoutCompletion(db, edit, () => {}), true);
  assert.equal(first.sets[0].completedAt, "earlier");
  assert.equal(second.sets[0].completedAt, "now");
});

check("clusters complete and reopen their mini-sets together, with duration validation for holds", () => {
  const cluster = { id: "set", type: "cluster", done: false, segments: [{ reps: "4", done: true }, { reps: "", done: false }] };
  const row = { id: "row", name: "Lift", exerciseId: "lift", sets: [cluster] };
  const db = { exercises: [{ id: "lift", loadMode: "external" }], activeSession: { id: "live", exercises: [row] } };
  const edit = { kind: "set", sessionId: "live", rowId: "row", setId: "set", done: true, at: "now" };
  assert.match(Core.workoutCompletionPlan(db, edit).error, /each mini-set/);
  assert.equal(Core.applyWorkoutCompletion(db, edit, () => {}), false);
  assert.deepEqual(cluster.segments.map((segment) => segment.done), [true, false]);
  cluster.segments[1].reps = "4";
  assert.equal(Core.applyWorkoutCompletion(db, edit, () => {}), true);
  assert.deepEqual(cluster.segments.map((segment) => segment.done), [true, true]);
  assert.equal(Core.applyWorkoutCompletion(db, { ...edit, done: false }, () => {}), true);
  assert.deepEqual(cluster.segments.map((segment) => segment.done), [false, false]);
  row.sets = [{ id: "set", type: "isometric", reps: "8", duration: "", done: false }];
  assert.match(Core.workoutCompletionPlan(db, edit).error, /Enter seconds/);
  row.sets[0].duration = "30";
  assert.equal(Core.applyWorkoutCompletion(db, edit, () => {}), true);
});

check("native restore keeps completed cluster work recorded only in mini-sets", () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const file = require("node:path").join(__dirname, "0wt75ywxvo0qo-r20.js");
  const source = fs.readFileSync(file, "utf8").replace('e.s(["default",0,function(){',
    'globalThis.restore=O;e.s(["default",0,function(){');
  const context = vm.createContext({ window: { Forge112Core: Core }, TURBOPACK: [] });
  vm.runInContext(source, context);
  context.TURBOPACK[0][2]({ i: () => ({}), s: () => {} });
  const result = context.restore({ activeSession: { id: "live", exercises: [{ id: "row", exerciseId: "lift", sets: [
    { id: "logged", type: "cluster", done: true, segments: [{ reps: "4", done: true }, { reps: "3", done: true }] },
    { id: "partial", type: "cluster", done: false, segments: [{ reps: "4", done: true }] },
    { id: "ordinary", type: "working", done: true, reps: "9", load: "20" }
  ] }] } });
  assert.equal(result.activeSession.exercises[0].sets[0].done, true);
  assert.equal(result.activeSession.exercises[0].sets[0].segments.length, 2);
  assert.equal(result.activeSession.exercises[0].sets[1].done, false);
  assert.equal(result.activeSession.exercises[0].sets[2].load, "20");
});

check("storage reads choose the newest valid snapshot and prefer primary on a tie", () => {
  const saved = (minute) => ({ settings: {}, sessions: [], meta: { updatedAt: `2026-11-26T12:${minute}:00Z` } });
  const primary = saved("03");
  const fallback = saved("04");
  assert.equal(Core.latestSavedDatabase(primary, fallback), fallback);
  assert.equal(Core.latestSavedDatabase(null, fallback), fallback);
  assert.equal(Core.latestSavedDatabase(primary, saved("03")), primary);
  assert.equal(Core.latestSavedDatabase(primary, { meta: fallback.meta }), primary);
});

check("stale emergency drafts cannot reopen finished or discarded workouts", () => {
  const at = (minute) => `2026-11-26T12:${minute}:00Z`;
  const draft = { id: "a", exercises: [], updatedAt: at("06") };
  const saved = { meta: { updatedAt: at("05") }, sessions: [], activeSession: null };
  assert.equal(Core.canRecoverDraft(saved, draft), true);
  assert.equal(Core.canRecoverDraft({ ...saved, sessions: [{ id: "a", end: at("04") }] }, draft), false);
  assert.equal(Core.canRecoverDraft({ ...saved, meta: { updatedAt: at("07") } }, draft), false);
  assert.equal(Core.canRecoverDraft({ ...saved, activeSession: { id: "a", updatedAt: at("07") } }, draft), false);
  assert.equal(Core.canRecoverDraft({ ...saved, activeSession: { id: "a", updatedAt: at("04") } }, draft), true);
});

check("repetition targets cannot fill the hidden reps field of a hold", () => {
  const exercise = { id: "rdl", loadMode: "external" };
  const hold = { id: "hold", type: "isometric", reps: "", duration: "", done: false };
  const normal = { id: "normal", type: "working", reps: "", done: false };
  const row = { id: "row", exerciseId: exercise.id, sets: [hold, normal] };
  const db = { exercises: [exercise], activeSession: { id: "live", exercises: [row] } };
  const rec = { setTargets: [8, 8], setLoads: [60, 60], durationTarget: false, method: "double" };
  const result = Core.liveSetTarget(row, rec, {});
  assert.equal(result.field, "duration");
  assert.equal(result.target, null);
  assert.equal(result.canApply, false);
  const edit = { kind: "apply", rowId: "row", sessionId: "live", setId: "hold", field: "reps", target: 8 };
  assert.equal(Core.editWorkoutTargets(db, edit, () => {}, () => {}), false);
  assert.equal(hold.reps, "");
  hold.done = true;
  hold.duration = "30";
  assert.equal(Core.liveSetTarget(row, rec, {}).target, 8);
  assert.equal(Core.liveSetTarget(row, rec, {}).field, "reps");
});

check("repeatable sets require a compatible logged metric for each unfinished slot", () => {
  const row = { sets: [{ type: "isometric" }, { type: "working", done: true }, { type: "working" }] };
  const previous = [
    { type: "isometric", done: true, reps: "10", duration: "30" },
    { type: "working", done: true, reps: "8" },
    { type: "working", done: true, reps: "", load: "10" }
  ];
  const entries = Core.repeatableSetEntries(row, previous, {});
  assert.deepEqual(entries.map(({ field, target }) => [field, target]), [["duration", 30]]);
  assert.equal(Core.repeatableSetEntries(row, [], {}).length, 0);
});

check("removing a logged or partially logged set requires the confirmed action", () => {
  const row = { id: "row", sets: [{ id: "blank" }, { id: "partial", segments: [{ done: true }] }] };
  const db = { activeSession: { id: "live", exercises: [row] } };
  const edit = { sessionId: "live", rowId: "row", setId: "partial", allowLogged: false };
  assert.equal(Core.removeWorkoutSet(db, edit, () => {}), false);
  assert.equal(row.sets.length, 2);
  assert.equal(Core.removeWorkoutSet(db, { ...edit, allowLogged: true }, () => {}), true);
  assert.equal(Core.removeWorkoutSet(db, { ...edit, setId: "blank" }, () => {}), false);
});

process.stdout.write(`\n${checks} Forge Athlete OS 11.5.2 checks passed.\n`);
