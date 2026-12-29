import assert from "node:assert/strict";
import test from "node:test";
import {
  addCardioRecommendation,
  cardioKey,
  getCardioError,
  getCardioRecommendations,
  getCardioWeek,
  hasCardioActivity,
  isCardio,
  latestCardioByActivity,
  newCardio,
  normalizeCardio,
  withCurrentActivityName
} from "./cardioLogic.js";
import { filterHistory } from "./historyLogic.js";
import {
  formatExerciseSummary,
  isProgressionEligible,
  lastStrengthWorkout,
  orderRecommendationsByWorkout
} from "./workoutLogic.js";

const treadmill = { ...newCardio(), minutes: "20", speed: "3.5", incline: "10" };
const armBike = { ...newCardio("arm-bike"), minutes: "10", speed: "60", resistance: "5" };
const peloton = { ...newCardio("peloton"), minutes: "30", speed: "85", resistance: "40" };
const lift = { exercise: "Row", sets: 2, reps: 10, weight: 100 };

test("cardio stores actual measurements, not strength or draft fields", () => {
  const saved = normalizeCardio({ ...treadmill, completed: true, weight: 50, resistance: "10" });
  assert.deepEqual(saved, {
    type: "cardio", activity: "treadmill", exercise: "Incline Treadmill",
    minutes: 20, speed: 3.5, incline: 10
  });
  const restored = JSON.parse(JSON.stringify(saved));
  assert.deepEqual(normalizeCardio(restored), saved);
  assert.equal(formatExerciseSummary(restored), "20 min | 3.5 mph | 10% incline");
  assert.equal(formatExerciseSummary(normalizeCardio(armBike)), "10 min | 60 RPM | Level 5");
  assert.equal(formatExerciseSummary(normalizeCardio(peloton)), "30 min | 85 RPM | Resistance 40");
});

test("only time is required for a preset, and zero is distinct from missing", () => {
  const saved = normalizeCardio({ ...newCardio(), minutes: "12.5" });
  assert.equal(saved.speed, null);
  assert.equal(saved.incline, null);
  assert.equal(formatExerciseSummary(saved), "12.5 min");
  assert.equal(formatExerciseSummary({ ...saved, speed: "0", incline: 0 }), "12.5 min | 0 mph | 0% incline");
  assert.equal(formatExerciseSummary({ ...armBike, speed: "" }), "10 min | Level 5");
});

test("invalid cardio cannot be saved; custom activities need a name", () => {
  for (const minutes of ["", 0, -3, null, "abc", Infinity]) {
    assert.throws(() => normalizeCardio({ ...treadmill, minutes }), /duration/);
  }
  for (const changes of [{ speed: -1 }, { speed: Infinity }, { incline: -2 }, { incline: "abc" }]) {
    assert.ok(getCardioError({ ...treadmill, ...changes }));
  }
  assert.ok(getCardioError({ ...armBike, resistance: "-1" }));
  const custom = { ...newCardio("custom"), minutes: 10, exercise: " " };
  assert.throws(() => normalizeCardio(custom), /name/);
  assert.equal(normalizeCardio({ ...custom, exercise: "  Elliptical  " }).exercise, "Elliptical");
});

test("Use Last Workout finds the latest actuals for just that activity", () => {
  const custom = { ...newCardio("custom"), minutes: 12, exercise: "Row" };
  const edited = { ...treadmill, minutes: 25, speed: 3.6 };
  const latest = latestCardioByActivity([
    { date: "2026-10-18", exercises: [lift, armBike] },
    { id: "last-walk", date: "2026-10-17", exercises: [treadmill, custom, edited] },
    { date: "2026-10-16", exercises: [treadmill, { ...custom, exercise: "Swim" }] }
  ]);
  assert.deepEqual(latest.get(cardioKey(treadmill)), { item: edited, date: "2026-10-17", sessionId: "last-walk" });
  assert.equal(latest.get(cardioKey(armBike)).item, armBike);
  assert.equal(latest.get(cardioKey({ ...custom, exercise: " row " })).item, custom);
  assert.equal(latest.has(cardioKey(peloton)), false);
  assert.equal(latest.size, 4);
});

test("Hand Cycle includes previous Arm Bike workouts without rewriting old data or custom names", () => {
  const legacy = { ...armBike, exercise: "Arm Bike" };
  const displayed = withCurrentActivityName(legacy);
  assert.equal(armBike.exercise, "Hand Cycle");
  assert.equal(displayed.exercise, "Hand Cycle");
  assert.equal(normalizeCardio(legacy).exercise, "Hand Cycle");
  assert.equal(legacy.exercise, "Arm Bike");
  assert.equal(cardioKey(legacy), cardioKey(armBike));
  assert.equal(filterHistory([{ exercises: [displayed] }], "hand cycle").length, 1);
  assert.equal(withCurrentActivityName({ ...newCardio("custom"), exercise: "Arm Bike" }).exercise, "Arm Bike");
  assert.equal(withCurrentActivityName({ ...lift, exercise: "Arm Bike" }).exercise, "Arm Bike");
});

