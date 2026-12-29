import React, { memo, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import {
  CARDIO_ACTIVITIES,
  cardioKey,
  formatCardioSummary,
  getCardioActivity,
  getCardioWeek,
  hasCardioActivity,
  newCardio,
  normalizeCardio
} from "./cardioLogic";

export function CardioFields({ item, onChange, latest, formatDate, styles }) {
  const { load, loadLabel, speedUnit } = getCardioActivity(item.activity);
  const last = latest?.get(cardioKey(item));
  const prefix = item.id || "new";

  function numberField(field, label) {
    const required = field === "minutes";
    return (
      <div>
        <label style={styles.label} htmlFor={`${prefix}-${field}`}>{label}</label>
        <input
          id={`${prefix}-${field}`}
          style={styles.input}
          type="number"
          inputMode="decimal"
          step="any"
          min="0"
          required={required}
          placeholder={required ? "Minutes" : "Optional"}
          value={item[field] ?? ""}
          onChange={(event) => onChange({ ...item, [field]: event.target.value })}
        />
      </div>
    );
  }

  return (
    <div style={cardioStyles.fields}>
      <div style={styles.grid}>
        <div>
          <label style={styles.label} htmlFor={`${prefix}-activity`}>Cardio activity</label>
          <select
            id={`${prefix}-activity`}
            style={styles.input}
            value={item.activity}
            onChange={(event) => onChange({ ...newCardio(event.target.value), minutes: item.minutes })}
          >
            {CARDIO_ACTIVITIES.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
        {item.activity === "custom" && (
          <div>
            <label style={styles.label} htmlFor={`${prefix}-name`}>Activity name</label>
            <input
              id={`${prefix}-name`}
              style={styles.input}
              required
              value={item.exercise}
              list={latest ? "past-cardio-names" : undefined}
              onChange={(event) => onChange({ ...item, exercise: event.target.value })}
            />
            {latest && (
              <datalist id="past-cardio-names">
                {[...latest.values()].filter(({ item }) => item.activity === "custom")
                  .map(({ item }) => <option key={item.id} value={item.exercise} />)}
              </datalist>
            )}
          </div>
        )}
      </div>
      {last && (
        <div style={cardioStyles.lastWorkout}>
          <div>
            <strong>Last workout: {formatDate(last.date)}</strong>
            <div>{formatCardioSummary(last.item)}</div>
          </div>
          <button type="button" style={styles.secondaryButton} onClick={() => onChange(normalizeCardio(last.item))}>
            Use Last Workout
          </button>
        </div>
      )}
      <div style={cardioStyles.numbers}>
        {numberField("minutes", "Duration (min)")}
        {numberField("speed", speedUnit === "RPM" ? "Cadence (RPM)" : "Speed (mph)")}
        {numberField(load, loadLabel)}
      </div>
    </div>
  );
}

export function CardioRecommendations({ recommendations, draftExercises, onAdd, onHide, formatDate, styles }) {
  return (
    <section aria-labelledby="cardio-recommendations">
      <h3 id="cardio-recommendations" style={{ marginBottom: 12 }}>Cardio</h3>
      {recommendations.map(({ key, item, date, sessionId }) => {
        const added = hasCardioActivity(draftExercises, item);
        return (
          <article key={key} aria-label={item.exercise} style={{ ...styles.smallCard, ...styles.headerRow }}>
            <div style={{ lineHeight: 1.5, overflowWrap: "anywhere" }}>
              <strong>{item.exercise}</strong>
              <div style={cardioStyles.lastDate}>Last workout: {formatDate(date)}</div>
              <div>Recommended: {formatCardioSummary(item)}</div>
            </div>
            <div style={cardioStyles.actions}>
              <button
                type="button"
                style={{ ...(added ? styles.addedButton : styles.secondaryButton), minHeight: 44 }}
                disabled={added}
                onClick={() => onAdd(item)}
              >
                {added ? "Added to Current Workout" : "Use Recommendation"}
              </button>
              <button
                type="button"
                title="Delete suggestion"
                aria-label={`Delete suggestion for ${item.exercise}`}
                style={{ ...cardioStyles.arrow, color: "#b91c1c", flexShrink: 0 }}
                onClick={() => onHide(key, sessionId)}
              >
                <Trash2 size={18} aria-hidden="true" />
              </button>
            </div>
          </article>
        );
      })}
    </section>
  );
}

const weekDates = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

export const WeeklyCardio = memo(function WeeklyCardio({ sessions, styles }) {
  const [offset, setOffset] = useState(0);
  const [today, setToday] = useState(() => new Date());
  const { start, end, minutes } = getCardioWeek(sessions, today, offset);

  useEffect(() => {
    // A home screen app can stay open across a week boundary.
    const refresh = () => setToday(new Date());
    const midnight = new Date(today);
    midnight.setHours(24, 0, 0, 0);
    const timer = setTimeout(refresh, midnight - Date.now());
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [today]);

  return (
    <div style={cardioStyles.week}>
      <div aria-live="polite">
        <strong>
          {offset === 0 ? "Cardio this week" : "Weekly cardio"}:{" "}
          <span style={{ whiteSpace: "nowrap" }}>{minutes} min</span>
        </strong>
        <div style={cardioStyles.dates}>
          {weekDates.formatRange(new Date(`${start}T12:00:00`), new Date(`${end}T12:00:00`))}
        </div>
      </div>
      <div style={cardioStyles.arrows}>
        <button
          type="button"
          aria-label="Previous week"
          title="Previous week"
          style={cardioStyles.arrow}
          onClick={() => setOffset(offset - 1)}
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Next week"
          title="Next week"
          style={offset === 0 ? { ...cardioStyles.arrow, ...styles.disabledButton } : cardioStyles.arrow}
          disabled={offset === 0}
          onClick={() => setOffset(offset + 1)}
        >
          <ChevronRight size={20} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
});

const cardioStyles = {
  lastDate: { fontSize: 14, color: "#555" },
  actions: { display: "flex", gap: 8, maxWidth: "100%" },
  fields: { display: "grid", gap: 12, marginBottom: 12 },
  numbers: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(min(152px, 100%), 1fr))",
    gap: 12
  },
  lastWorkout: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
    lineHeight: 1.5,
    fontSize: 14,
    color: "#254264",
    background: "#edf4ff",
    borderRadius: 8,
    padding: 12
  },
  week: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    alignItems: "center",
    maxWidth: "100%",
    fontSize: 15,
    gap: 8,
    color: "#166534"
  },
  dates: { color: "#555", fontSize: 14, marginTop: 4 },
  arrows: { display: "flex", gap: 6 },
  arrow: {
    display: "grid",
    placeItems: "center",
    width: 44,
    height: 44,
    borderRadius: 8,
    border: "1px solid #ccc",
    background: "#fff",
    color: "#333",
    cursor: "pointer"
  }
};
