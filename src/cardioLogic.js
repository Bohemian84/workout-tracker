import { getLocalDateValue } from "./historyLogic.js";

export const CARDIO_ACTIVITIES = [
  { id: "treadmill", name: "Incline Treadmill", speedUnit: "mph", load: "incline", loadLabel: "Incline (%)" },
  { id: "arm-bike", name: "Arm Bike", speedUnit: "RPM", load: "resistance", loadLabel: "Resistance level" },
  { id: "peloton", name: "Peloton", speedUnit: "RPM", load: "resistance", loadLabel: "Resistance" },
  { id: "custom", name: "Custom Cardio", speedUnit: "mph", load: "resistance", loadLabel: "Resistance" }
];

export function isCardio(item) {
  return item.type === "cardio";
}

export function getCardioActivity(id) {
  return CARDIO_ACTIVITIES.find((activity) => activity.id === id)
    ?? CARDIO_ACTIVITIES.find((activity) => activity.id === "custom");
}

export function newCardio(activity = "treadmill") {
  const { name, load } = getCardioActivity(activity);
  return {
    type: "cardio",
    activity,
    exercise: activity === "custom" ? "" : name,
    minutes: "",
    speed: "",
    [load]: ""
  };
}

function optionalNumber(value) {
  return value == null || String(value).trim() === "" ? null : Number(value);
}

export function getCardioError(item) {
  if (!item.exercise.trim()) return "Enter a name for this activity.";
  const minutes = Number(item.minutes);
  if (!Number.isFinite(minutes) || minutes <= 0) return "Enter a duration greater than zero.";
  const { load, loadLabel, speedUnit } = getCardioActivity(item.activity);
  const speed = optionalNumber(item.speed);
  if (speed !== null && (!Number.isFinite(speed) || speed < 0)) {
    return `${speedUnit === "RPM" ? "Cadence" : "Speed"} must be zero or more.`;
  }
  const level = optionalNumber(item[load]);
  if (level !== null && (!Number.isFinite(level) || level < 0)) {
    return `${loadLabel} must be zero or more.`;
  }
  return "";
}

export function normalizeCardio(item) {
  const error = getCardioError(item);
  if (error) throw new Error(error);
  const { load } = getCardioActivity(item.activity);
  return {
    type: "cardio",
    activity: item.activity,
    exercise: item.exercise.trim(),
    minutes: Number(item.minutes),
    speed: optionalNumber(item.speed),
    [load]: optionalNumber(item[load])
  };
}

export function formatCardioSummary(item) {
  const { speedUnit, load } = getCardioActivity(item.activity);
  const parts = [`${item.minutes} min`];
  const speed = optionalNumber(item.speed);
  if (speed !== null) parts.push(`${speed} ${speedUnit}`);
  const level = optionalNumber(item[load]);
  if (level !== null) {
    if (load === "incline") parts.push(`${level}% incline`);
    else if (item.activity === "arm-bike") parts.push(`Level ${level}`);
    else parts.push(`Resistance ${level}`);
  }
  return parts.join(" | ");
}

export function cardioKey(item) {
  return item.activity === "custom" ? `custom:${item.exercise.trim().toLowerCase()}` : item.activity;
}

export function latestCardioByActivity(sortedSessions) {
  const latest = new Map();
  for (const session of sortedSessions) {
    // Sessions are newest first; within a session the last entry is the most recent.
    for (let i = session.exercises.length - 1; i >= 0; i--) {
      const item = session.exercises[i];
      if (!isCardio(item)) continue;
      const key = cardioKey(item);
      if (!latest.has(key)) latest.set(key, { item, date: session.date });
    }
  }
  return latest;
}

export function getCardioWeek(sessions, today, offset = 0) {
  // Calendar dates keep a workout on its local day, even across daylight saving changes.
  const monday = new Date(today);
  monday.setDate(today.getDate() - (today.getDay() + 6) % 7 + offset * 7);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const start = getLocalDateValue(monday);
  const end = getLocalDateValue(sunday);
  let minutes = 0;
  for (const session of sessions) {
    if (!session.date || session.date < start || session.date > end) continue;
    for (const item of session.exercises) {
      if (!isCardio(item)) continue;
      const duration = Number(item.minutes);
      if (Number.isFinite(duration) && duration > 0) minutes += duration;
    }
  }
  return { start, end, minutes: Number(minutes.toFixed(2)) };
}
