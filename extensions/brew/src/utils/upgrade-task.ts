/**
 * The upgrade as a background task, shared by Upgrade All and Show Upgrades.
 *
 * Raycast returns to Root Search once the task starts, and lists it there with its progress and
 * result, where it can be cancelled. Both commands use the same task id, so Raycast refuses to
 * start an upgrade while the other command's one still runs: Homebrew does not support concurrent
 * upgrades.
 */

import { BackgroundTask, showToast, Toast } from "@raycast/api";
import { brewUpgradeOutdated, upgradeKey, type UpgradePackage, type UpgradeSummary } from "./brew";
import { ensureError } from "./errors";
import { actionsLogger } from "./logger";
import { markOutdatedSnapshotDirty } from "./outdated-dirty";
import { preferences } from "./preferences";
import { formatCount } from "./text";

/**
 * Thrown from the background task when the run was canceled or packages failed, so Root Search lists
 * it that way, with the failed packages as its message.
 */
class UpgradeIncompleteError extends Error {
  constructor(summary: UpgradeSummary) {
    super(
      summary.canceled ? "Upgrade canceled" : `Failed to upgrade ${summary.failed.map((pkg) => pkg.name).join(", ")}`,
    );
    // Raycast lists a task that throws an AbortError as cancelled
    this.name = summary.canceled ? "AbortError" : "UpgradeIncompleteError";
  }
}

function withDetail(step: string, detail?: string): string {
  return detail ? `${step}: ${detail}` : step;
}

/** Runs the upgrade as a background task. `onRunning` is called once Raycast started it. */
function runUpgradeTask(selection: UpgradePackage[] | undefined, onRunning: () => void): Promise<UpgradeSummary> {
  return BackgroundTask.run({ id: "upgrade", title: "Upgrading Homebrew packages" }, async (task) => {
    onRunning();
    let total = 0;
    let finished = 0;
    let step = "Upgrading";
    let inRun = new Set<string>();

    try {
      const summary = await brewUpgradeOutdated({
        greedy: preferences.greedyUpgrades,
        cancel: task.signal,
        selection,
        onEvent: (event) => {
          switch (event.type) {
            case "update":
              task.update("Updating Homebrew…");
              break;
            case "check":
              task.update("Checking for upgrades…");
              break;
            case "start":
              total = event.packages.length;
              // The counter denominator. Pinned packages are reported as
              // skipped but were filtered out before the run, so they are not
              // in here — count only what the run actually attempts.
              inRun = new Set(event.packages.map(upgradeKey));
              break;
            case "prefetch":
              step = `Downloading ${formatCount(total, "package")}`;
              task.update(withDetail(step, event.progress?.message));
              break;
            case "package":
              if (event.status === "upgrading" && event.progress) {
                task.update(withDetail(step, event.progress.message));
              } else if (event.status === "upgrading") {
                step = `Upgrading ${event.package.name} (${finished + 1}/${total})`;
                task.update(step);
              } else if (inRun.has(upgradeKey(event.package))) {
                // Terminal status for a package this run attempted. A runtime
                // decline counts; a pinned skip does not, because it was never
                // in the denominator.
                finished += 1;
              }
              break;
          }
        },
      });
      if (summary.canceled || summary.failed.length > 0) {
        throw new UpgradeIncompleteError(summary);
      }
      task.update(
        summary.upgraded.length === 0
          ? "Nothing to upgrade"
          : `Upgraded ${formatCount(summary.upgraded.length, "package")}`,
      );
      return summary;
    } finally {
      // Whatever happened, the run changed what is outdated — its own
      // `brew update` alone can, even on cancellation or failure. Mark the
      // cached snapshot stale so the next launch waits for fresh data
      // instead of flashing the pre-run list.
      markOutdatedSnapshotDirty();
    }
  });
}

/**
 * Starts the upgrade of `selection`, or of everything outdated, as a background task.
 *
 * Resolves `true` once the task runs, and `false` after showing a toast when Raycast refused to
 * start it, for example while another upgrade runs. The command is still open at that point, so
 * the toast shows. The outcome of a started task is shown in Root Search.
 */
export async function startUpgradeTask(selection?: UpgradePackage[]): Promise<boolean> {
  actionsLogger.log("Starting upgrade process");
  let markRunning!: () => void;
  const running = new Promise<true>((resolve) => (markRunning = () => resolve(true)));
  const run = runUpgradeTask(selection, markRunning);
  run.catch((err: unknown) => {
    if (err instanceof UpgradeIncompleteError) return;
    const error = ensureError(err);
    actionsLogger.error("Upgrade failed", { name: error.name, message: error.message });
  });

  try {
    // The task calls `markRunning` first, so a run that rejects before it never started
    return await Promise.race([running, run.then(() => true)]);
  } catch (err) {
    await showToast({
      style: Toast.Style.Failure,
      title: "Could Not Start Upgrade",
      message: ensureError(err).message,
    });
    return false;
  }
}
