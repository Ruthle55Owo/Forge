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

check("version is 11.2.0", () => assert.equal(Core.VERSION, "11.2.0"));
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
  const advice = Core.recommendMethod({ ...database, sessions: [] }, strength, "all", Core.parsePrescription("3 × 3–5"));
  assert.equal(advice.method, "load");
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

process.stdout.write(`\n${checks} Forge Athlete OS 11.2.0 checks passed.\n`);
