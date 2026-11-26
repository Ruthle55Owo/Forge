# Forge Athlete OS 11.5.2 FLAT test plan

## Automated release checks

Run `node verify-11.2.cjs`, `node verify-sw.cjs`, and `node validate-package.cjs` from the extracted package root. The dependency-free checks cover:

- `3 × 6–10`, `2–3 × 8–12`, fixed reps, per-set reps, combined top/back-off prescriptions, invalid targets and deliberate single-rep work.
- Double, rep, load, total-rep, top-set/back-off and manual progression.
- Missing-effort load-increase safeguards and assisted-load direction.
- Heavy/high-rep variation identity.
- Load, reps, volume, estimated strength, PR and improvement calculations.
- Exclusion of high-rep e1RM and warm-up weekly-set inflation.
- Stable-ID/data non-mutation.
- Queue de-duplication, exact receipt matching and retry scheduling.
- Evidence/data-based method selection for low-, moderate- and high-rep exercise prescriptions.
- Plausible set intervals, accidental rapid-toggle exclusion, reopened-set exclusion, shared superset-round time and safe template-time fallback.
- Syntax, version alignment, service-worker cache inventory, flat package layout and local asset references (release validation script).
- Offline opening and temporary server errors, consistent shell and assets during updates, and independent caches for each installation.
- Selection of the newest saved workout, restore rules for completed workouts, hold-time targets, and safe deletion of logged sets.

## Laptop acceptance

- [ ] Export the current production JSON backup before uploading the update.
- [ ] Upload all files to the current GitHub Pages repository root and keep the same URL.
- [ ] Confirm existing workouts, active workout, templates, exercises, check-ins and sync settings still appear.
- [ ] Confirm the visible build label and `version.json` report 11.5.2 FLAT.
- [ ] Open Progression → Exercise progress and inspect load, reps, volume and estimated-strength metrics.
- [ ] Open Progression → Exercise progress, change the exercise selector twice and confirm the heading, records, chart and history update together.
- [ ] Confirm Exercise progress, Coach and Planner replace the Overview content inside Progression without opening an overlay or hiding the main navigation.
- [ ] Confirm upload status, queue, retries and receipt history appear inside More → Data & sync without an extra More tab.
- [ ] Change time period and variation; verify heavy and higher-rep slots remain separate.
- [ ] Expand workout history and compare its sets with the base History page.
- [ ] Save a different progression method for two exercises and confirm each persists after reload.
- [ ] Confirm the live workout target reflects the saved prescription instead of `1 1 1`.
- [ ] Confirm missing RIR/RPE prevents an automatic load increase.
- [ ] Review plateau, recovery, weekly muscle totals and rep-range balance.
- [ ] Open a cluster set: confirm its large weight/reps/RIR row is hidden, all mini-sets remain editable, and the large tick completes/reopens every mini-set.
- [ ] Switch from an exercise with no history to one with history. Use **Repeat last sets** to fill the compatible unfinished sets, and confirm their completion state is unchanged.
- [ ] Complete two normal sets more than 10 seconds apart, then confirm set intervals and exercise time appear. Reopen a set and confirm its timing disappears.
- [ ] Create a superset, start its round timer, then use Complete round to tick the matching set for both exercises with one shared interval.
- [ ] Open Plan and confirm templates with history show a personal estimated duration while retaining the original cap as explanatory text.
- [ ] Open Planner and confirm its recommended method reflects exercise/rep-range/history data; saved manual choices must not change unless Use recommended method is pressed.

## Offline and cloud acceptance

- [ ] Finish a workout while offline: it must save locally and show Pending upload.
- [ ] Reload while still offline: the pending item must remain in More → Data & sync.
- [ ] Reconnect: the item must automatically retry.
- [ ] With a valid backend, confirm the sequence Saving locally → Uploading → Cloud confirmed.
- [ ] Verify the completed workout exists once in Sheets.
- [ ] Retry the same queued workout and verify the stable session ID prevents a duplicate.
- [ ] Use an invalid token and confirm Upload failed is shown; no success claim is allowed.
- [ ] Restore the token and use Retry pending.
- [ ] Pull after a workout is completed on another device; confirm the existing merge adds it without removing local history or the active workout.
- [ ] Run the existing manual full backup and confirm it still receives its exact cloud acknowledgement.

## Mobile/PWA acceptance

- [ ] Reload once in mobile Safari/Chrome and reopen the installed PWA.
- [ ] Confirm the five bottom navigation items fit and every Progression subsection opens without horizontal page overflow.
- [ ] Confirm tables scroll inside their containers.
- [ ] Finish a test workout, background/reopen the PWA, and confirm the queue resumes.

No automated test contacts the user’s live Google Sheet. A real deployed round trip must be confirmed manually after installation.
