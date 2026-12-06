# 0021: usage counts (usage.js)

Status: accepted 2026-12-05 9:51 pm (David: "Definitely have usage tracking in Anvil and add it to every
single app that we make ... Track as much use as you can ... nothing that you track and no data that you
collect ever leaves my private"). Live since shell v59; v2 of the file since shell v60.

## Context
David, 12/5: "I want it to track potentially how I use the app, how I interact with it ... what buttons
get used, what buttons don't get used ... whatever can get me to use Anvil every single day, record my
workout ... it definitely needs to be able to record my button presses and whenever I open and interact
with the app." And: "Not in a feeding addiction kind of way." Today the only trace of use is commits to
`anvil-data`, which cannot say which control was pressed or which was never found.

## Options considered
1. Keep reading the data repo's commits. No button level, no opens.
2. A third-party analytics script. A new origin, a new party, content risk. Rejected.
3. A small shared counter, counts only, to the Worker the improvements button already uses. Taken.

## Decision
- `usage.js` (canonical copy in this repo, byte-identical copies in the sibling apps) counts opens,
  seconds on screen, presses by control label (`data-act`, `data-tab`), which controls were on screen,
  and four named good events: `set-logged`, `workout-filed`, `routine-tick`.
- v2 (same night, "track as much as you can"): seconds per tab or screen (`Usage.view`), each open sized
  into one of five buckets, seconds from opening to the first good event, opens from the installed app.
  Still names and numbers only.
- Nothing typed, no weights, no reps, no notes, no supplement names (`data-key` is not read), no token.
  Digit runs in any label become `#`. The Worker rebuilds every row from numbers and short labels.
- Storage is `anvil.usage.*` (origin invariant, decision 0006). One aggregate per day, posted when the
  app goes to the background, to `POST /usage` on crystal-brief. No new origin: the CSP already names it.
- Nothing in the app reads these counts or shows them. They are read on the laptop by the weekly review.

## Consequences
- Worse: the app now sends something about use off the phone, which it did not before. A count of days
  opened exists outside Anvil's data model. **P9 stands inside the app**: no screen can show it, and the
  weekly report is written without streaks, percentages, zeros or missed days. If that report ever reads
  as a scorecard, this decision is the one to reverse.
- Worse: one more file in the shell and one more thing to keep identical across apps.
- Better: the fix list can be ordered by what is actually pressed and what is never found.

## Tenet invoked
5, recording costs less than skipping: the counts exist to find where recording still costs too much.
