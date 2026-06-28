/**
 * Configuration loading. Pure: reads from an injected env reader so it can be
 * tested without touching the real environment.
 */

export interface Config {
  /** Active model name; overridable via SODALIS_MODEL. */
  model: string;
  /** Ollama base URL; overridable via SODALIS_OLLAMA_HOST. */
  ollamaHost: string;
  /** Deno KV path (undefined => default location). */
  kvPath?: string;
  /** Directory containing persona folders. */
  personaDir: string;
  /** How long the backend keeps a model loaded after a request (e.g. "30m", "-1"). */
  keepAlive: string;
}

export interface EnvReader {
  get(key: string): string | undefined;
}

const DEFAULTS = {
  model: "gemma4:12b-mlx",
  ollamaHost: "http://localhost:11434",
  personaDir: "personas",
  keepAlive: "30m",
} as const;

export function loadConfig(env: EnvReader = Deno.env): Config {
  return {
    model: env.get("SODALIS_MODEL") ?? DEFAULTS.model,
    ollamaHost: env.get("SODALIS_OLLAMA_HOST") ?? DEFAULTS.ollamaHost,
    kvPath: env.get("SODALIS_KV_PATH") ?? undefined,
    personaDir: env.get("SODALIS_PERSONA_DIR") ?? DEFAULTS.personaDir,
    keepAlive: env.get("SODALIS_KEEP_ALIVE") ?? DEFAULTS.keepAlive,
  };
}
