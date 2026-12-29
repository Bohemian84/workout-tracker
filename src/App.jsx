import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  browserLocalPersistence,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut
} from "firebase/auth";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db, firebaseConfigured, googleProvider } from "./firebase";
import { preserveInputPosition, preserveScrollPosition } from "./scrollPosition";
import WorkoutHistory from "./WorkoutHistory";
import { getLocalDateValue } from "./historyLogic";
import { CardioFields, CardioRecommendations, WeeklyCardio } from "./Cardio";
import {
  addCardioRecommendation,
  getCardioError,
  getCardioRecommendations,
  isCardio,
  latestCardioByActivity,
  newCardio,
  normalizeCardio,
  withCurrentActivityName
} from "./cardioLogic";
import WarmupSets, { WarmupSummary } from "./WarmupSets";
import { getWarmupError, normalizeWarmup, removePotentiationSets } from "./warmupLogic";
import {
  MIN_REPS,
  MAX_LOGGED_SETS,
  REP_RANGES,
  buildDeloadRecommendation,
  buildRecommendation,
  formatExerciseSummary,
  getExerciseSetError,
  getRepRange,
  getSetReps,
  isValidRepCount,
  isValidSetCount,
  isProgressionEligible,
  lastStrengthWorkout,
  matchesSuggestion,
  normalizeExerciseSets,
  normalizeRepRanges,
  orderRecommendationsByWorkout,
  safeNumber,
  updateExerciseSetCount
} from "./workoutLogic";

const STORAGE_KEY = "workout-tracker-v1";
const HIDDEN_RECOMMENDATIONS_KEY = "workout-tracker-hidden-recommendations-v1";
const DRAFT_SESSION_KEY = "workout-tracker-draft-session-v1";
const REP_RANGES_KEY = "workout-tracker-rep-ranges-v1";

const EXERCISES = [
  { name: "Bench Press", increment: 2.5 },
  { name: "Squat", increment: 5 },
  { name: "Deadlift", increment: 5 },
  { name: "Overhead Press", increment: 2.5 },
  { name: "Row", increment: 5 },
  { name: "Lat Pulldown", increment: 5 },
  { name: "Leg Press", increment: 10 },
  { name: "Romanian Deadlift", increment: 5 },
  { name: "Bulgarian Split Squat", increment: 5 },
  { name: "Shoulder Press", increment: 2.5 },
  { name: "Face Pull", increment: 5 },
  { name: "Custom Exercise", increment: 5 }
];

function parseLocalDate(dateString) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
  if (!match) return new Date(dateString);

  const [, year, month, day] = match;
  return new Date(Number(year), Number(month) - 1, Number(day));
}

function formatDate(dateString) {
  return parseLocalDate(dateString).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric"
  });
}

function getExerciseMeta(name) {
  return EXERCISES.find((e) => e.name === name) || { increment: 5 };
}

function getSessionTime(session) {
  return session.createdAt
    ? new Date(session.createdAt).getTime()
    : parseLocalDate(session.date).getTime();
}

function loadLocalSessions() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : [];
  } catch (err) {
    console.error("Failed to load saved data", err);
    return [];
  }
}

function loadHiddenRecommendations() {
  try {
    const saved = localStorage.getItem(HIDDEN_RECOMMENDATIONS_KEY);
    return saved ? JSON.parse(saved) : {};
  } catch (err) {
    console.error("Failed to load hidden recommendations", err);
    return {};
  }
}

function loadDraftSession() {
  try {
    const saved = localStorage.getItem(DRAFT_SESSION_KEY);
    if (!saved) return null;

    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed?.exercises)) return null;
    return parsed;
  } catch (err) {
    console.error("Failed to load current workout", err);
    return null;
  }
}

function getRepRangesStorageKey(uid) {
  return `${REP_RANGES_KEY}-${uid || "guest"}`;
}

function loadRepRanges(uid) {
  try {
    return normalizeRepRanges(JSON.parse(localStorage.getItem(getRepRangesStorageKey(uid)) || "{}"));
  } catch (err) {
    console.error("Failed to load rep ranges", err);
    return {};
  }
}

function mergeSessions(primarySessions, secondarySessions) {
  const seen = new Set();
  return [...primarySessions, ...secondarySessions].filter((session) => {
    if (!session?.id || seen.has(session.id)) return false;
    seen.add(session.id);
    return true;
  });
}

function getMigrationKey(uid) {
  return `${STORAGE_KEY}-cloud-migrated-${uid}`;
}

function RepRangeSelect({ exerciseName, value, onChange, disabled, style }) {
  return (
    <label style={{ ...styles.repRangeField, ...style }}>
      <span style={styles.label}>Progression Rep Range</span>
      <select
        style={styles.input}
        aria-label={`Progression rep range for ${exerciseName || "new exercise"}`}
        value={getRepRange(value).id}
        disabled={disabled || !exerciseName}
        onChange={(event) => onChange(exerciseName, event.target.value)}
      >
        {REP_RANGES.map((range) => (
          <option key={range.id} value={range.id}>
            {range.minimum}-{range.maximum} reps
          </option>
        ))}
      </select>
    </label>
  );
}

function getDraftError(item) {
  if (isCardio(item)) return getCardioError(item);
  return getExerciseSetError(item) || getWarmupError(item.warmup);
}

