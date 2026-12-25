import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TEMP_PREFIX: string = "prisma-safe-migrate-";

/**
 * Runs `fn` with a fresh temporary directory, removed afterwards whatever happens. The `finally` only
 * cleans up: errors are not caught and keep propagating.
 */
export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir: string = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
