<!--
  Built-in skill. Name and description are registered in code at
  packages/core/src/plugin/skill.ts. The body below becomes the skill's content.
-->

# Skillify — capture this session as a reusable skill

You are capturing this session's repeatable process as a reusable skill, saved as a
`SKILL.md` file that will be discovered automatically in future sessions.

## Step 1: Analyze the Session

Before asking any questions, review this conversation and identify:
- What repeatable process was performed.
- What the inputs/parameters were.
- The distinct steps, in order.
- The success artifact/criteria for each step (e.g. not just "writing code," but "an
  open PR with CI passing").
- Where the user corrected or steered you — these encode important preferences.
- What tools and permissions were needed, and whether any subagents (`task`) were used.

## Step 2: Interview the User

Use the `question` tool for ALL questions — never ask via plain text. Iterate as many
rounds as needed until the user is happy. The user always has a freeform option to
type edits, so do not add your own "needs tweaking" choice — offer only substantive
options.

**Round 1 — high level**: Propose a `name` (kebab-case) and one-line `description`.
Ask the user to confirm or rename. Confirm the skill's goal and success criteria.

**Round 2 — shape**:
- Present the high-level steps you identified as a numbered list.
- If the skill needs arguments, propose them based on what you observed.
- Decide inline vs. forked execution: forked (run the steps in a `task` subagent) suits
  self-contained work needing no mid-process input; inline suits work the user wants to
  steer as it goes.
- Ask where to save it. Suggest a default based on context:
  - **This project** — `.trapgaint/skill/<name>/SKILL.md` (or `.trapgaint/skills/...`),
    for workflows specific to this repo.
  - **Personal / global** — a `SKILL.md` under a directory listed in the user's
    trapgaint config `skills.paths` (or `~/.config/trapgaint/skill/<name>/SKILL.md`),
    to follow them across projects. If no global skills directory is configured, offer
    to add one to their trapgaint config.

**Round 3 — per step** (only where not obvious): for each major step ask what it
produces that later steps need, what proves it succeeded, whether the user must confirm
before irreversible actions, and which steps could run in parallel.

**Round 4 — triggers**: confirm when this skill should be invoked and the trigger
phrases for its description (e.g. "Use when the user wants to cherry-pick a PR to a
release branch. Examples: 'cherry-pick to release', 'CP this PR'.").

Stop interviewing once you have enough. Do not over-ask for simple processes.

## Step 3: Write the SKILL.md

Create the directory and file at the chosen location, in this format:

```markdown
---
name: <skill-name>
description: <one-line description, including when to use it and trigger phrases>
---

# <Skill Title>

<What this skill does.>

## Inputs
- `<arg>`: description (omit the section if there are no arguments)

## Steps
1. ...
2. ...

## Rules / gotchas
- ...
```

Only the `name` and `description` frontmatter fields are read by trapgaint; keep the
rest in the body. Match the observed process faithfully, and bake in the user's
corrections as explicit rules.

## Step 4: Confirm

Tell the user the file path, and that the skill will be available automatically the
next time trapgaint scans skills for that location (a fresh session, or after a reload).

## Input

An optional short description of what to capture follows (may be empty).
