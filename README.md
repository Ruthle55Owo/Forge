# Forge Athlete OS 11.2.0 FLAT

**Based on Forge Athlete OS 11.1.0 FLAT.**

Forge Athlete OS is a local-first strength-training PWA. Version 11.2.0 is an additive feature release: the existing workout logger, templates, exercise library, recovery check-ins, IndexedDB data, legacy localStorage migration, JSON backup/import, Google Sheets URL/token, pull/merge flow and manual full backup remain in place.

## What 11.2.0 adds

- Correct prescription parsing for `3 × 6–10`, `2–3 × 8–12`, `3 × 5`, per-set targets such as `8 / 8 / 6`, and top-set/back-off notation.
- Live next-set targets based on the configured prescription, matching exercise variation, completed working sets and recorded RIR/RPE.
- A Progression workspace with a page for every exercise, selectable load/reps/volume/e1RM charts, complete set/workout history, PRs, improvement summaries, time filters, variation filters and CSV export.
- One seamless **Progression** destination: the existing overview plus Exercise progress, Coach and Planner subsections all render inside the same page. Workout upload status, queue, retries and receipt history are embedded in **More → Data & sync**.
- Per-exercise and per-variation progression rules: double, rep, load, total-rep, top-set plus back-off, and manual targets.
- Evidence-informed method selection that combines exercise type, rep range, available load step and the athlete’s comparable workout trend. Unsaved 11.1 defaults migrate to the recommended rule; saved manual choices remain untouched and receive a visible switch suggestion only when the data supports one.
- Plateau detection, conservative maintain/add-reps/add-load/reduce-dose guidance, recovery warnings, seven-day muscle-set totals and rep-range balance.
- Cleaner cluster logging: only the mini-sets are entered, while one large completion control completes or reopens every mini-set together.
- A one-tap **Copy previous workout** action for the current exercise, with the duplicate in-panel Add exercise control removed.
- Per-set interval and per-exercise timing from completion timestamps, mistake-resistant filtering for rapid toggles/long gaps, shared superset-round timing, and history-based template duration estimates. Distinct pairings stay independent as Superset A, Superset B, and so on, each with its own clock.
- A durable completed-workout upload queue with the visible sequence **Saving locally → Uploading → Cloud confirmed**.
- Offline/pending/failed states, automatic retry on reopen or reconnect, exact-request receipt checking, duplicate prevention, sync history and manual retry.

## Data safety

- Existing browser database: `forge-athlete-os`, object store `forge-state`, record `primary`.
- Legacy import key: `forge_fitness_tracker_v5` (unchanged).
- Schema version: `11` (unchanged; this feature release does not force a data reset).
- Existing record IDs, sessions, sets, templates, exercises, settings and active workouts are not rewritten by the 11.2 add-on.
- Progression-plan preferences, superset timer state and the upload queue use the new local key `forge_athlete_os_extensions_v11_2`.
- The existing Google Sheets pull/full-sync implementation remains available and continues to merge other-device workouts by stable ID and timestamp.
- A workout is never shown as cloud-confirmed from a successful `fetch()` alone. The backend manifest must return the exact `requestId`.
- The automatic completion upload sends the completed session as a stable-ID delta. Repeated attempts merge the same workout ID rather than creating another workout.

## Install on GitHub Pages

1. Export a fresh JSON backup from the currently installed Forge app.
2. Extract this ZIP.
3. Upload **all files from the extracted folder directly to the GitHub Pages repository root**. Do not put them inside another folder.
4. Keep the existing GitHub Pages URL so the browser retains its origin-scoped data.
5. Keep `.nojekyll` at the repository root.
6. Reload the site, then reopen the installed PWA. The interface and `version.json` should report **11.2.0 FLAT**.
7. In Data & sync, keep the existing Apps Script URL and secret token. Test the connection before relying on automatic upload.
8. Finish one test workout. Confirm the visible state reaches **Cloud confirmed**, then verify the workout exists once in Google Sheets.

Do not import an old backup merely to install the update. Upgrade the files at the existing site address and let the current local database remain in place.

## Google Sheets compatibility

`google-apps-script.gs` is retained as a backend reference. If your current deployment already supports `syncDelta`, manifest reads and exact request IDs, it can remain deployed. Redeploy the included reference only when diagnostics show an incompatible backend, and keep your own `SECRET_TOKEN` out of GitHub.

Automatic uploads require the existing Apps Script URL and token. If either is missing, the completed workout remains local and the interface shows **Pending upload** until configuration is restored. Failed or offline uploads remain queued across reloads.

## Package layout

All deployable assets are at this folder’s root:

- `index.html`, `404.html` and the existing static Next.js chunks.
- `forge-11.2-core.js`, `forge-11.2.js`, `forge-11.2.css`.
- `manifest.json`, `version.json`, `sw.js`, `.nojekyll`.
- `favicon.svg`, `icon-180.png`, `icon-192.png`, `icon-512.png`, `og.png`.
- `google-apps-script.gs` and release documentation.
- `verify-11.2.cjs`, a dependency-free functional verification script.

## Verification

With Node.js installed, run:

```sh
node verify-11.2.cjs
```

The release checks cover prescription formats, all progression methods, evidence/data-based method selection, timing safeguards, shared superset intervals, template estimates, missing-effort safeguards, heavy/high-rep variation separation, analytics, stable-ID preservation, weekly totals, queue de-duplication, exact receipt matching and retry scheduling. See `VALIDATION.md` for the release record and `TEST_PLAN.md` for final browser/device checks.

## Scope and limitations

- Estimated 1RM is shown only for supported loaded sets of 2–12 reps; missing estimates are gaps, not zero-strength results.
- Machine stacks are comparable only when equipment and setup are consistent.
- Coaching and recovery messages are transparent heuristics, not medical advice.
- Browsers may suspend a closed PWA. The queue is durable and resumes when Forge is reopened or the connection returns.

## Progression evidence basis

Forge does not claim that one branded progression method is universally best. Its default chooser translates broader findings into practical rules, then checks the choice against the athlete’s own comparable sessions:

- ACSM 2026 resistance-training position stand: <https://pubmed.ncbi.nlm.nih.gov/41843416/>
- Load versus repetition progression trial: <https://pubmed.ncbi.nlm.nih.gov/36199287/>
- High- versus low-load strength/hypertrophy review: <https://pubmed.ncbi.nlm.nih.gov/28834797/>
- Autoregulated versus fixed-loading review: <https://pubmed.ncbi.nlm.nih.gov/33776802/>
