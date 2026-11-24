---
name: local-issue-tracker
description: >-
  Use this skill whenever a new feature is proposed, planned, or started, or when
  managing the local `issues/` folder. Every new feature must be documented as a
  Markdown issue file in `issues/`, and deleted from `issues/` once the feature
  is completed and verified.
---

# Local Issue Tracker

This repository uses the local `issues/` directory instead of GitHub Issues to
track features.

## Rules

1. **Before implementing any new feature**:
   - Check `issues/` to see if an issue document already exists for it.
   - If not, create one at `issues/<NNN>-<kebab-case-slug>.md` (using the next
     3-digit number based on existing files in `issues/`, starting at `001`).
   - Include:
     - `# <Feature Title>`
     - `- **Status:** planned` (update to `in-progress` when work begins)
     - `- **Area:** <affected services/files>`
     - `## Summary`
     - `## Acceptance Criteria` (checklist)
     - `## Notes` (optional implementation details or open questions)

2. **While working on a feature**:
   - Set `Status` to `in-progress` and keep acceptance criteria or notes
     up to date if requirements change.

3. **When the feature is done**:
   - Verify the implementation and acceptance criteria are complete.
   - **Delete** the feature's `.md` file from `issues/` (do not move it to an
     archive folder and never delete `issues/README.md`).
