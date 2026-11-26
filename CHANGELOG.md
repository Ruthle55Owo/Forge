# Forge Athlete OS changelog

## 11.5.2 — 2026-11-26

- Recovered the latest valid workout save across local storage and IndexedDB.
- Kept offline assets aligned across upgrades and handled temporary server errors.
- Corrected hold-time targets and repeat-set availability when switching exercises.
- Guarded deletion of logged sets and separated nearby mobile controls.

## 11.5.1 — 2026-11-26

- Updated the coach and queue from the live workout state.
- Fixed partial superset updates and validated reps or seconds before completion.
- Completed cluster mini-sets together and preserved completed clusters through restore.

## 11.5.0 — 2026-11-26

- Added in-workout exercise swapping with preserved logged sets and superset order.
- Added weekly lift and run scheduling plus an optional 3 + 3 layout.
- Added equipment profiles and per-set workout evidence for target recommendations.

## 11.4.1 — 2026-11-26

- Added an exercise queue to the mobile workout dock with working-set counts and superset groups.

## 11.4.0 — 2026-11-26

- Reworked dashboard and logger typography, contrast, touch targets, and workout progress display.
- Added a mobile rest dock with a deadline-based timer and a shortcut to the next unfinished exercise.
- Added workout-to-template saving and fixed starting templates with custom movements and custom rest settings.

## 11.3.0 — 2026-11-26

- Set-by-set weight and rep targets, equivalent prescription matching, and clear hold decisions after hard or missed sets.
- One-tap target fill, matching-workout repeat, warm-up insertion, and a configurable kg/lb barbell plate calculator.
- Refreshed workout coach and a 28-day training calendar.
- Updated the PWA cache version. Database schema 11 and the Google Sheets backend protocol remain compatible.

## 11.2.0 FLAT — 10 September 2026

Feature release based on Forge Athlete OS 11.1.0 FLAT.

- Added robust set-count/rep-range parsing and per-set target support; corrupt `1 1 1` targets fall back to the configured exercise range.
- Added variation-aware exercise pages with load, reps, volume and estimated-strength trends, PRs, improvements, complete set history, filters and CSV export.
- Added configurable double, rep, load, total-rep, top-set/back-off and manual progression methods for every exercise/variation.
- Added conservative next-workout recommendations that require complete performance and effort evidence before raising load.
- Added plateau, fatigue/recovery, weekly muscle-set and rep-range-balance coaching.
- Added durable completed-workout uploads with local-save, upload, exact-receipt, pending, failure, retry and sync-history states.
- Consolidated the new tools under the existing **Progression** area: Overview, Exercise progress, Coach and Planner.
- Moved workout sync status into the existing **More** section and removed the extra top-level Coach/Sync launchers.
- Fixed exercise selection across Progress, Coach and Planner, including exercise IDs that are not already strings.
- Made every Progression subsection render seamlessly inside the existing page instead of opening a full-screen layer.
- Embedded upload state, pending queue, retry controls and receipt history directly in the existing Data & sync section.
- Removed duplicated Overview cards from non-Overview Progression subsections and removed the unexplained profile shortcut from the top bar.
- Simplified cluster logging to its mini-sets; the large cluster tick now completes or reopens every mini-set together.
- Replaced the duplicate in-panel Add exercise action with Copy previous workout.
- Added per-set/exercise timing, rapid-toggle and long-gap filtering, personal template-time estimates and one-clock/one-tick superset rounds. Distinct pairings remain separate as Superset A, Superset B, and so on.
- Added evidence-informed, history-aware progression-method defaults and visible switch suggestions while preserving saved manual selections.
- Preserved the 11.1.0 application, schema 11, existing storage paths and Sheets pull/full-sync functions.

## Historical releases

The supplied package’s earlier audit and roadmap remain included as historical references.
