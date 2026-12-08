import {
  loadConfig,
  publicErrorText,
  secretMaterial,
} from "@universal-brain/config";
import { isHeartbeatFresh, readWorkerHeartbeat } from "./heartbeat.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const secrets = secretMaterial(config);
  let code = 1;
  try {
    const contents = await readWorkerHeartbeat();
    if (isHeartbeatFresh(contents, config.workerCheckIntervalMs)) {
      process.stdout.write("ready\n");
      code = 0;
    } else {
      process.stdout.write("not_ready\n");
    }
  } catch (error) {
    process.stderr.write(`${publicErrorText(error, secrets)}\n`);
    process.stdout.write("not_ready\n");
  }
  process.exit(code);
}

void main();
