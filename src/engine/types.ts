/**
 * Shared engine value types. Plain data only — no behaviour, no UI concerns.
 */

export type Role = "system" | "user" | "assistant";

export interface ChatMessage {
  role: Role;
  content: string;
}
