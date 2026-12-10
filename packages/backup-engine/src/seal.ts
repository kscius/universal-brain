import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { BackupError } from "./paths.js";

const MAGIC = Buffer.from("ubk1");
const IV_BYTES = 12;
const TAG_BYTES = 16;

export function sealBytes(key: Uint8Array, plain: Uint8Array): Buffer {
  const sealer = createSealer(key);
  return Buffer.concat([sealer.header, sealer.push(plain), sealer.finish()]);
}

export function createSealer(key: Uint8Array): {
  readonly header: Buffer;
  push(chunk: Uint8Array): Buffer;
  finish(): Buffer;
} {
  assertKey(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  return {
    header: Buffer.concat([MAGIC, iv]),
    push(chunk: Uint8Array): Buffer {
      return cipher.update(chunk);
    },
    finish(): Buffer {
      return Buffer.concat([cipher.final(), cipher.getAuthTag()]);
    },
  };
}

export function openSealed(key: Uint8Array, stored: Uint8Array): Buffer {
  assertKey(key);
  const data = Buffer.from(stored);
  const header = MAGIC.length + IV_BYTES + TAG_BYTES;
  if (data.length < header || !data.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new BackupError("backup_key_rejected");
  }
  const iv = data.subarray(MAGIC.length, MAGIC.length + IV_BYTES);
  const tag = data.subarray(data.length - TAG_BYTES);
  const body = data.subarray(MAGIC.length + IV_BYTES, data.length - TAG_BYTES);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError("backup_key_rejected");
  }
}

function assertKey(key: Uint8Array): void {
  if (key.byteLength !== 32) throw new BackupError("backup_key_rejected");
}
