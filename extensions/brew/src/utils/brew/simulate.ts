/**
 * Simulated brew commands for the "Simulate Upgrades" preference.
 *
 * Stands in for the commands that change the installation (`update`, `fetch`, `upgrade`) so the
 * upgrade flow can be exercised repeatedly without touching Homebrew. It reports progress the way
 * the real commands do and honors cancellation.
 */

import { setTimeout as sleep } from "node:timers/promises";

import { ExecResult } from "../types";
import { BrewProgress, ProgressCallback } from "./progress";

const STEP_MS = 700;

function abortError(): Error {
  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  return error;
}

async function step(cancel: AbortSignal | undefined, onProgress: ProgressCallback | undefined, progress: BrewProgress) {
  if (cancel?.aborted) throw abortError();
  onProgress?.(progress);
  try {
    await sleep(STEP_MS, undefined, { signal: cancel });
  } catch {
    throw abortError();
  }
}

/** Simulates `brew <cmd>`, taking a few seconds per package. */
export async function simulateBrewWithProgress(
  cmd: string,
  onProgress?: ProgressCallback,
  cancel?: AbortSignal,
): Promise<ExecResult> {
  const [verb, ...rest] = cmd.split(/\s+/);
  const names = rest.filter((arg) => !arg.startsWith("--"));

  switch (verb) {
    case "update":
      for (let index = 0; index < 3; index++) {
        await step(cancel, onProgress, { phase: "starting", message: "Updating Homebrew… (simulated)" });
      }
      break;
    case "fetch":
      for (const [index, name] of names.entries()) {
        const percentage = Math.round(((index + 1) / names.length) * 100);
        await step(cancel, onProgress, {
          phase: "downloading",
          message: `Downloading ${name} (simulated)`,
          percentage,
        });
      }
      break;
    case "upgrade": {
      const name = names[0] ?? "package";
      for (const phase of ["downloading", "verifying", "extracting", "installing", "linking", "cleaning"] as const) {
        await step(cancel, onProgress, {
          phase,
          message: `${phase[0].toUpperCase()}${phase.slice(1)} ${name} (simulated)`,
        });
      }
      break;
    }
    default:
      throw new Error(`Cannot simulate brew ${verb}`);
  }

  return { stdout: "", stderr: "" };
}
