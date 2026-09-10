# Migration notes — 11.1.0 FLAT to 11.2.0 FLAT

11.2.0 is an additive feature release. It deliberately keeps schema version 11 and does not clear or rewrite the user’s workout database.

## Preserved data paths

- IndexedDB database: `forge-athlete-os`.
- Object store/key: `forge-state` / `primary`.
- Legacy localStorage import key: `forge_fitness_tracker_v5`.
- Existing fallback/emergency/safety keys from 11.1.0.
- Stable exercise, template, session, session-exercise and set IDs.
- Existing Sheets URL, secret token, sync timestamps and backend version details.

## New additive storage

`forge_athlete_os_extensions_v11_2` stores progression-plan preferences, the completed-workout upload queue and its local sync history. It is separate from the existing database so the base app’s migration and merge behavior remain untouched.

## Cloud behavior

- Existing pull, full backup and manual sync functions are unchanged.
- Completed workouts are sent as stable-ID session deltas.
- Queue identity is `sessionId + session updated/end timestamp`.
- Retries cannot create another workout record because the backend merges by stable ID.
- A request is marked confirmed only after the manifest returns the same request ID.
- Offline, missing-config and failed requests remain local and retryable.

## Safe upgrade

Export a current JSON backup, upload all 11.2.0 files to the same GitHub Pages origin, and do not import an older backup as part of installation. Keeping the same origin is required for the browser to retain its local data.
