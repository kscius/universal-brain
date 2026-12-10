import { loadConfig } from "@universal-brain/config";
import { createFilesystemObjectStore } from "@universal-brain/raw-storage";
import { createBackup, createBackupPool, restoreBackup } from "./engine.js";
import { BackupError } from "./paths.js";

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
        encryptionKey: config.backupEncryptionKey,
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
        encryptionKey: config.backupEncryptionKey,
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
  if (error instanceof BackupError) {
    process.stderr.write(`${error.name} ${error.code}\n`);
  } else {
    const name = error instanceof Error ? error.name : "Error";
    process.stderr.write(`${name}\n`);
  }
  process.exitCode = 1;
});
