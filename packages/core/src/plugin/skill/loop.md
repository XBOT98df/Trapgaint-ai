<!--
  Built-in skill. Name and description are registered in code at
  packages/core/src/plugin/skill.ts. The body below becomes the skill's content.
-->

# Loop — schedule a recurring prompt

Parse the user's input into `[interval] <prompt…>` and schedule it with the
`schedule` tool (`action: "create"`). The `schedule` tool takes a 5-field cron
expression in local time and a `prompt` that is sent back to this session when it
fires.

If no input was given, show this usage and stop — do not call `schedule`:

```
Usage: /loop [interval] <prompt>

Run a prompt on a recurring interval.
Intervals: Ns, Nm, Nh, Nd (e.g. 5m, 30m, 2h, 1d). Minimum granularity is 1 minute.
If no interval is given, defaults to 10m.

Examples:
  /loop 5m check the deploy
  /loop 30m run the smoke test
  /loop check the build every 20m
```

## Parsing (in priority order)

1. **Leading token**: if the first whitespace-delimited token matches `^\d+[smhd]$`
   (e.g. `5m`, `2h`), that's the interval; the rest is the prompt.
2. **Trailing "every" clause**: otherwise, if the input ends with `every <N><unit>` or
   `every <N> <unit-word>` (e.g. `every 20m`, `every 5 minutes`, `every 2 hours`),
   extract that as the interval and strip it from the prompt. Only match when what
   follows "every" is a time expression — `check every PR` has no interval.
3. **Default**: otherwise, interval is `10m` and the entire input is the prompt.

If the resulting prompt is empty, show usage and stop.

Examples:
- `5m check the deploy` → interval `5m`, prompt `check the deploy` (rule 1)
- `check the deploy every 20m` → interval `20m`, prompt `check the deploy` (rule 2)
- `run tests every 5 minutes` → interval `5m`, prompt `run tests` (rule 2)
- `check the deploy` → interval `10m`, prompt `check the deploy` (rule 3)
- `check every PR` → interval `10m`, prompt `check every PR` (rule 3 — "every" not a time)

## Interval → cron

Suffixes: `s` (seconds, rounded up to nearest minute, min 1), `m` (minutes),
`h` (hours), `d` (days). Convert:

| Interval pattern    | Cron expression   | Notes                                       |
|---------------------|-------------------|---------------------------------------------|
| `Nm` where N ≤ 59   | `*/N * * * *`     | every N minutes                             |
| `Nm` where N ≥ 60   | `0 */H * * *`     | round to hours (H = N/60, must divide 24)   |
| `Nh` where N ≤ 23   | `0 */N * * *`     | every N hours                               |
| `Nd`                | `0 0 */N * *`     | every N days at midnight local              |
| `Ns`                | treat as `ceil(N/60)m` | cron minimum granularity is 1 minute   |

**If the interval doesn't cleanly divide its unit** (e.g. `7m` → `*/7 * * * *` gives
uneven gaps at :56→:00; `90m` → 1.5h which cron can't express), pick the nearest clean
interval and tell the user what you rounded to before scheduling. Prefer minutes that
are not :00 when the cadence is approximate.

## Action

1. Call `schedule` with:
   - `action`: `"create"`
   - `cron`: the expression from the table above
   - `prompt`: the parsed prompt, verbatim (a slash command is passed through unchanged)
2. Briefly confirm: what's scheduled, the cron expression, the human-readable cadence,
   and how to cancel it — `schedule` with `action: "list"` to find the id, then
   `action: "delete"`. Note the important limit: a schedule only fires **while the app
   is running**; nothing re-arms it in the background, and a fire whose moment passed
   more than five minutes ago is skipped rather than replayed. Say this plainly if the
   user asked for something overnight or daily.
3. **Then immediately execute the parsed prompt now** — don't wait for the first cron
   fire. If it's a slash command, invoke it via the Skill tool; otherwise act on it
   directly.

## Input

The user's argument text follows (may be empty).
