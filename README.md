## Workout Tracker

This app saves workout history locally when signed out and can sync history between devices with Firebase when signed in with Google.

## Cardio

- Choose Strength or Cardio under Add Exercise. Log both types together or save them as separate sessions. Only Save Full Session adds the minutes to history.
- Incline Treadmill tracks minutes, mph and incline (%). Hand Cycle and Peloton track minutes, RPM and resistance. Custom Cardio takes a name, minutes, mph and resistance. Speed and incline/resistance are optional. Existing Arm Bike entries appear as Hand Cycle.
- Recommendations shows each saved cardio activity separately. Use Recommendation adds the latest saved numbers directly to Current Session for editing. Deleting a suggestion hides it until restored or the activity is saved again. Use All Recommendations still adds only strength exercises.
- Use Last Workout copies the most recent saved values for that activity into the form. Edit them before adding or in Current Session. Cardio never receives strength recommendations, warm-ups, or deload adjustments.
- Cardio this week totals all saved sessions by workout date, Monday through Sunday. Use the arrows to browse earlier weeks. History filters and pagination do not change the total.

## Workout order

- Use All Recommendations adds only strength exercises, in the order of the most recent session containing strength exercises, including deloads. Recommendations not present in that workout follow afterward in their existing alphabetical order.
- Exercises already in Current Session stay in place and are not duplicated. Drag to adjust the order as needed; saving the full session remembers that order for next time.
- Ordering does not change recommendation targets or which workouts are used for progression.

## Browsing history and editing on mobile

- History shows five collapsed sessions at a time, newest first. Expand a session for its working sets and progression inclusion status. Warm-ups and progression rep ranges are hidden in History but remain stored and included in exports. Only one session is expanded at a time.
- Search matches exercise names, session names, or dates (YYYY-MM-DD) across all saved sessions. Combine it with the month filter, or use the newer/older page arrows. Current Session links back to the workout without scrolling through the history.
- Filtering, pagination, and minimizing only affect the display. All sessions remain saved and available to recommendations, Firebase sync, and Export. Deleting a session requires confirmation.
- History is memoized independently from the workout form so rep edits do not re-render it. Working-set feedback keeps a stable space as a value is cleared and retyped, without adding a second alert at the bottom of the workout.
- After a form edit, a two-frame guard repairs large scroll jumps that take the focused input off-screen. It does not lock scrolling: user gestures, focus changes, keyboard resizing, and viewport zoom/panning cancel the repair.

## Rep ranges and progression

- Current Session records reps separately for each set, with one weight for the exercise. Add Exercise and recommendations prefill each set; the individual counts remain editable until the session is saved. Zero reps are allowed, but blank, negative, or fractional counts cannot be saved.
- Save Exercise, Edit, draft recovery, history, Firebase sync, and export/import retain every set's reps. Existing history is not rewritten; older records without per-set counts keep their original uniform-rep summary.
- Normal recommendations keep the completed number of sets and each set's reps, adding one rep only to the lowest-rep set. Ties are resolved in set order: 14 / 12 / 10 becomes 14 / 12 / 11, and 14 / 12 / 12 becomes 14 / 13 / 12. Even sets below the selected range increase by only one rep, rather than jumping straight to the range minimum. Older uniform-rep records are treated as equal sets for recommendations without rewriting history.
- Exercises default to an 8-14 rep progression range. Select 10-20 for any exercise in Add Exercise, Current Session, or Recommendations.
- Ranges are remembered per exercise name and sync with the signed-in account. Changing a range updates future suggestions, not current workout numbers or historical sets, reps, and weights.
- Weight only increases once every set reaches the range's upper limit. The exercise's existing weight increment is added, and all sets receive a new rep target using the existing estimate of 0.6 fewer reps per percentage point of added weight, rounded up and limited to the selected range. This is an editable estimate, not a prediction of lifting capacity.
- Deloads retain 90% weight (rounded down to an available increment unless that cuts more than 25%), half the sets rounded up, and 75% of the lowest completed set's reps rounded to a whole rep. Reps are capped at the selected range's maximum before reducing them. This usually means 6-11 reps for 8-14 training or 8-15 reps for 10-20 training; lower actual reps remain lower. Deloads remain excluded from progression by default.
- Existing history without range settings remains valid and uses the new default for future recommendations. Export includes history and range preferences; Import accepts both the new backup format and older history-only arrays.

## Optional warm-up sets

- Each exercise in Current Session has an optional warm-up plan, independent of its working sets. Checking Include warm-up sets automatically generates the plan when the working weight and intermediate count are valid. All new plans use fixed 5 lb increments, regardless of the exercise's progression increment or older warm-up settings. The easy set is calculated at 35% of the working weight currently shown in the session, rounded up to the next 5 lb increment. For example, a 135 lb working weight produces a 50 lb easy set. It never exceeds the working weight, even for very light loads. This is an editable starting estimate, not a measured 20RM.
- The plan starts with 10 reps at that easy weight. Intermediate sets default to 6 reps: one set at working weights up to and including 50 lb, two above 50 through 200 lb, and three above 200 through 400 lb. Each further 200 lb band adds one intermediate set. The count is editable, up to 18 intermediate sets (19 warm-up sets total).
- The first intermediate target is halfway between the easy and working weights; additional intermediate targets are evenly spaced from that midpoint toward, but below, the working weight. Intermediate targets round down to 5 lb increments, without going below the easy weight. Small weight gaps can produce repeated loads; all generated weights and reps remain editable.
- Warm-up plans contain only the easy and intermediate sets, with no final potentiation set. Restoring an older current-session draft or toggling its warm-ups removes that obsolete row without changing the remaining actuals or checkmarks. Previously saved history is not rewritten, and old easy-weight or final-percentage settings cannot restore potentiation in a newly generated plan.
- Check off individual warm-up sets as completed. Editing a set clears its completion checkmark. Saving an exercise or full session preserves the checkmarks without marking unperformed warm-ups as completed. Completed exercises in Current Session retain their warm-up summary; History displays working sets only.
- Working-weight or plan-setting changes never overwrite existing warm-up entries. Regenerate Warm-ups explicitly replaces the plan after confirmation; it does not change working sets. Turning warm-ups off and back on restores the same draft entries and completion checkmarks without regenerating them, including older plans with different increments. Turning warm-ups off retains the draft entries until the exercise/session is saved. If an invalid working weight or intermediate count prevents automatic generation, correct the field and use Generate Warm-ups, or toggle warm-ups off and on again.
- Warm-ups persist with draft recovery, exercise saving/editing, Firebase history sync, and export/import. They are stored separately and never count toward normal or deload progression. Existing history remains unchanged, and older backups are still accepted.

Run `npm test` to check cardio, weekly totals, warm-ups, per-set recording, ordering, scrolling, and recommendation math, and `npm run build` to verify the production build.

## Firebase setup

1. Create a Firebase project.
2. In Firebase Authentication, enable Google as a sign-in provider.
3. In Authentication settings, add your Vercel domain to Authorized domains.
4. In Firestore Database, create a database.
5. Add the rules from `firestore.rules` in the Firebase console so each signed-in user can only read and write their own workout history.
6. In Project settings, create a Web app. The Firebase config values are already saved in `src/firebase.js`.

When a user signs in for the first time, any workout history already saved in that browser is uploaded to their account. After that, signed-in history syncs through Firestore and signed-out history remains local to the device.