function SortableDraftExercise({
  item,
  repRange,
  onRepRangeChange,
  repRangeDisabled,
  onComplete,
  onEdit,
  onRemove,
  onUpdate
}) {
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging
  } = useSortable({ id: item.id });
  const cardio = isCardio(item);
  const setReps = cardio ? [] : getSetReps(item);
  const setError = getDraftError(item);

  return (
    <div
      ref={setNodeRef}
      style={{
        ...styles.listItem,
        ...(item.completed ? styles.completedListItem : {}),
        transform: CSS.Transform.toString(transform),
        transition,
        boxShadow: isDragging ? "0 8px 24px rgba(0,0,0,0.16)" : "none",
        opacity: isDragging ? 0.9 : 1,
        position: "relative",
        zIndex: isDragging ? 1 : "auto"
      }}
    >
      <div style={styles.draftItemToolbar}>
        <button
          ref={setActivatorNodeRef}
          type="button"
          style={styles.dragHandle}
          title="Drag to reorder"
          aria-label={`Drag ${item.exercise} to reorder`}
          {...attributes}
          {...listeners}
        >
          <span aria-hidden="true">⋮⋮</span>
        </button>
        <div style={styles.draftItemActions}>
          {item.completed && (
            <button
              type="button"
              style={styles.secondaryButton}
              onClick={() => onEdit(item.id)}
            >
              Edit
            </button>
          )}
          <button
            type="button"
            style={styles.deleteButton}
            onClick={() => onRemove(item.id)}
          >
            Remove
          </button>
        </div>
      </div>

      {item.completed ? (
        <div style={styles.completedExercise}>
          <div style={styles.completedExerciseHeading}>
            <strong style={styles.completedExerciseName}>{item.exercise}</strong>
            <span style={styles.completedBadge}>Completed</span>
          </div>
          <div style={styles.completedExerciseSummary}>
            {formatExerciseSummary(item)}
          </div>
          {!cardio && <WarmupSummary warmup={item.warmup} styles={styles} />}
        </div>
      ) : (
        <div style={styles.draftDetails}>
          {cardio ? (
            <CardioFields item={item} onChange={(changes) => onUpdate(item.id, changes)} styles={styles} />
          ) : (
            <>
              <label style={styles.label} htmlFor={`exercise-${item.id}`}>Exercise</label>
              <input
                id={`exercise-${item.id}`}
                style={styles.input}
                value={item.exercise}
                onChange={(e) => onUpdate(item.id, { exercise: e.target.value })}
              />

              {item.suggested && (
                <div style={styles.suggestionReference}>
                  {item.suggested.mode === "deload" ? "Deload target" : "Suggested"}: {formatExerciseSummary(item.suggested)}
                </div>
              )}

              <WarmupSets
                item={item}
                onChange={(warmup) => onUpdate(item.id, { warmup })}
                styles={styles}
              />
              {item.warmup?.enabled && <h4 style={styles.flushHeading}>Working Sets</h4>}
              <div style={styles.compactGrid}>
                <div>
                  <label style={styles.label} htmlFor={`sets-${item.id}`}>Actual Sets</label>
                  <input
                    id={`sets-${item.id}`}
                    style={isValidSetCount(item.sets) ? styles.input : { ...styles.input, ...styles.invalidInput }}
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max={MAX_LOGGED_SETS}
                    step="1"
                    aria-invalid={!isValidSetCount(item.sets)}
                    aria-describedby={setError ? `set-error-${item.id}` : undefined}
                    value={item.sets}
                    onChange={(e) => onUpdate(item.id, { sets: e.target.value })}
                  />
                </div>
                <div>
                  <label style={styles.label} htmlFor={`weight-${item.id}`}>Actual Weight</label>
                  <input
                    id={`weight-${item.id}`}
                    style={styles.input}
                    type="number"
                    inputMode="decimal"
                    step="0.5"
                    min="0"
                    value={item.weight}
                    onChange={(e) => onUpdate(item.id, { weight: e.target.value })}
                  />
                </div>
              </div>
              <div role="group" aria-label={`${item.exercise} actual reps`} style={styles.setRepGrid}>
                {setReps.map((repCount, index) => (
                  <div key={index}>
                    <label style={styles.label} htmlFor={`set-${item.id}-${index}`}>
                      Set {index + 1} Reps
                    </label>
                    <input
                      id={`set-${item.id}-${index}`}
                      style={isValidRepCount(repCount) ? styles.input : { ...styles.input, ...styles.invalidInput }}
                      type="number"
                      inputMode="numeric"
                      min="0"
                      step="1"
                      aria-invalid={!isValidRepCount(repCount)}
                      aria-describedby={setError ? `set-error-${item.id}` : undefined}
                      value={repCount ?? ""}
                      onChange={(event) => {
                        const next = [...setReps, ...(item.setReps || []).slice(setReps.length)];
                        next[index] = event.target.value;
                        onUpdate(item.id, { setReps: next });
                      }}
                    />
                  </div>
                ))}
              </div>
            </>
          )}
          <div
            id={`set-error-${item.id}`}
            style={{ ...styles.setFeedback, color: setError ? "#b91c1c" : "inherit" }}
            aria-live="polite"
          >
            {setError || `Will save: ${formatExerciseSummary(item)}`}
          </div>
          <div style={styles.buttonRow}>
            <button
              type="button"
              style={setError ? { ...styles.completeButton, ...styles.disabledButton } : styles.completeButton}
              onClick={() => onComplete(item.id)}
              disabled={Boolean(setError)}
            >
              Save Exercise
            </button>
          </div>
        </div>
      )}
      {!cardio && (
        <>
          <RepRangeSelect
            exerciseName={item.exercise.trim()}
            value={repRange}
            onChange={onRepRangeChange}
            disabled={repRangeDisabled}
          />
          <label style={styles.progressionControl}>
            <input
              type="checkbox"
              style={styles.progressionCheckbox}
              checked={item.useForProgression !== false}
              onChange={(event) =>
                onUpdate(item.id, { useForProgression: event.target.checked })
              }
            />
            <span>Use this exercise for future recommendations</span>
          </label>
        </>
      )}
    </div>
  );
}