test("cardio suggestions repeat the latest saved actuals once in a fresh, editable draft", () => {
  const latestRide = { ...armBike, id: "old-id", minutes: 15, speed: null, resistance: 0 };
  const latest = latestCardioByActivity([
    { id: "new", date: "2026-10-18", exercises: [lift, latestRide] },
    { id: "old", date: "2026-10-17", exercises: [armBike, treadmill] }
  ]);
  const suggestions = getCardioRecommendations(latest, {});
  assert.equal(suggestions.length, 2);
  assert.equal(suggestions[0].date, "2026-10-18");
  const draft = addCardioRecommendation([lift], suggestions[0].item, "new-id");
  assert.deepEqual(draft, [lift, { id: "new-id", ...normalizeCardio(latestRide) }]);
  assert.equal(addCardioRecommendation(draft, armBike, "duplicate"), draft);
  draft[1].minutes = 17;
  assert.equal(latestRide.minutes, 15);
  assert.equal(hasCardioActivity(draft, treadmill), false);
});

test("deleting a cardio suggestion does not hide a lift with the same name or prevent later suggestions", () => {
  const row = { ...newCardio("custom"), exercise: "Row", minutes: 10 };
  const latest = latestCardioByActivity([{ id: "ride", date: "2026-10-18", exercises: [lift, row] }]);
  const [suggestion] = getCardioRecommendations(latest, { Row: "ride" });
  assert.notEqual(suggestion.key, lift.exercise);
  assert.equal(hasCardioActivity([lift], row), false);
  assert.equal(hasCardioActivity([row], { ...row, exercise: " row " }), true);
  const hidden = { [suggestion.key]: suggestion.sessionId };
  assert.deepEqual(getCardioRecommendations(latest, hidden), []);
  assert.equal(getCardioRecommendations(latest, {}).length, 1);
  const next = latestCardioByActivity([{ id: "new-ride", date: "2026-10-20", exercises: [row] }]);
  assert.equal(getCardioRecommendations(next, hidden).length, 1);
});

test("a later cardio-only session does not replace the last strength order or targets", () => {
  const bench = { ...lift, exercise: "Bench Press" };
  const sameName = { ...newCardio("custom"), minutes: 15, exercise: bench.exercise, useForProgression: true };
  const sessions = [
    { date: "2026-10-18", exercises: [peloton] },
    { date: "2026-10-18", exercises: [sameName, lift, armBike, bench] }
  ];
  assert.equal(isCardio(lift), false);
  assert.equal(isProgressionEligible(sessions[1], lift), true);
  assert.equal(isProgressionEligible(sessions[1], sameName), false);
  assert.equal(isProgressionEligible(sessions[0], peloton), false);
  assert.deepEqual(lastStrengthWorkout(sessions.slice(0, 1)), []);
  const previous = lastStrengthWorkout(sessions);
  assert.deepEqual(previous, [lift, bench]);
  assert.deepEqual(orderRecommendationsByWorkout([bench, lift], previous), [lift, bench]);
});

test("weekly minutes count mixed, separate and deload sessions by their local workout date", () => {
  const sessions = [
    { date: "2027-01-04", exercises: [armBike] },
    { date: "2027-01-03", exercises: [peloton] },
    { date: "2026-12-28", exercises: [armBike], workoutMode: "deload" },
    { date: "2026-12-28", exercises: [lift, treadmill, armBike] },
    { date: "2026-12-27", exercises: [treadmill] }
  ];
  const sunday = new Date(2027, 0, 3, 23, 59);
  assert.deepEqual(getCardioWeek(sessions, sunday), { start: "2026-12-28", end: "2027-01-03", minutes: 70 });
  assert.equal(getCardioWeek(sessions, sunday, -1).minutes, 20);
  assert.equal(getCardioWeek(sessions, sunday, -2).minutes, 0);
  assert.equal(getCardioWeek(sessions.slice(2), sunday).minutes, 40);
  assert.equal(getCardioWeek(sessions, new Date(2027, 0, 4)).minutes, 10);
});

test("the full week counts beyond the first history page, without rounding each entry", () => {
  const sessions = Array.from({ length: 7 }, (_, i) => ({
    date: `2026-03-0${i + 2}`,
    exercises: [lift, { ...peloton, minutes: 2.1 }]
  }));
  assert.deepEqual(getCardioWeek(sessions, new Date(2026, 2, 8, 23)), {
    start: "2026-03-02", end: "2026-03-08", minutes: 14.7
  });
});
