# Forge Athlete OS changelog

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
