# Forge Athlete Pro v10.1

An update to the v10.0.1 pull-hotfix app: reliable rep targets, exercise progression, configurable training plans, and automatic workout uploads with visible cloud receipts.

## Install on your existing website

1. Export a fresh JSON backup from your current Forge app.
2. Extract this ZIP. Replace the website's `index.html`, `sw.js`, `manifest.json`, `version.json` and the three icon PNGs with these files in the same GitHub Pages folder you already use. Keep the same website address.
3. Reload the site, then reopen the installed app. Settings / About should show **v10.1 Forge Athlete Pro**. If the old version remains, use Settings → Check for app update and reopen it.
4. Keep your current Google Sheets URL and token. If Diagnostics reports backend **v10.0**, this update needs **no Apps Script redeployment**.
5. In Settings → Google Sheets sync, check **Enabled** and **Upload when workout finishes**. This new option defaults on. It is separate from auto-pushing other edits.

Your browser storage key and schema remain unchanged. Existing workout, exercise, template and set IDs are preserved. The ZIP contains no workout backup or personal sync credentials.

Do not import the old August backup to install this update. Keep the current data already on your device. Import is a separate restore/merge action.

## What happens when you finish

Press **Finish workout** once. The workout is saved on your device and placed in a persistent upload queue before the network request starts.

The status banner shows:

- **Uploading…** — sending changed data, or numbered chunks for a large backup.
- **Waiting for cloud confirmation…** — waiting for a matching receipt.
- **Confirmed in cloud** — Google Sheets acknowledged this exact request.
- **Saved on this device / upload pending** — offline, disconnected, paused or awaiting confirmation. **Retry now** is available.

Uploads retry with increasing delays while the app is open and connected. Reopening the app or restoring the connection resumes pending work. Closing a PWA can suspend its network activity; the saved queue remains for reopening. A sent request alone never counts as confirmation. Workout History shows receipts for individual workout versions uploaded by this device. Older or other-device workouts may have no local receipt even if already in the cloud.

The next upload automatically uses a merge-safe full backup if the old app requires its first full sync baseline. Otherwise changed records are sent. A large payload uses the existing chunked v10 backend protocol. Pull and push operations are serialized within this app tab.

## Rep targets

Targets now distinguish set counts from rep ranges: **2–3×6–10 means 2–3 sets of 6–10 reps**. The lower set count is the starting plan; choose a fixed count in the editor when you want three sets. A bare **6–10** is a rep range, never six sets.

Empty or invalid values do not become 1/1/1. A deliberate single-rep prescription remains possible. Targets are shown for each working set separately from the actual reps you log.

The app uses the selected workout/template range, completed working sets, per-set loads and recorded effort. Warm-ups and deleted sets do not unlock progression. Missing RIR/RPE is treated as unknown effort, so the app does not automatically raise load from that evidence alone. RIR zero means no reps left; leave it blank only when unknown.

## Exercise progress

Open **Progression**:

- Select any logged exercise from the overview or search.
- Choose the period and metric: working weight, reps, volume or estimated 1RM.
- Filter to a particular load or template slot to compare similar sessions.
- Read exact completed sets and effort in the session table; export that view to CSV.
- Use **Edit progression rule** for the exercise default.

Assisted exercises show assistance, where less assistance is harder. Bodyweight exercises show reps and added weight. Estimated 1RM is shown only for external-load sets of 2–12 reps; missing estimates are gaps, not zero-strength performances. Machine values still need the same equipment/setup for meaningful comparison.

## Plan complementary workouts

Open **Plan** to assign templates to weekdays and see direct sets per muscle and the mix of rep ranges. Use **Edit exercise plans** to open a template, then expand **Progression** on an exercise.

Configure working sets, min/max reps, target RIR and the actual load increment your equipment allows. Choose:

| Rule | Example | Load progression |
| --- | --- | --- |
| Double progression | 3×6–10 | Add one total rep at a time; raise load after all sets reach 10 at target effort. |
| Total-rep progression | 3×8–12, total goal 30 | Raise load after 30 total reps, every set at least 8, at target effort. |
| Fixed reps + load | 3×5 | Raise load after all planned sets of 5 at target effort. Set min=max. |
| Top set + back-off | 1×4–6, then 2×8–12 | Meet both ranges and effort, then progress recorded loads. |
| Manual / hold | Your chosen range | You choose when to increase. |

For top set + back-off, the working-set count includes the top set. The first set uses the main range and remaining sets use the back-off range. The reduction percentage estimates a missing back-off starting load; it does not force every later back-off set to stay at a fixed percentage.

For a heavy day and a higher-rep day, create separate templates and give each exercise slot its own range. New sessions retain those slot IDs. Older workouts without slot IDs remain visible in the history but do not silently become a heavy-day or high-rep-day baseline. The first session in a new slot establishes that baseline.

The in-app guide explains how to implement each method and review a plateau. Example rep combinations are editable starting points, not a promised ideal program. Current broad training principles are linked to [ACSM guidance](https://acsm.org/resistance-training-guidelines-update-2026/); Forge's precise target and readiness rules are heuristics.

## Backend reference

`backend-reference/google-apps-script.gs` is the unchanged v10.0 backend from the recovered app package. Keep your working deployed backend. Use the reference only if you are deliberately setting up a new backend or repairing an incompatible deployment, with your own token and normal Apps Script deployment steps.

## Verification

See `VALIDATION.md`. Functional tests use a local in-memory database and simulated network responses. They never contact your Google Sheet.

Optional, with Node.js 20 or newer:

```sh
node tests/verify.cjs
node tests/verify.cjs /path/to/your-backup.json
```

Keep personal backup files outside the website repository.
