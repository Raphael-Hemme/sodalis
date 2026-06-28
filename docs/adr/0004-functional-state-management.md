# ADR 0004 — Functional State Management Pattern

- **Status:** Accepted (signed off 2026-06-27)
- **Date:** 2026-06-26 (accepted 2026-06-27)
- **Amends:** ADR 0002 (LLM Engine abstraction), ADR 0003 (Hierarchical memory). Reinforces
  ADR 0001.

### Decisions confirmed with the user (2026-06-27)

- **One unified `EngineState` + single store** (not separate stores per concern) — active persona,
  model, and transcript are facets of one session, so `switch-persona`'s cross-cutting effect (clear
  buffer + rescope memory + maybe set model) stays atomic in one reducer.
- **Active backend is a `backendId` key** resolved against an injected adapter catalog — state stays
  plain serializable data (reinforces ADR 0001's client/server seam).
- **Runtime CRUD of personas / memories / session logs** is in scope as a near-term need. It is
  handled by **repository ports**, not by growing the reducer — see "Persisted-entity CRUD" below.

## Context

ADRs 0002/0003 and the first scaffold claimed a "functional-leaning" style but, in the stateful
components, delivered **OOP with the `class` keyword removed**. A factory function stood in for a
constructor, `set*` methods stood in for setters, and a closed-over `let` variable stood in for a
private field. The returned object still has identity, still holds mutable state, and still bundles
that state with the operations licensed to change it — which is the defining shape of OOP regardless
of whether `class` appears in the source.

This ADR names that anti-pattern so it does not recur, and defines a **single shared store/reducer
pattern** that other ADRs reference instead of each re-deriving its own closure-based mutation.

## The anti-pattern: "closures pretending to be classes"

A factory is OOP-in-disguise when **all three** hold:

- **(a)** it closes over one or more mutable variables (`let x = …`);
- **(b)** its primary interface is imperative mutators (`setX`, `switchTo`, `add`, …);
- **(c)** it bundles that state and the operations on it into one returned object.

If all three are true, calling it "functional" because there's no `class` keyword is self-deception.
(a)+(b)+(c) is an object with private fields and methods.

**Not the anti-pattern** (leave these alone):

- Factories that hold **no** mutable state and just wire config into pure functions (e.g. an adapter
  that builds requests). Data in → behaviour out.
- **Ports to external storage** (repositories). Their job is to wrap a database; the mutation lives
  in the store they front, not in application state-over-time.
- Plain pure functions and data-in/data-out loaders/parsers.

The goal is **accuracy, not converting every factory on principle.** Only things that manage _state
over time_ become reducers.

## Decision

### One generic store primitive (the single sanctioned mutable cell)

We do not pretend mutation vanishes. We **confine** it to one tiny, generic, well-understood
primitive — the analogue of a Redux store — and keep all domain logic pure around it.

```ts
export interface Store<S, A> {
  getState(): S;
  dispatch(action: A): S; // returns the new state
  subscribe(listener: (state: S) => void): () => void; // returns an unsubscribe fn
}

export function createStore<S, A>(reducer: (state: S, action: A) => S, initial: S): Store<S, A>;
```

`createStore` holds the _only_ permitted `let state`. Every domain component shares this one
primitive instead of hand-rolling its own closure. Reducers are pure: `(state, action) => state`, no
mutation, always a new value.

### State is plain, immutable, named data

Application state-over-time for the engine is one value with its own type — not three scattered
`let`s in `ChatEngine`/`ModelRegistry`/`PersonaRegistry`:

```ts
export interface EngineState {
  readonly activePersonaId: string;
  readonly backendId: string; // key into the injected adapter catalog
  readonly model: string;
  readonly buffer: readonly ChatMessage[]; // the conversation transcript
}
```

Note this is **serializable plain data** — which directly reinforces ADR 0001: the engine's state
can cross a process boundary to a future TUI/Electron client unchanged. Adapter and repository
_instances_ are injected dependencies, never stored in state; state holds a
`backendId`/`activePersonaId` _key_ that the orchestrator resolves against an immutable catalog.

### Transitions are a discriminated union + a pure reducer

```ts
export type EngineAction =
  | { type: "record-turn"; user: string; assistant: string }
  | { type: "switch-persona"; personaId: string; model?: string }
  | { type: "set-model"; model: string }
  | { type: "set-backend"; backendId: string; model: string }
  | { type: "reset-buffer" };

export function engineReducer(state: EngineState, action: EngineAction): EngineState;
// e.g. "switch-persona" => { ...state, activePersonaId, model ?? state.model, buffer: [] }
//      "record-turn"     => { ...state, buffer: [...state.buffer, user, assistant] }
```

### Effects live at the edge, never in the reducer

I/O (LLM streaming, KV access, compression) is **not** a reducer concern. The orchestrator
(`ChatEngine`) reads `store.getState()`, runs effects, then **dispatches an action to record the
result**. Example `send`:

1. read state → resolve persona (from injected catalog) + model;
2. assemble messages, `await compress(...)`, stream `adapter.generate(...)` (effects);
3. `store.dispatch({ type: "record-turn", user, assistant })` (pure transition).

`switchPersona` collapses to validation + a single `dispatch({ type: "switch-persona", … })`. The
persona-scoped memory repo is **derived** from `state.activePersonaId` on demand — no mutable
`personaMemory` cell.

### Consumers read state and subscribe — they don't touch dispatch internals

A View (CLI/TUI) calls `engine.getState()` / `engine.subscribe(...)` to render, and calls intent
methods (`send`, `switchPersona`) which dispatch internally. Consumers never see the reducer or hold
their own copy of mutable engine state.

## Audit verdicts

| Component                                                                                   | (a) mutable closure                      | (b) mutator API                                  | (c) bundles state+ops | Verdict                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createModelRegistry`                                                                       | yes (`let model/adapter`)                | yes (`setModel/setAdapter`)                      | yes                   | **OOP-in-disguise → dissolve into `EngineState` (backendId, model) + `set-model`/`set-backend` actions; adapters become an injected immutable catalog**                                                                                                                             |
| `createPersonaRegistry`                                                                     | yes (`let activeId`)                     | yes (`switchTo`)                                 | yes                   | **Split: persona _catalog_ loading is data-in/data-out (keep as pure async loader → immutable lookup); active selection moves to `EngineState.activePersonaId` + `switch-persona` action**                                                                                          |
| `createChatEngine`                                                                          | yes (`let persona/personaMemory/buffer`) | yes (`switchPersona` mutates 3 cells)            | yes                   | **OOP-in-disguise → orchestrator over the store; holds no mutable cells; transitions via dispatch; effects at the edge**                                                                                                                                                            |
| `MemoryRepository` (in-memory + KV)                                                         | KV: no; in-memory: a `Map`               | no (`get/put/delete` = storage ops)              | it's a storage port   | **Fine as-is — port to storage, not app state. The in-memory `Map` is a deliberate DB stand-in. Keep the `CreateMemoryRepository` DI HOF (ADR 0003).**                                                                                                                              |
| "Memory hierarchy" (global/persona/reflection)                                              | —                                        | —                                                | —                     | **The _selection_ of active scope was the stateful part, and it lived wrongly in ChatEngine; fixed via `EngineState.activePersonaId` + derivation. Repositories themselves stay ports. Reflection (future) must dispatch actions / write to ports — never a bespoke mutable cell.** |
| `SkillRegistry` (stub)                                                                      | no                                       | no (`discover/activate` = load)                  | loader                | **Fine — data-in/data-out loader. If it later caches, the cache is a memoization detail or goes through the store; do not grow a bespoke mutable registry.**                                                                                                                        |
| `createOllamaAdapter`                                                                       | no (only `const base`)                   | no (`generate/listModels` pure request builders) | wires config          | **Fine — explicit negative case. No internal state-over-time. Leave alone.**                                                                                                                                                                                                        |
| `noopCompressor` / `ContextCompressor`                                                      | no                                       | no                                               | pure fn               | **Fine — pure function.**                                                                                                                                                                                                                                                           |
| `loadConfig`, `parsePersona`/`parseFrontmatter`, `applyExactQuery`/`buildRecord`, `collect` | no                                       | no                                               | pure                  | **Fine — pure helpers.**                                                                                                                                                                                                                                                            |

## Required ADR amendments

- **ADR 0002:** Replace the `ModelRegistry` object (with `setModel`/`setAdapter`) as the primary
  interface. The active backend + model become `EngineState` fields mutated by `set-model` /
  `set-backend` actions; available adapters become an injected immutable catalog
  (`Record<backendId, LLMEngine>`). `LLMEngine` and `createOllamaAdapter` are **unchanged**
  (adapters were already a correct negative case). Add a note that switching is now a dispatch, read
  per-request via `getState()`.
- **ADR 0003:** Clarify that `MemoryRepository` and the `CreateMemoryRepository` HOF are **ports and
  stay as-is** (not reducerized). What changes: the _active persona scope_ is read from
  `EngineState.activePersonaId`, and the persona-scoped repo is derived on demand rather than held
  in a mutable `personaMemory` cell. Global memory repo remains a stable injected dependency.
- **ADR 0001:** Add a reinforcing note — engine state is now plain serializable data, which eases
  the future move of the Engine/View boundary to a real process boundary.
- **Core Interfaces (plan):** `ChatEngine` gains `getState(): EngineState` and
  `subscribe(listener): () => void`; `ModelRegistry`/`PersonaRegistry` stateful objects are removed
  from the interface list and replaced by `EngineState`, `EngineAction`, `engineReducer`,
  `createStore`, plus a pure `loadPersonaCatalog(dir)` loader and an injected adapter catalog.

## Persisted-entity CRUD (personas, core/persona memories, session logs)

A local-first app will let the user **review / add / edit / delete** personas and memories at
runtime. This does **not** mean piling CRUD actions onto the reducer. The rule:

- **Persisted domain data lives behind repository ports; the store holds session state.**
  - Personas → a `PersonaRepository` port (the read-only catalog loader grows write ops:
    `create / update / delete / reload`). Source of truth: the `personas/` files.
  - Memories → the existing `MemoryRepository` ports already expose `put / delete / list / query`
    over global and persona scopes. Source of truth: Deno KV.
  - Session logs (future) → a `SessionLogRepository` port. Source of truth: KV.
- **CRUD calls are effects**, performed by the orchestrator/View against a port — never a pure
  reducer transition (the reducer does no I/O).
- **The store only gains, after a successful port write:**
  1. **session-state corrections** — e.g. deleting the active persona dispatches `switch-persona` to
     a fallback; clearing the active persona's memory may dispatch `reset-buffer`.
  2. **(later, optional) cached list projections** — if the UI needs live-updating lists, add
     read-only slices (e.g. `personaSummaries`) refreshed by a post-write dispatch. Defer until a
     View actually needs reactive lists (YAGNI).
- **Catalog is a reloadable snapshot, not a session constant.** Runtime persona CRUD means the
  persona/adapter catalog can change; `EngineState.activePersonaId` is a _key_ that must tolerate
  its target being edited or deleted (resolve defensively, fall back on miss).

This keeps the reducer pure, mutation confined to storage + the one store cell, and answers the "one
store?" question: **yes — because the CRUD weight sits in ports, not the reducer.**

## Consequences

- Mutation is confined to one generic, auditable primitive; all domain transitions are pure and
  unit-testable as `reducer(state, action)` cases.
- Engine state is serializable → friendlier to the ADR 0001 client/server seam.
- More indirection than direct method calls; a small `createStore` + reducer to maintain.
- Ports (repositories, adapters) are explicitly _out of scope_ for reducerization, preventing
  over-conversion.
- The detection criteria (a/b/c) give a concrete test to apply to any future "registry", "manager",
  or "store"-framed component before it's written.