export default function App() {
  const [initialDraft] = useState(loadDraftSession);
  const initialSessionMode = initialDraft?.workoutMode === "deload" ? "deload" : "normal";
  const [sessions, setSessions] = useState(loadLocalSessions);
  const [sessionName, setSessionName] = useState(initialDraft?.sessionName ?? null);
  const [sessionDate, setSessionDate] = useState(initialDraft?.date || getLocalDateValue());
  const [sessionMode, setSessionMode] = useState(initialSessionMode);

  const [exerciseType, setExerciseType] = useState("strength");
  const [cardio, setCardio] = useState(() => newCardio());
  const [exercise, setExercise] = useState("Bench Press");
  const [customExercise, setCustomExercise] = useState("");
  const [sets, setSets] = useState("3");
  const [reps, setReps] = useState(String(MIN_REPS));
  const [weight, setWeight] = useState("135");

  const [draftExercises, setDraftExercises] = useState(() =>
    (initialDraft?.exercises || []).map((item) => isCardio(item) ? withCurrentActivityName(item) : ({
      ...item,
      warmup: removePotentiationSets(item.warmup),
      setReps: Array.isArray(item.setReps) ? item.setReps : getSetReps(item),
      useForProgression:
        typeof item.useForProgression === "boolean"
          ? item.useForProgression
          : initialSessionMode !== "deload"
    }))
  );
  const [draftSaveError, setDraftSaveError] = useState("");
  const [hiddenRecommendations, setHiddenRecommendations] = useState(loadHiddenRecommendations);
  const [exerciseRepRanges, setExerciseRepRanges] = useState(() => loadRepRanges());
  const [showRecommendations, setShowRecommendations] = useState(true);
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(!firebaseConfigured);
  const [cloudReady, setCloudReady] = useState(false);
  const [syncStatus, setSyncStatus] = useState(firebaseConfigured ? "Checking sign-in..." : "Local-only mode");
  const [syncError, setSyncError] = useState("");
  const lastCloudDataJson = useRef("");
  const repRangeDisabled = !authReady || Boolean(user && !cloudReady);
  const formExerciseName = exercise === "Custom Exercise" ? customExercise.trim() : exercise;
  const addingCardio = exerciseType === "cardio";
  const formError = addingCardio ? getCardioError(cardio) : getExerciseSetError({ sets, reps });
  const showFormError = formError && (!addingCardio || cardio.minutes !== "");
  const recommendationsSectionRef = useRef(null);
  const dragSensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: {
        distance: 6
      }
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 150,
        tolerance: 5
      }
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates
    })
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
    } catch (err) {
      console.error("Failed to save data", err);
    }
  }, [sessions]);

  useEffect(() => {
    try {
      localStorage.setItem(HIDDEN_RECOMMENDATIONS_KEY, JSON.stringify(hiddenRecommendations));
    } catch (err) {
      console.error("Failed to save hidden recommendations", err);
    }
  }, [hiddenRecommendations]);

  useEffect(() => {
    try {
      localStorage.setItem(getRepRangesStorageKey(user?.uid), JSON.stringify(exerciseRepRanges));
    } catch (err) {
      console.error("Failed to save rep ranges", err);
      setSyncError("Could not save rep ranges on this device.");
    }
  }, [exerciseRepRanges, user?.uid]);

  useEffect(() => {
    try {
      if (draftExercises.length === 0) {
        localStorage.removeItem(DRAFT_SESSION_KEY);
        setDraftSaveError("");
        return;
      }

      localStorage.setItem(
        DRAFT_SESSION_KEY,
        JSON.stringify({
          sessionName,
          date: sessionDate,
          workoutMode: sessionMode,
          exercises: draftExercises,
          updatedAt: new Date().toISOString()
        })
      );
      setDraftSaveError("");
    } catch (err) {
      console.error("Failed to save current workout", err);
      setDraftSaveError("This current workout could not be saved on this device.");
    }
  }, [sessionName, sessionDate, sessionMode, draftExercises]);

  useEffect(() => {
    if (!auth) return undefined;

    setPersistence(auth, browserLocalPersistence).catch((err) => {
      console.error("Failed to set auth persistence", err);
      setSyncError("This browser may not keep you signed in between visits.");
    });

    return onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setExerciseRepRanges(loadRepRanges(currentUser?.uid));
      setAuthReady(true);
      setCloudReady(false);
      setSyncError("");
      setSyncStatus(currentUser ? "Loading cloud history..." : "Signed out. Saving on this device only.");
    });
  }, []);

  useEffect(() => {
    if (!user || !db) return undefined;

    const historyRef = doc(db, "users", user.uid, "workoutData", "history");

    return onSnapshot(
      historyRef,
      async (snapshot) => {
        const remoteSessions = Array.isArray(snapshot.data()?.sessions) ? snapshot.data().sessions : [];
        const remoteHiddenRecommendations =
          snapshot.data()?.hiddenRecommendations && typeof snapshot.data().hiddenRecommendations === "object"
            ? snapshot.data().hiddenRecommendations
            : {};
        const localSessions = loadLocalSessions();
        const localHiddenRecommendations = loadHiddenRecommendations();
        const migrationKey = getMigrationKey(user.uid);
        const alreadyMigrated = localStorage.getItem(migrationKey) === "true";
        const mergedSessions = alreadyMigrated ? remoteSessions : mergeSessions(remoteSessions, localSessions);
        const mergedHiddenRecommendations = alreadyMigrated
          ? remoteHiddenRecommendations
          : { ...remoteHiddenRecommendations, ...localHiddenRecommendations };
        const remoteRepRanges = normalizeRepRanges(snapshot.data()?.exerciseRepRanges);
        const mergedRepRanges = snapshot.data()?.exerciseRepRanges !== undefined
          ? remoteRepRanges
          : {
              ...(!alreadyMigrated ? loadRepRanges() : {}),
              ...loadRepRanges(user.uid)
            };
        const hasLocalSessionsToUpload = !alreadyMigrated && mergedSessions.length > remoteSessions.length;
        const hasHiddenRecommendationsToUpload =
          !alreadyMigrated &&
          JSON.stringify(mergedHiddenRecommendations) !== JSON.stringify(remoteHiddenRecommendations);
        const hasRepRangesToUpload =
          JSON.stringify(mergedRepRanges) !== JSON.stringify(remoteRepRanges);
        const hasLocalDataToUpload =
          hasLocalSessionsToUpload || hasHiddenRecommendationsToUpload || hasRepRangesToUpload;

        lastCloudDataJson.current = JSON.stringify({
          sessions: mergedSessions,
          hiddenRecommendations: mergedHiddenRecommendations,
          exerciseRepRanges: mergedRepRanges
        });
        setSessions(mergedSessions);
        setHiddenRecommendations(mergedHiddenRecommendations);
        setExerciseRepRanges(mergedRepRanges);
        setCloudReady(true);
        setSyncStatus(hasLocalDataToUpload ? "Uploading local history..." : "Cloud history loaded.");

        if (hasLocalDataToUpload) {
          try {
            await setDoc(
              historyRef,
              {
                sessions: mergedSessions,
                hiddenRecommendations: mergedHiddenRecommendations,
                exerciseRepRanges: mergedRepRanges,
                updatedAt: serverTimestamp()
              },
              { mergeFields: ["sessions", "hiddenRecommendations", "exerciseRepRanges", "updatedAt"] }
            );
            lastCloudDataJson.current = JSON.stringify({
              sessions: mergedSessions,
              hiddenRecommendations: mergedHiddenRecommendations,
              exerciseRepRanges: mergedRepRanges
            });
            localStorage.setItem(migrationKey, "true");
            setSyncStatus("Local history added to your account.");
          } catch (err) {
            console.error("Failed to upload local history", err);
            setSyncError("Could not upload local history. Your device copy is still saved.");
          }
        } else {
          localStorage.setItem(migrationKey, "true");
        }
      },
      (err) => {
        console.error("Failed to sync cloud history", err);
        setCloudReady(false);
        setSyncError("Could not load cloud history. Changes are still saved on this device.");
      }
    );
  }, [user]);

  useEffect(() => {
    if (!user || !db || !cloudReady) return;

    const cloudDataJson = JSON.stringify({ sessions, hiddenRecommendations, exerciseRepRanges });
    if (cloudDataJson === lastCloudDataJson.current) return;

    const saveCloudHistory = async () => {
      try {
        await setDoc(
          doc(db, "users", user.uid, "workoutData", "history"),
          {
            sessions,
            hiddenRecommendations,
            exerciseRepRanges,
            updatedAt: serverTimestamp()
          },
          { mergeFields: ["sessions", "hiddenRecommendations", "exerciseRepRanges", "updatedAt"] }
        );
        lastCloudDataJson.current = cloudDataJson;
        setSyncStatus("Cloud history saved.");
        setSyncError("");
      } catch (err) {
        console.error("Failed to save cloud history", err);
        setSyncError("Could not save to cloud. Your device copy is still saved.");
      }
    };

    saveCloudHistory();
  }, [sessions, hiddenRecommendations, exerciseRepRanges, user, cloudReady]);

  const sortedSessions = useMemo(() => {
    return sessions.map((session) => ({
      ...session,
      exercises: session.exercises.map(withCurrentActivityName)
    })).sort((a, b) => {
      const dateDiff = parseLocalDate(b.date) - parseLocalDate(a.date);
      return dateDiff || getSessionTime(b) - getSessionTime(a);
    });
  }, [sessions]);

  const latestCardio = useMemo(() => latestCardioByActivity(sortedSessions), [sortedSessions]);
  const cardioRecommendations = useMemo(
    () => getCardioRecommendations(latestCardio, hiddenRecommendations),
    [latestCardio, hiddenRecommendations]
  );
  const showCardioRecommendations = showRecommendations && cardioRecommendations.length > 0;

  const latestByExercise = useMemo(() => {
    const map = {};

    for (const session of sortedSessions) {
      for (const item of session.exercises) {
        if (!isProgressionEligible(session, item)) continue;

        if (!map[item.exercise]) {
          map[item.exercise] = {
            ...item,
            date: session.date,
            sessionName: session.sessionName,
            sessionId: session.id,
            workoutMode: session.workoutMode || "normal"
          };
        }
      }
    }

    return map;
  }, [sortedSessions]);

  const recommendations = useMemo(() => {
    return Object.values(latestByExercise)
      .map((entry) => {
        const increment = getExerciseMeta(entry.exercise).increment;
        const repRange = getRepRange(exerciseRepRanges[entry.exercise]).id;
        const normalRecommendation = buildRecommendation(entry, increment, repRange);
        const deloadRecommendation = buildDeloadRecommendation(entry, increment, repRange);

        return {
          exercise: entry.exercise,
          repRange,
          date: entry.date,
          sessionName: entry.sessionName,
          sessionId: entry.sessionId,
          baseline: {
            sets: entry.sets,
            reps: entry.reps,
            setReps: getSetReps(entry),
            weight: entry.weight
          },
          recommendation:
            sessionMode === "deload" ? deloadRecommendation : normalRecommendation
        };
      })
      .filter((item) => hiddenRecommendations[item.exercise] !== item.sessionId)
      .sort((a, b) => a.exercise.localeCompare(b.exercise));
  }, [hiddenRecommendations, latestByExercise, sessionMode, exerciseRepRanges]);

  const hasHiddenRecommendations = useMemo(() => {
    return latestCardio.size > cardioRecommendations.length || Object.values(latestByExercise).some(
      (entry) => hiddenRecommendations[entry.exercise] === entry.sessionId
    );
  }, [hiddenRecommendations, latestByExercise, latestCardio, cardioRecommendations]);

  const draftExerciseNames = useMemo(
    () => new Set(draftExercises.filter((item) => !isCardio(item)).map((item) => item.exercise)),
    [draftExercises]
  );

  const remainingRecommendationCount = useMemo(
    () => recommendations.filter((item) => !draftExerciseNames.has(item.exercise)).length,
    [draftExerciseNames, recommendations]
  );

  const completedExerciseCount = useMemo(
    () => draftExercises.filter((item) => item.completed).length,
    [draftExercises]
  );
  const cannotSaveSession = draftExercises.length === 0 || draftExercises.some(getDraftError);
  const cardioOnly = draftExercises.length > 0 && draftExercises.every(isCardio);
  const defaultSessionName = sessionMode === "deload" ? "Deload Session"
    : cardioOnly ? "Cardio Session" : "Gym Session";
  const completionSummary = `${completedExerciseCount} of ${draftExercises.length} ${
    draftExercises.length === 1 ? "exercise" : "exercises"
  } completed`;

  function getRecommendationForMode(exerciseName, mode) {
    const entry = latestByExercise[exerciseName];
    if (!entry) return null;

    const increment = getExerciseMeta(exerciseName).increment;
    const repRange = getRepRange(exerciseRepRanges[exerciseName]).id;
    return mode === "deload"
      ? buildDeloadRecommendation(entry, increment, repRange)
      : buildRecommendation(entry, increment, repRange);
  }

  function changeExerciseRepRange(exerciseName, repRange) {
    if (!exerciseName.trim() || repRangeDisabled) return;

    // Preferences affect future suggestions, never numbers already entered in a workout.
    setExerciseRepRanges((current) => ({
      ...current,
      [exerciseName.trim()]: getRepRange(repRange).id
    }));
  }

  function changeSessionMode(nextMode) {
    if (nextMode === sessionMode) return;

    setDraftExercises((currentExercises) =>
      currentExercises.map((item) => {
        if (isCardio(item)) return item;
        const nextRecommendation = getRecommendationForMode(item.exercise, nextMode);
        const shouldUpdateTarget =
          !item.completed && nextRecommendation && matchesSuggestion(item);

        return {
          ...item,
          ...(shouldUpdateTarget
            ? {
                ...nextRecommendation,
                setReps: getSetReps(nextRecommendation),
                suggested: {
                  ...nextRecommendation,
                  mode: nextMode
                }
              }
            : {}),
          useForProgression: nextMode !== "deload"
        };
      })
    );

    setSessionMode(nextMode);
    setSessionName((currentName) => {
      if (nextMode === "deload" && ["Gym Session", "Recommended Session"].includes(currentName)) {
        return "Deload Session";
      }
      if (nextMode === "normal" && currentName === "Deload Session") {
        return null;
      }
      return currentName;
    });
  }

  function resetExerciseForm() {
    if (addingCardio) setCardio(newCardio(cardio.activity));
    else resetStrengthForm();
  }

  function resetStrengthForm() {
    setExercise("Bench Press");
    setCustomExercise("");
    setSets("3");
    setReps(String(MIN_REPS));
    setWeight("135");
  }

  function addExerciseToDraft() {
    if (formError || (!addingCardio && !formExerciseName)) return;
    const item = addingCardio ? normalizeCardio(cardio) : {
      exercise: formExerciseName,
      ...normalizeExerciseSets({ sets, reps }),
      weight: Math.max(0, safeNumber(weight, 0)),
      useForProgression: sessionMode !== "deload"
    };
    setDraftExercises((prev) => [...prev, { id: crypto.randomUUID(), ...item }]);
    resetExerciseForm();
  }

  function removeDraftExercise(id) {
    setDraftExercises((prev) => prev.filter((item) => item.id !== id));
  }

  function updateDraftExercise(id, changes) {
    setDraftExercises((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        return "sets" in changes
          ? updateExerciseSetCount(item, changes.sets)
          : { ...item, ...changes };
      })
    );
  }

  function reorderDraftExercises({ active, over }) {
    if (!over || active.id === over.id) return;

    setDraftExercises((currentExercises) => {
      const oldIndex = currentExercises.findIndex((item) => item.id === active.id);
      const newIndex = currentExercises.findIndex((item) => item.id === over.id);

      if (oldIndex === -1 || newIndex === -1) return currentExercises;
      return arrayMove(currentExercises, oldIndex, newIndex);
    });
  }

  function normalizeDraftExercise(item) {
    if (isCardio(item)) return { id: item.id, ...normalizeCardio(item) };
    return {
      id: item.id,
      exercise: item.exercise.trim() || "Exercise",
      ...normalizeExerciseSets(item),
      warmup: normalizeWarmup(item.warmup),
      weight: Math.max(0, safeNumber(item.weight, 0)),
      repRange: getRepRange(exerciseRepRanges[item.exercise.trim()]).id,
      useForProgression:
        typeof item.useForProgression === "boolean"
          ? item.useForProgression
          : sessionMode !== "deload"
    };
  }

  function completeDraftExercise(id) {
    setDraftExercises((currentExercises) =>
      currentExercises.map((item) => {
        if (item.id !== id || getDraftError(item)) return item;

        return {
          ...item,
          ...normalizeDraftExercise(item),
          completed: true
        };
      })
    );
  }

  function editDraftExercise(id) {
    setDraftExercises((currentExercises) =>
      currentExercises.map((item) =>
        item.id === id ? { ...item, completed: false } : item
      )
    );
  }

  function saveSession() {
    if (cannotSaveSession) return;

    const newSession = {
      id: crypto.randomUUID(),
      sessionName: sessionName?.trim() || defaultSessionName,
      date: sessionDate,
      workoutMode: sessionMode,
      createdAt: new Date().toISOString(),
      exercises: draftExercises.map(normalizeDraftExercise)
    };

    setSessions((prev) => [newSession, ...prev]);
    setDraftExercises([]);
    setSessionName(null);
    setSessionDate(getLocalDateValue());
    setSessionMode("normal");
    setExerciseType("strength");
    setCardio(newCardio(cardio.activity));
    resetStrengthForm();
  }

  const deleteSession = useCallback((id) => {
    setSessions((prev) => prev.filter((session) => session.id !== id));
  }, []);

  function hideRecommendation(key, sessionId) {
    setHiddenRecommendations((prev) => ({
      ...prev,
      [key]: sessionId
    }));
  }

  function restoreHiddenRecommendations() {
    setHiddenRecommendations({});
  }

  function preserveRecommendationsPosition(update) {
    preserveScrollPosition(recommendationsSectionRef.current, update);
  }

  function useCardioRecommendation(item) {
    preserveRecommendationsPosition(() => {
      const id = crypto.randomUUID();
      setDraftExercises((prev) => addCardioRecommendation(prev, item, id));
    });
  }

  function addRecommendationToDraft(item) {
    preserveRecommendationsPosition(() => {
      setDraftExercises((prev) => {
        const alreadyExists = prev.some((exercise) => !isCardio(exercise) && exercise.exercise === item.exercise);
        if (alreadyExists) return prev;

        return [
          ...prev,
          {
            id: crypto.randomUUID(),
            exercise: item.exercise,
            sets: item.recommendation.sets,
            reps: item.recommendation.reps,
            setReps: getSetReps(item.recommendation),
            weight: item.recommendation.weight,
            useForProgression: sessionMode !== "deload",
            suggested: {
              sets: item.recommendation.sets,
              reps: item.recommendation.reps,
              setReps: getSetReps(item.recommendation),
              weight: item.recommendation.weight,
              mode: sessionMode
            }
          }
        ];
      });
    });
  }

  function useAllRecommendations() {
    preserveRecommendationsPosition(() => {
      setDraftExercises((prev) => {
        const additions = orderRecommendationsByWorkout(
          recommendations,
          lastStrengthWorkout(sortedSessions)
        )
          .filter((item) => !draftExerciseNames.has(item.exercise))
          .map((item) => ({
            id: crypto.randomUUID(),
            exercise: item.exercise,
            sets: item.recommendation.sets,
            reps: item.recommendation.reps,
            setReps: getSetReps(item.recommendation),
            weight: item.recommendation.weight,
            useForProgression: sessionMode !== "deload",
            suggested: {
              sets: item.recommendation.sets,
              reps: item.recommendation.reps,
              setReps: getSetReps(item.recommendation),
              weight: item.recommendation.weight,
              mode: sessionMode
            }
          }));

        return [...prev, ...additions];
      });

      setSessionName((name) => name ?? (sessionMode === "deload" ? "Deload Session" : "Recommended Session"));
      setSessionDate(getLocalDateValue());
    });
  }

  async function signInWithGoogle() {
    if (!auth) return;

    try {
      setSyncError("");
      setSyncStatus("Opening Google sign-in...");
      await setPersistence(auth, browserLocalPersistence);
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      console.error("Failed to sign in", err);
      setSyncStatus("Signed out. Saving on this device only.");
      setSyncError("Google sign-in did not finish. Try again when you are ready.");
    }
  }

  async function signOutOfGoogle() {
    if (!auth) return;

    try {
      await signOut(auth);
      setCloudReady(false);
    } catch (err) {
      console.error("Failed to sign out", err);
      setSyncError("Could not sign out. Please try again.");
    }
  }

  const exportData = useCallback(() => {
    const blob = new Blob([JSON.stringify({ version: 5, sessions, exerciseRepRanges }, null, 2)], {
      type: "application/json"
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "workout-sessions.json";
    a.click();
    URL.revokeObjectURL(url);
  }, [sessions, exerciseRepRanges]);

  const importData = useCallback((event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(String(e.target?.result || "[]"));
        if (Array.isArray(parsed)) {
          setSessions(parsed);
        } else if (Array.isArray(parsed?.sessions)) {
          setSessions(parsed.sessions);
          setExerciseRepRanges(normalizeRepRanges(parsed.exerciseRepRanges));
        }
      } catch (err) {
        console.error("Invalid import file", err);
      }
    };
    reader.readAsText(file);
  }, []);

  const useAllButton = recommendations.length > 0 && (
    <button
      style={remainingRecommendationCount ? styles.button : styles.addedButton}
      onClick={useAllRecommendations}
      disabled={remainingRecommendationCount === 0}
    >
      {remainingRecommendationCount === 0
        ? "All Recommendations Added"
        : sessionMode === "deload"
        ? `Use All Deload Targets (${remainingRecommendationCount})`
        : `Use All Recommendations (${remainingRecommendationCount})`}
    </button>
  );

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        <h1 style={styles.title}>Workout Tracker</h1>

        <div style={styles.section}>
          <div style={styles.headerRow}>
            <div>
              <h2>Account</h2>
              {user ? (
                <p style={styles.statusText}>
                  Signed in as {user.displayName || user.email}. {syncStatus}
                </p>
              ) : (
                <p style={styles.statusText}>
                  {firebaseConfigured
                    ? "Sign in with Google to sync workout history between devices."
                    : "Firebase is not configured yet. History is saved on this device only."}
                </p>
              )}
              {syncError && <p style={styles.errorText}>{syncError}</p>}
            </div>
            {firebaseConfigured && (
              user ? (
                <button style={styles.secondaryButton} onClick={signOutOfGoogle}>
                  Sign Out
                </button>
              ) : (
                <button style={styles.button} onClick={signInWithGoogle} disabled={!authReady}>
                  Sign In with Google
                </button>
              )
            )}
          </div>
        </div>

        <div style={styles.section} onChangeCapture={(event) => preserveInputPosition(event.target)}>
          <div style={{ ...styles.headerRow, marginBottom: 16 }}>
            <h2 style={styles.flushHeading}>Log Session</h2>
            <WeeklyCardio sessions={sortedSessions} styles={styles} />
          </div>

          <div style={styles.modeField}>
            <label style={styles.label}>Workout Mode</label>
            <div style={styles.segmentedControl} role="group" aria-label="Workout mode">
              <button
                type="button"
                aria-pressed={sessionMode === "normal"}
                style={
                  sessionMode === "normal"
                    ? styles.activeNormalSegment
                    : styles.inactiveSegment
                }
                onClick={() => changeSessionMode("normal")}
              >
                Normal
              </button>
              <button
                type="button"
                aria-pressed={sessionMode === "deload"}
                style={
                  sessionMode === "deload"
                    ? styles.activeDeloadSegment
                    : styles.inactiveSegment
                }
                onClick={() => changeSessionMode("deload")}
              >
                Deload
              </button>
            </div>
            {sessionMode === "deload" && (
              <p style={styles.deloadNotice}>
                Deload targets use your last progression workout and are excluded from future
                recommendations unless you opt an exercise back in.
              </p>
            )}
          </div>

          <div style={styles.grid}>
            <div>
              <label style={styles.label} htmlFor="session-name">Session Name</label>
              <input
                id="session-name"
                style={styles.input}
                value={sessionName ?? defaultSessionName}
                onChange={(e) => setSessionName(e.target.value)}
              />
            </div>

            <div>
              <label style={styles.label} htmlFor="session-date">Date</label>
              <input
                id="session-date"
                style={styles.input}
                type="date"
                value={sessionDate}
                onChange={(e) => setSessionDate(e.target.value)}
              />
            </div>
          </div>

          <div style={styles.card}>
            <h3>Add Exercise</h3>

            <div style={{ ...styles.segmentedControl, marginBottom: 16 }} role="group" aria-label="Exercise type">
              <button
                type="button"
                aria-pressed={!addingCardio}
                style={addingCardio ? styles.inactiveSegment : styles.activeNormalSegment}
                onClick={() => setExerciseType("strength")}
              >
                Strength
              </button>
              <button
                type="button"
                aria-pressed={addingCardio}
                style={addingCardio ? styles.activeNormalSegment : styles.inactiveSegment}
                onClick={() => setExerciseType("cardio")}
              >
                Cardio
              </button>
            </div>

            {addingCardio ? (
              <CardioFields
                item={cardio}
                onChange={setCardio}
                latest={latestCardio}
                formatDate={formatDate}
                styles={styles}
              />
            ) : (
              <div style={styles.grid}>
                <div>
                  <label style={styles.label} htmlFor="new-exercise">Exercise</label>
                  <select
                    id="new-exercise"
                    style={styles.input}
                    value={exercise}
                    onChange={(e) => setExercise(e.target.value)}
                  >
                    {EXERCISES.map((item) => (
                      <option key={item.name} value={item.name}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </div>

                {exercise === "Custom Exercise" && (
                  <div>
                    <label style={styles.label} htmlFor="new-exercise-name">Custom Exercise Name</label>
                    <input
                      id="new-exercise-name"
                      style={styles.input}
                      value={customExercise}
                      onChange={(e) => setCustomExercise(e.target.value)}
                    />
                  </div>
                )}

                <RepRangeSelect
                  exerciseName={formExerciseName}
                  value={exerciseRepRanges[formExerciseName]}
                  onChange={changeExerciseRepRange}
                  disabled={repRangeDisabled}
                  style={{ marginBlock: 0, maxWidth: "none" }}
                />

                <div>
                  <label style={styles.label} htmlFor="new-exercise-sets">Sets</label>
                  <input
                    id="new-exercise-sets"
                    style={isValidSetCount(sets) ? styles.input : { ...styles.input, ...styles.invalidInput }}
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max={MAX_LOGGED_SETS}
                    step="1"
                    aria-invalid={!isValidSetCount(sets)}
                    value={sets}
                    onChange={(e) => setSets(e.target.value)}
                  />
                </div>

                <div>
                  <label style={styles.label} htmlFor="new-exercise-reps">Reps per Set</label>
                  <input
                    id="new-exercise-reps"
                    style={isValidRepCount(reps) ? styles.input : { ...styles.input, ...styles.invalidInput }}
                    type="number"
                    inputMode="numeric"
                    min="0"
                    step="1"
                    aria-invalid={!isValidRepCount(reps)}
                    value={reps}
                    onChange={(e) => setReps(e.target.value)}
                  />
                </div>

                <div>
                  <label style={styles.label} htmlFor="new-exercise-weight">Weight</label>
                  <input
                    id="new-exercise-weight"
                    style={styles.input}
                    type="number"
                    inputMode="decimal"
                    step="0.5"
                    min="0"
                    value={weight}
                    onChange={(e) => setWeight(e.target.value)}
                  />
                </div>
              </div>
            )}

            {showFormError && (
              <p style={styles.errorText} role="alert">{formError}</p>
            )}
            <div style={styles.buttonRow}>
              <button
                style={formError ? { ...styles.button, ...styles.disabledButton } : styles.button}
                onClick={addExerciseToDraft}
                disabled={Boolean(formError)}
              >
                Add Exercise
              </button>
              <button style={styles.secondaryButton} onClick={resetExerciseForm}>
                Reset
              </button>
            </div>
          </div>

          <div id="current-session" style={{ ...styles.card, scrollMarginTop: 20 }}>
            <div style={styles.currentSessionHeading}>
              <h3 style={styles.flushHeading}>Current Session</h3>
              {sessionMode === "deload" && <span style={styles.deloadBadge}>Deload</span>}
            </div>

            {draftExercises.length > 0 && (
              <>
                <p
                  aria-live="polite"
                  style={draftSaveError ? styles.errorText : styles.draftStatus}
                >
                  {draftSaveError || "Current workout saved on this device"}
                </p>
                <div style={styles.completionStatus} aria-live="polite">
                  <strong>{completionSummary}</strong>
                  <progress
                    style={styles.completionProgress}
                    max={draftExercises.length}
                    value={completedExerciseCount}
                    aria-label={completionSummary}
                  />
                </div>
              </>
            )}

            {draftExercises.length === 0 ? (
              <p>No exercises added yet.</p>
            ) : (
              <DndContext
                sensors={dragSensors}
                collisionDetection={closestCenter}
                onDragEnd={reorderDraftExercises}
              >
                <SortableContext
                  items={draftExercises.map((item) => item.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {draftExercises.map((item) => (
                    <SortableDraftExercise
                      key={item.id}
                      item={item}
                      repRange={exerciseRepRanges[item.exercise.trim()]}
                      onRepRangeChange={changeExerciseRepRange}
                      repRangeDisabled={repRangeDisabled}
                      onComplete={completeDraftExercise}
                      onEdit={editDraftExercise}
                      onRemove={removeDraftExercise}
                      onUpdate={updateDraftExercise}
                    />
                  ))}
                </SortableContext>
              </DndContext>
            )}

            <div style={styles.buttonRow}>
              <button
                style={cannotSaveSession
                  ? { ...styles.button, ...styles.disabledButton } : styles.button}
                onClick={saveSession}
                disabled={cannotSaveSession}
              >
                Save Full Session
              </button>
            </div>
          </div>
        </div>

        <div ref={recommendationsSectionRef} style={styles.section}>
          <div style={styles.headerRow}>
            <div style={styles.currentSessionHeading}>
              <h2 style={styles.flushHeading}>Recommendations</h2>
              {!showCardioRecommendations && sessionMode === "deload" && <span style={styles.deloadBadge}>Deload</span>}
            </div>
            <div style={styles.buttonRow}>
              <button style={styles.secondaryButton} onClick={() => setShowRecommendations((show) => !show)}>
                {showRecommendations ? "Minimize" : "Show"}
              </button>
              {hasHiddenRecommendations && (
                <button style={styles.secondaryButton} onClick={restoreHiddenRecommendations}>
                  Restore Deleted Suggestions
                </button>
              )}
              {!showCardioRecommendations && useAllButton}
            </div>
          </div>

          {showCardioRecommendations && (
            <CardioRecommendations
              recommendations={cardioRecommendations}
              draftExercises={draftExercises}
              onAdd={useCardioRecommendation}
              onHide={hideRecommendation}
              formatDate={formatDate}
              styles={styles}
            />
          )}
          {showCardioRecommendations && recommendations.length > 0 && (
            <div style={{ ...styles.headerRow, marginTop: 20 }}>
              <div style={styles.currentSessionHeading}>
                <h3 style={styles.flushHeading}>Strength</h3>
                {sessionMode === "deload" && <span style={styles.deloadBadge}>Deload</span>}
              </div>
              {useAllButton}
            </div>
          )}
          {showRecommendations && (
            recommendations.length === 0 && !showCardioRecommendations ? (
              <p>
                {hasHiddenRecommendations
                  ? "No active suggestions. Restore deleted suggestions to see hidden ones again."
                  : "No saved cardio or strength recommendations yet."}
              </p>
            ) : (
              recommendations.map((item) => (
                <div key={item.exercise} style={styles.card}>
                  <strong>{item.exercise}</strong>
                  <RepRangeSelect
                    exerciseName={item.exercise}
                    value={item.repRange}
                    onChange={changeExerciseRepRange}
                    disabled={repRangeDisabled}
                  />
                  <div style={{ marginTop: 8 }}>
                    Last progression workout: {formatDate(item.date)}
                  </div>
                  <div>From session: {item.sessionName}</div>
                  {sessionMode === "deload" && (
                    <div>
                      Based on: {formatExerciseSummary(item.baseline)}
                    </div>
                  )}
                  <div style={{ marginTop: 8 }}>
                    {sessionMode === "deload" ? "Deload target" : "Recommended"}:{" "}
                    {formatExerciseSummary(item.recommendation)}
                  </div>
                  <div style={styles.buttonRow}>
                    <button
                      style={
                        draftExerciseNames.has(item.exercise)
                          ? styles.addedButton
                          : styles.secondaryButton
                      }
                      onClick={() => addRecommendationToDraft(item)}
                      disabled={draftExerciseNames.has(item.exercise)}
                    >
                      {draftExerciseNames.has(item.exercise)
                        ? "Added to Current Workout"
                        : sessionMode === "deload"
                        ? "Use Deload Target"
                        : "Use Recommendation"}
                    </button>
                    <button style={styles.deleteButton} onClick={() => hideRecommendation(item.exercise, item.sessionId)}>
                      Delete Suggestion
                    </button>
                  </div>
                </div>
              ))
            )
          )}
        </div>

        <WorkoutHistory
          sessions={sortedSessions}
          onDelete={deleteSession}
          onExport={exportData}
          onImport={importData}
          formatDate={formatDate}
          styles={styles}
        />
      </div>
    </div>
  );
}

const styles = {
  page: {
    background: "#f4f6f8",
    minHeight: "100vh",
    padding: 20,
    fontFamily: "Arial, sans-serif"
  },
  container: {
    maxWidth: 900,
    margin: "0 auto"
  },
  title: {
    marginBottom: 8
  },
  statusText: {
    color: "#555",
    marginTop: 6,
    marginBottom: 0
  },
  errorText: {
    color: "#b91c1c",
    marginTop: 8,
    marginBottom: 0
  },
  draftStatus: {
    color: "#166534",
    marginTop: 6,
    marginBottom: 14,
    fontWeight: 600
  },
  section: {
    background: "#fff",
    borderRadius: 12,
    padding: 20,
    marginBottom: 20,
    boxShadow: "0 1px 4px rgba(0,0,0,0.08)"
  },
  card: {
    border: "1px solid #ddd",
    borderRadius: 10,
    padding: 16,
    marginTop: 16,
    background: "#fafafa"
  },
  smallCard: {
    border: "1px solid #e3e3e3",
    borderRadius: 8,
    padding: 12,
    background: "#fff",
    marginBottom: 8
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))",
    gap: 12
  },
  repRangeField: {
    display: "block",
    maxWidth: 260,
    width: "100%",
    marginBlock: 12
  },
  rangeSummary: {
    marginTop: 6,
    color: "#555",
    fontSize: 14
  },
  label: {
    display: "block",
    marginBottom: 6,
    fontWeight: 600
  },
  modeField: {
    marginBottom: 16
  },
  segmentedControl: {
    display: "inline-grid",
    gridTemplateColumns: "repeat(2, minmax(100px, 1fr))",
    border: "1px solid #aeb5bd",
    borderRadius: 8,
    overflow: "hidden"
  },
  inactiveSegment: {
    minHeight: 44,
    padding: "8px 16px",
    border: "none",
    background: "#fff",
    color: "#333",
    cursor: "pointer"
  },
  activeNormalSegment: {
    minHeight: 44,
    padding: "8px 16px",
    border: "none",
    background: "#2563eb",
    color: "#fff",
    fontWeight: 700,
    cursor: "pointer"
  },
  activeDeloadSegment: {
    minHeight: 44,
    padding: "8px 16px",
    border: "none",
    background: "#167547",
    color: "#fff",
    fontWeight: 700,
    cursor: "pointer"
  },
  deloadNotice: {
    maxWidth: 680,
    marginTop: 10,
    marginBottom: 0,
    padding: "10px 12px",
    borderLeft: "4px solid #167547",
    background: "#f1f8f3",
    color: "#28543a"
  },
  input: {
    width: "100%",
    // Keep iPhone focus zoom from moving the form when the keyboard opens.
    fontSize: 16,
    fontFamily: "inherit",
    lineHeight: 1.25,
    minHeight: 44,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "#ccc",
    boxSizing: "border-box"
  },
  invalidInput: {
    borderColor: "#b91c1c"
  },
  disabledButton: {
    opacity: 0.55,
    cursor: "not-allowed"
  },
  buttonRow: {
    display: "flex",
    gap: 10,
    flexWrap: "wrap",
    marginTop: 12
  },
  button: {
    padding: "10px 14px",
    borderRadius: 8,
    border: "none",
    background: "#2563eb",
    color: "#fff",
    cursor: "pointer"
  },
  secondaryButton: {
    padding: "10px 14px",
    borderRadius: 8,
    border: "1px solid #ccc",
    background: "#fff",
    cursor: "pointer"
  },
  completeButton: {
    padding: "10px 14px",
    borderRadius: 8,
    border: "none",
    background: "#167547",
    color: "#fff",
    cursor: "pointer"
  },
  addedButton: {
    padding: "10px 14px",
    borderRadius: 8,
    border: "1px solid #86b893",
    background: "#eef8f0",
    color: "#166534",
    cursor: "default"
  },
  deleteButton: {
    padding: "8px 12px",
    borderRadius: 8,
    border: "1px solid #d33",
    background: "#fff",
    color: "#d33",
    cursor: "pointer"
  },
  uploadLabel: {
    padding: "10px 14px",
    borderRadius: 8,
    border: "1px solid #ccc",
    background: "#fff",
    cursor: "pointer",
    display: "inline-block"
  },
  listItem: {
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "#e3e3e3",
    borderRadius: 8,
    padding: 12,
    background: "#fff",
    marginBottom: 10
  },
  currentSessionHeading: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    flexWrap: "wrap"
  },
  flushHeading: {
    margin: 0
  },
  deloadBadge: {
    display: "inline-flex",
    alignItems: "center",
    minHeight: 26,
    padding: "2px 8px",
    borderRadius: 8,
    background: "#dff3e5",
    color: "#166534",
    fontSize: 13,
    fontWeight: 700
  },
  completedListItem: {
    borderColor: "#86b893",
    background: "#f5fbf6"
  },
  draftItemToolbar: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
    marginBottom: 10
  },
  draftItemActions: {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 8,
    flexWrap: "wrap"
  },
  dragHandle: {
    width: 44,
    height: 44,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    border: "1px solid #bbb",
    background: "#fff",
    color: "#444",
    cursor: "grab",
    fontSize: 22,
    lineHeight: 1,
    touchAction: "none",
    userSelect: "none"
  },
  draftDetails: {
    width: "100%"
  },
  progressionControl: {
    display: "flex",
    alignItems: "center",
    gap: 9,
    marginTop: 14,
    paddingTop: 12,
    borderTop: "1px solid #e3e3e3",
    fontWeight: 600,
    cursor: "pointer"
  },
  progressionCheckbox: {
    width: 20,
    height: 20,
    flex: "0 0 20px",
    margin: 0,
    accentColor: "#2563eb"
  },
  completedExercise: {
    width: "100%"
  },
  completedExerciseHeading: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    flexWrap: "wrap"
  },
  completedExerciseName: {
    overflowWrap: "anywhere"
  },
  completedBadge: {
    display: "inline-flex",
    alignItems: "center",
    minHeight: 28,
    padding: "3px 9px",
    borderRadius: 8,
    background: "#dff3e5",
    color: "#166534",
    fontSize: 14,
    fontWeight: 700
  },
  completedExerciseSummary: {
    marginTop: 8,
    color: "#28543a",
    fontWeight: 600
  },
  historyTitleRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap"
  },
  progressionExcluded: {
    marginTop: 6,
    color: "#666",
    fontSize: 14,
    fontWeight: 600
  },
  progressionIncluded: {
    marginTop: 6,
    color: "#166534",
    fontSize: 14,
    fontWeight: 600
  },
  suggestionReference: {
    color: "#555",
    marginTop: 10
  },
  setFeedback: {
    minHeight: 64,
    lineHeight: 1.5,
    fontSize: 14,
    fontWeight: 600,
    overflowWrap: "anywhere"
  },
  setRepGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(min(110px, 100%), 1fr))",
    gap: 12,
    marginBlock: 12
  },
  completionStatus: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 14,
    flexWrap: "wrap"
  },
  completionProgress: {
    width: 180,
    maxWidth: "100%",
    height: 12,
    accentColor: "#167547"
  },
  compactGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
    gap: 12,
    marginTop: 12,
    marginBottom: 8
  },
  headerRow: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
    flexWrap: "wrap"
  }
};
