export const RESOURCE_PROFILE_NAMES = [
  "lite",
  "standard",
  "performance",
] as const;

export type ResourceProfileName = (typeof RESOURCE_PROFILE_NAMES)[number];

export interface ServiceCap {
  readonly cpus: number;
  readonly memoryMb: number;
}

export interface ResourceProfile {
  readonly name: ResourceProfileName;
  readonly measured: false;
  readonly workerBatch: number;
  readonly postgres: ServiceCap;
  readonly redis: ServiceCap & { readonly maxMemoryMb: number };
  readonly api: ServiceCap;
  readonly worker: ServiceCap;
  readonly mcp: ServiceCap;
}

const PROFILES: Record<ResourceProfileName, ResourceProfile> = {
  lite: {
    name: "lite",
    measured: false,
    workerBatch: 5,
    postgres: { cpus: 0.5, memoryMb: 512 },
    redis: { cpus: 0.25, memoryMb: 192, maxMemoryMb: 128 },
    api: { cpus: 0.5, memoryMb: 384 },
    worker: { cpus: 0.5, memoryMb: 384 },
    mcp: { cpus: 0.5, memoryMb: 384 },
  },
  standard: {
    name: "standard",
    measured: false,
    workerBatch: 10,
    postgres: { cpus: 1.5, memoryMb: 1024 },
    redis: { cpus: 0.5, memoryMb: 384, maxMemoryMb: 256 },
    api: { cpus: 1, memoryMb: 768 },
    worker: { cpus: 1, memoryMb: 768 },
    mcp: { cpus: 1, memoryMb: 768 },
  },
  performance: {
    name: "performance",
    measured: false,
    workerBatch: 10,
    postgres: { cpus: 2, memoryMb: 2048 },
    redis: { cpus: 1, memoryMb: 768, maxMemoryMb: 512 },
    api: { cpus: 2, memoryMb: 1536 },
    worker: { cpus: 2, memoryMb: 1536 },
    mcp: { cpus: 2, memoryMb: 1536 },
  },
};

export function isResourceProfileName(
  value: string,
): value is ResourceProfileName {
  return (RESOURCE_PROFILE_NAMES as readonly string[]).includes(value);
}

export function resourceProfile(name: ResourceProfileName): ResourceProfile {
  return PROFILES[name];
}
