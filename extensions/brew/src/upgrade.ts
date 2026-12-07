/**
 * Upgrade command: upgrades all outdated packages.
 *
 * Runs the upgrade as a background task. Raycast selects the task in Root Search, which shows its
 * progress and result and can cancel it.
 */

import { startUpgradeTask } from "./utils/upgrade-task";

export default async function Main() {
  await startUpgradeTask();
}
