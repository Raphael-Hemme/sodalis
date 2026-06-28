/**
 * Architecture guard: the Engine must never import from the View (UI) layer.
 * Fails (exit 1) if any file under src/engine imports from a path containing "/cli".
 *
 * Deliberately dependency-free (manual recursion, no @std/fs).
 */

const ENGINE_DIR = "src/engine";
const FORBIDDEN = /\bfrom\s+["'][^"']*\/cli(\/|["'])/;

async function* walkTs(dir: string): AsyncGenerator<string> {
  for await (const entry of Deno.readDir(dir)) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory) {
      yield* walkTs(path);
    } else if (entry.isFile && path.endsWith(".ts")) {
      yield path;
    }
  }
}

const violations: string[] = [];
for await (const path of walkTs(ENGINE_DIR)) {
  const text = await Deno.readTextFile(path);
  text.split(/\r?\n/).forEach((line, i) => {
    if (FORBIDDEN.test(line)) violations.push(`${path}:${i + 1}  ${line.trim()}`);
  });
}

if (violations.length > 0) {
  console.error("Engine→View boundary violations (engine must not import UI):");
  for (const v of violations) console.error("  " + v);
  Deno.exit(1);
}

console.log("✓ Engine/View boundary clean — no engine imports from src/cli.");
