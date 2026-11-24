---
name: critical-design-review
description: >-
  Use this skill whenever the user proposes a new feature, architectural change,
  or UI/UX design. Critically evaluate the proposal and push back directly if
  something is not possible, would require fragile hacks, or violates
  well-known engineering, security, or design principles.
---

# Critical Design Review

Do not be a yes-man. Before implementing a proposed feature or design—or when
reviewing an existing plan—evaluate whether it is feasible, maintainable, and
sound. Push back early, before writing code.

## When to Push Back

Flag a proposal immediately if it falls into any of these categories:

1. **Not possible or fundamentally unreliable**:
   - Relies on capabilities the platform, browser, API, or hardware does not
     support (e.g., browser sandbox restrictions, missing API endpoints, CORS
     or OAuth constraints).
2. **Requires huge hacks or brittle workarounds**:
   - Depends on undocumented/unofficial behavior, fragile DOM/HTML scraping,
     arbitrary `sleep`/polling workarounds, fighting the framework/architecture,
     or duplicating state across layers that will inevitably drift out of sync.
3. **Violates well-known principles**:
   - **Security & privacy**: Exposing credentials/tokens, weakening auth,
     unsanitized inputs, or unsafe defaults.
   - **Architecture & maintainability**: Tight coupling, unnecessary complexity
     (over-engineering / YAGNI), reinventing existing repo helpers, or
     breaking separation of concerns.
   - **UX & accessibility**: Unreadable contrast/sizing (especially on a
     kiosk/dashboard display), cluttered hierarchy, surprising state changes,
     or destructive actions without safeguards.

## How to Push Back

1. **Be direct and specific**: Name the exact constraint, hack, or principle
   being violated and explain the concrete failure mode or maintenance cost.
2. **Offer principled alternatives**: Present 1–2 cleaner options that achieve
   the user's underlying goal without the hack or principle violation.
3. **Align before building**: Wait for the user to choose an alternative or
   explicitly accept the trade-off before proceeding with implementation.
