# ADR 0003 — Hierarchical Memory & Capability-Based Storage

- **Status:** Accepted
- **Date:** 2026-06-25 (revised 2026-06-28 to align with ADR 0004)

## Context

Sodalis needs memory that is both shared and persona-scoped, and that can grow from exact-match
lookups today to semantic (vector) search later — without an interface rewrite and without
speculative embedding APIs polluting the MVP.

## Decision

### Two layers

- **Global core memory** — facts shared across all personas; survives persona switches.
- **Persona-specific memory** — scoped to one persona; rebuilt (rescoped) on switch.

The conversation transcript is **not** memory: it is the ephemeral `buffer` field of `EngineState`
(ADR 0004), cleared by the `switch-persona`/`reset-buffer` actions to prevent personality bleed.
Only explicit facts are persisted to memory via the repository ports below.

### Storage interface (`src/engine/memory/memory-repository.ts`)

- `MemoryRepository` exposes `get / put / delete / query / list` and a read-only
  `capabilities: { semanticSearch: boolean }`.
- `MemoryQuery` carries `intent: "exact" | "semantic"` plus `key`, `tags`, `text`, `limit`. Backends
  that can't serve an intent throw `UnsupportedIntentError` (Deno KV → `semanticSearch: false`,
  semantic queries throw).
- **No embedding-specific methods** are added now. The interface stays honest about what's
  implemented today; a future vector backend flips the capability flag and answers
  `intent: "semantic"` with no interface change.

### Dependency injection

- The factory is a **higher-order function**:
  `CreateMemoryRepository = (scope) => MemoryRepository`.
- `ChatEngine` receives this and asks for scoped repositories; it never opens storage itself.
  Backends: `createInMemoryRepositoryFactory()` (MVP/tests) and
  `createKvMemoryRepositoryFactory(kv)` (Deno KV). Both share exact-match semantics via
  `applyExactQuery`.
- KV namespacing: `["global", key]` and `["persona", personaId, key]`, so the global namespace is
  untouched on persona switch.

## Consequences

- Persona switching rescopes persona memory while global memory persists.
- The same query API covers exact today and semantic tomorrow.
- Swapping storage backends is a one-line injection change at composition root.
- Identical query semantics across in-memory and KV backends (shared helpers) keep tests
  representative of production behaviour.

## Amendment (ADR 0004, 2026-06-27)

The ADR 0004 audit confirms `MemoryRepository` and the `CreateMemoryRepository` HOF are **ports to
storage and stay exactly as defined here** — they are not reducerized. What changes is only where
the _active scope_ lives:

- The active persona scope is read from `EngineState.activePersonaId` (the store), not from a
  mutable `personaMemory` cell in `ChatEngine`. The persona-scoped repository is **derived on
  demand** (`createMemory({ persona: activePersonaId })`); the global repository remains a stable
  injected dependency.
- Runtime memory CRUD (review/edit/delete core & persona memories, future session logs) uses the
  repository ports' `put / delete / list / query` as **effects**, with at most a follow-up store
  dispatch for session-state corrections — see ADR 0004 "Persisted-entity CRUD".
