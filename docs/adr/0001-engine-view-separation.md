# ADR 0001 — Engine / View Separation

- **Status:** Accepted
- **Date:** 2026-06-25 (revised 2026-06-28 to align with ADR 0004)

## Context

Sodalis must run as a CLI today but evolve into a TUI and eventually an Electron frontend. If UI
concerns leak into the core logic (memory, LLM orchestration, personas), each new frontend becomes a
rewrite. We need a hard boundary between the **Engine** and the **View**, while not paying for
network/IPC machinery before any second frontend exists.

## Decision

- The **Engine** (`src/engine/**`) owns all logic: LLM orchestration, hierarchical memory, personas,
  context compression. Its public API is exposed by **factory functions** (notably
  `createChatEngine`) that wire injected dependencies into a record of operations and **hold no
  mutable state of their own** — state-over-time lives in one store (ADR 0004).
- The **View** (`src/cli/**`) is a thin client that imports and calls the Engine's public functions.
  For the MVP the boundary is an **in-process call boundary** — no HTTP/WebSocket transport yet.
- **The Engine's public functions are the contract.** Engine session state is a single plain,
  immutable, **serializable** `EngineState` value (ADR 0004); a future server wraps the same
  functions and the View becomes a remote client of an unchanged API — plain-data state and
  plain-data actions cross a process boundary cleanly.
- **One-way dependency rule:** the Engine must never import from `src/cli` (or any UI). Enforced by
  `deno task check:boundaries`, which fails CI on violation.
- **Coding style:** functional — plain immutable data and pure functions; dependencies passed
  explicitly; the single store/reducer primitive (ADR 0004) is the **only** sanctioned home for
  state-over-time.

## Consequences

- No transport/serialization code in the MVP (YAGNI), yet the seam for it is fixed.
- The Engine is testable headlessly, without any UI.
- Serializable plain-data state keeps the "client contract" honest, easing a later move to a real
  process boundary (server/Electron) without reshaping the API.
- The boundary guard is a coarse grep initially; it can graduate to an import-graph rule if needed.
