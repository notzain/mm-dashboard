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
   - Follow the `generative_ui` skill guidelines (Tailwind CDN, semantic theme
     variables, clean interactive states for buttons/tabs/forms).
   - Keep the mockup faithful to the target layout, information hierarchy, and
     widget states—not just generic placeholder text.

2. **Present & Gather Feedback**:
   - Link the HTML mockup artifact in your response.
   - Ask the user what they want adjusted (layout, density, colors, controls, or
     data displayed) before writing the production UI code.

3. **Proceed to Implementation**:
   - Once the user approves or specifies adjustments, implement the real UI in
     the project's framework (e.g., Slint, Qt, Svelte, React).
   - Skip the mockup step only if the user explicitly asks to skip it or for
     trivial 1-line styling/text tweaks.
