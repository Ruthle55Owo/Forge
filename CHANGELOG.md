# v10.1 — 7 September 2026

Based on the recovered v10.0.1 July 14 pull-hotfix package, consistent with the August 19 backup metadata.

- Parse set counts and rep ranges explicitly, including Unicode dashes and ×, fixed reps, and per-leg suffixes.
- Display numeric per-set targets; preserve unknown baseline loads as unknown instead of inventing a load.
- Support double progression, total-rep goals, fixed reps plus load, top sets plus back-offs, and manual rules.
- Save template-specific progression rules and retain slot identity in new workouts and repeats.
- Gate load progression on completed planned sets, effort and recovery. Keep assisted and bodyweight semantics distinct.
- Add exercise overview, load/date/plan filters, effort history, gap-aware e1RM charts, CSV export and comparable-session review messages.
- Add weekly rep-mix and direct muscle-set planning, method implementation guidance, and duplicate-template-row warnings.
- Queue finished workouts durably, upload automatically, show progress and exact cloud confirmation, retain per-workout receipts, and retry interrupted requests.
- Serialize push/pull and successive uploads; send newer edits made during an upload in the next request.
- Add POST timeouts; retain queued data after network failure or app closure.
- Preserve a newer local weekly plan when pulling older remote settings; avoid sending unchanged settings in routine deltas.
- Refresh frontend/build metadata, PWA cache version and icons. Schema 10, storage key and deployed backend contract are retained.
