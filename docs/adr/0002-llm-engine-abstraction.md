# ADR 0002 — LLM Engine Abstraction (Adapter Pattern)

- **Status:** Accepted
- **Date:** 2026-06-25 (revised 2026-06-28 to align with ADR 0004 and tagged streaming)

## Context

Sodalis uses local LLMs as its brain. Ollama is the first backend, but LM Studio and others must be
swappable without touching the orchestration logic. The abstraction must be shaped by what
`ChatEngine` needs — not by Ollama's HTTP API — or it will leak provider details and resist
replacement.

## Decision

- Define `LLMEngine` (`src/engine/llm/llm-engine.ts`) shaped by engine needs:
  - `generate(messages, opts): AsyncIterable<GenerateChunk>` — **streaming is the primitive**.
    Chunks are tagged `{ kind: "thinking" | "content"; text }`, so reasoning models can surface
    their thinking separately from the answer. `collect()` drains a stream to the content-only
    answer for non-streaming callers.
  - `listModels(): Promise<ModelInfo[]>` — enables in-backend model switching.
  - `warmup?(model)` — optional preload to avoid cold-start latency.
  - `id` — a stable backend identifier.
- **Tool-calling is deliberately omitted for now.** It will arrive later as another chunk kind /
  optional capability, not a retrofit of `generate()`.
- Implementations are **factory functions that hold no mutable state**:
  `createOllamaAdapter({ host })` maps the interface onto Ollama (`POST /api/chat` with
  `stream: true`, parsing NDJSON; models via `GET /api/tags`; `keep_alive` + `warmup`). A future
  `createLMStudioAdapter` slots in identically.
- **Active backend + model selection is state, not an object.** The active `{ backendId, model }`
  are fields of the unified `EngineState` (ADR 0004), changed via the `set-model` / `set-backend`
  actions. Available backends are an **injected immutable adapter catalog**
  (`ReadonlyMap<backendId, LLMEngine>`); state holds the `backendId` _key_ and the orchestrator
  resolves it against the catalog per request. The model name lives in state, never in an adapter.
  (This replaces an earlier `ModelRegistry` object whose `setModel`/`setAdapter` mutators over a
  closed-over `let` were the "closures pretending to be classes" anti-pattern — see ADR 0004.)

## Consequences

- `ChatEngine` depends only on the `LLMEngine` interface, the injected adapter catalog, and the
  store; backends are pluggable and selection is plain serializable data.
- The streaming-first, tagged-chunk shape gives responsive output and lets the View show reasoning
  (dimmed) without polluting conversation history — only `content` is recorded.
- Provider-specific request/response mapping is fully contained inside each adapter.
- Adding tool-calling later is an additive chunk kind, not a breaking interface change.

## Revision note (2026-06-28)

Body updated from the original draft to: (1) tagged `GenerateChunk` streaming +
`warmup`/`keep_alive` (reasoning models emitted large hidden `thinking`; the old
`AsyncIterable<string>` discarded it, so the UI showed nothing for minutes), and (2) the removal of
the `ModelRegistry` object in favour of `EngineState` + actions + an injected adapter catalog (ADR
0004). `LLMEngine`/`createOllamaAdapter` as adapters were always a correct "factory with no mutable
state" case.
