# Verification record

26 functional checks passed against the release's application code. Data-preservation checks used the available August 19 backup: 33 saved sessions, with their existing workout/set IDs, weights, reps and completion flags preserved. All available exercises produced finite, valid rep targets.

Covered:

- Legacy prescription formats, empty/invalid input, and deliberate single-rep targets.
- All five progression methods, partial sets, missing effort, RIR zero, warm-ups and deleted sets.
- Separate heavy/high-rep template slots, assisted movement direction, and bodyweight loads.
- High-rep analytics, exact-load filtering and exclusion of unsupported e1RM estimates.
- Stable cloud configuration, offline finishing and durable queue persistence.
- Exact receipts, wrong receipts, failed networks, retry scheduling and reload recovery.
- New workouts during an upload, serialized follow-up requests, and manual full requests queued behind an upload.
- Multi-part backup reassembly, retry of a missing chunk before commit, and final acknowledgement.
- A pull in progress when an upload starts; preservation of active workouts and newer local planning on incremental pull.
- A failed local save leaves the active workout open.
- POST timeout behavior and sanitized schema-10 full payloads.

JavaScript syntax and local asset references were also checked. The archive contains the complete frontend, the original icons, backend reference and synthetic test runner. Personal backup data and credentials are excluded.

These are programmatic checks with simulated network responses. No browser visual/end-to-end testing or live Google Sheets write was performed in this session. After installing, confirm v10.1 appears, then check the banner after a real finished workout and verify that workout appears in your Sheet. Mobile browsers can suspend uploads while closed; reopen the app to resume the saved queue.
