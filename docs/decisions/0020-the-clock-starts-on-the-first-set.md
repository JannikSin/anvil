# 0020: the workout clock starts itself on the first set

Status: proposed 2026-12-05 (zephyr), built on branch `zephyr/clock-autostart`, ships on David's yes.
Amends 0017 in one clause ("Nothing starts on its own"); the rest of 0017 stands.

## Context
David, 12/5: "I forgot to start the workout clock. I was recording my sets after each exercise but I
didn't start the workout clock ... the workout clock should automatically start if I record a set ...
I could start it manually before then." A session filed with no clock carries no minutes, so the
record of time in the gym depends on remembering one extra tap (P4: logging costs less than skipping).

## Options considered
1. Leave it manual (0017 as written). The 12/5 session is what that costs.
2. Start on the first set, from that set's log time. Taken.
3. Start on the first set, backdated by the first lift's estimated minutes. Closer to the true start,
   but it writes a time nobody observed into the record.

## Decision
- A set logged with no clock running starts the clock at that set's own log time (`core.autoClock`).
- A manual start before the first set still works and is never moved.
- Un-logging the only logged set takes an auto-started clock back off; a manual one stays.
- The rest timer still never starts on its own (0016).

## Consequences
- Worse: an auto-started clock misses the time spent on the first lift, so its minutes read a few
  minutes short of a manually started session. The filed `minutes` does not say which kind it was.
- Better: every session with a logged set files its minutes, with zero added taps.

## Tenet invoked
5, recording costs less than skipping.
