---
name: ui-mockup-first
description: >-
  Use this skill whenever a task involves creating, redesigning, or significantly
  modifying user interface (UI) layouts, screens, or components. Before writing
  application UI code, first create a self-contained HTML mockup artifact to
  gather quick visual feedback from the user.
---

# UI Mockup First

Before implementing any new UI screen, layout, or major visual change in code,
create a quick, self-contained HTML mockup artifact so the user can review and
approve the layout, hierarchy, and interactions first.

## Workflow

1. **Create an HTML Mockup Artifact**:
   - Write a self-contained `.html` file in the conversation's artifact directory
     using `write_file` with `ArtifactMetadata` (`UserFacing: true`,
     `RequestFeedback: false`).
   - Follow the `generative_ui` skill guidelines:
     - **CRITICAL (CSP)**: All external CDNs (including `https://cdn.tailwindcss.com`) are **blocked by CSP** in the artifact viewer. Always use the allowlisted gstatic Tailwind script instead:
       `<script src="https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js"></script>`
     - Use the host-injected semantic theme variables (`--background`, `--card`, `--border`, `--card-border`, `--foreground`, `--muted-foreground`, `--primary`, `--accent`) and **never** declare local `:root` color overrides or `100vh` / `h-screen` on top-level containers.
     - Give `<canvas>` / interactive stage containers explicit CSS height/min-height so they never collapse to `0px`.
   - Keep the mockup faithful to the target layout, information hierarchy, and
     widget states—not just generic placeholder text.
   - **Minimal, non-AI copy**: Avoid overexplaining—skip verbose paragraphs,
     parenthetical examples, or hand-holding subtitles. A short one-line hint
     is fine where format matters (e.g. `One .ics or webcal:// URL per line.`),
     otherwise use terse, functional labels.
   - **Always accommodate different grid sizes**: When mocking up dashboard
     widgets or grid layouts, include previews across relevant grid sizes
     (e.g., `1×1`, `2×1`, `4×1`, `2×2`, `4×2`, `1×4`, and both 16:9 horizontal
     and 9:16 vertical orientations where applicable).

2. **Present & Gather Feedback**:
   - Link the HTML mockup artifact in your response.
   - Ask the user what they want adjusted (layout, density, colors, controls, or
     data displayed) before writing the production UI code.
   - **Iterate on the mockup for any feedback**: If the user picks an option with
     changes or requests adjustments (e.g., "I like C, but make it bigger"),
     update the HTML mockup artifact first and re-present it—do not treat
     feedback on a choice as approval to move to implementation.
   - **Do not exit the mockup stage unless the user explicitly specifies so**:
     Never proceed to editing production UI files (or planning/inspecting for
     implementation) until the user gives an unambiguous go-ahead with no
     pending visual changes.

3. **Proceed to Implementation**:
   - Only once the user explicitly specifies to proceed, implement the real UI in
     the project's framework (e.g., Slint, Qt, Svelte, React, or vanilla HTML/CSS/JS).
   - Skip the mockup step only if the user explicitly asks to skip it or for
     trivial 1-line styling/text tweaks.
