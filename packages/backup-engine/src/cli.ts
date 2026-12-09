import { loadConfig } from "@universal-brain/config";
import { createFilesystemObjectStore } from "@universal-brain/raw-storage";
import { createBackup, createBackupPool, restoreBackup } from "./engine.js";

const command = process.argv[2];
const backupId = process.argv[3];

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createBackupPool(config.databaseUrl);
  const objects = createFilesystemObjectStore(config.objectStorePath);
  try {
    if (command === "backup") {
      const result = await createBackup({
        pool,
        objects,
        objectRoot: config.objectStorePath,
        backupRoot: config.backupPath,
        retention: config.backupRetention,
      });
      process.stdout.write(`${result.backupId}\n`);
      return;
    }
    if (command === "restore") {
      if (!backupId) throw new Error("backup_id_required");
      await restoreBackup({
        pool,
        objects,
        objectRoot: config.objectStorePath,
        backupRoot: config.backupPath,
        backupId,
      });
      process.stdout.write(`${backupId}\n`);
      return;
    }
    throw new Error("backup_command_rejected");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const name = error instanceof Error ? error.name : "Error";
  process.stderr.write(`${name}\n`);
  process.exitCode = 1;
});
