import { sha256Hex } from "./content.js";
import { DomainError } from "./errors.js";
import type {
  DecisionStatus,
  EpistemicStatus,
  ExtractedRecord,
  KnowledgeEntity,
  KnowledgeLayer,
  KnowledgeRelation,
} from "./ports.js";

const MAX_BLOCKS = 32;
const MAX_STATEMENT = 2000;
const LAYERS: readonly KnowledgeLayer[] = [
  "episodic",
  "project",
  "decision",
  "architectural",
  "semantic",
  "procedural",
];

const ARCHITECTURE = /^@architecture\s+(\S+)\s+depends on\s+(\S+)\s*$/;
const ENTITY = /^@entity\s+(\S+)\s+kind=([A-Za-z0-9._-]{1,64})\s*$/;
const FACT = /^@fact\s+(.+?)\s+\|\s+(.+?)\s+\|\s+(.+)$/;
const TAGGED = /^@(episode|project|decision|procedure)\s+(\S.*)$/;

interface Fields {
  readonly status: string | null;
  readonly context: string | null;
  readonly alternatives: string | null;
  readonly rationale: string | null;
  readonly confidence: string | null;
  readonly steps: readonly string[];
}

type Directive =
  | { readonly kind: "episode"; readonly statement: string }
  | { readonly kind: "project"; readonly statement: string }
  | { readonly kind: "decision"; readonly statement: string }
  | { readonly kind: "procedure"; readonly statement: string }
  | {
      readonly kind: "architecture";
      readonly fromName: string;
      readonly toName: string;
    }
  | {
      readonly kind: "entity";
      readonly name: string;
      readonly entityKind: string;
    }
  | {
      readonly kind: "fact";
      readonly subject: string;
      readonly predicate: string;
      readonly objectText: string;
    };

export function isTextMedia(mediaType: string): boolean {
  return mediaType.startsWith("text/") || mediaType === "application/json";
}

export function parseKnowledgeLayer(
  value: string | undefined,
): KnowledgeLayer | null {
  if (value === undefined || value === "") return null;
  if (LAYERS.includes(value as KnowledgeLayer)) return value as KnowledgeLayer;
  throw new DomainError("layer_rejected");
}

export function parseSearchText(value: string | undefined): string {
  const text = value?.normalize("NFKC").trim() ?? "";
  if (text.length < 1 || text.length > 200) {
    throw new DomainError("search_rejected");
  }
  return text;
}

export function knowledgeRecordId(
  projectId: string,
  sourceObjectId: string,
  index: number,
  layer: KnowledgeLayer,
): string {
  return uuidFromSha256(`${projectId}|${sourceObjectId}|v1|${index}|${layer}`);
}

export function childId(recordId: string, material: string): string {
  return uuidFromSha256(`${recordId}|${material}`);
}

export function extractRulesV1(text: string): readonly ExtractedRecord[] {
  const parsed: ExtractedRecord[] = [];
  for (const block of text.split(/\n[ \t]*\n/)) {
    if (parsed.length >= MAX_BLOCKS) break;
    const record = parseBlock(block.trim());
    if (record) parsed.push(record);
  }
  if (parsed.length > 0) return parsed;
  const statement = clip(text.trim());
  if (!statement) return [];
  return [observedEpisode(statement)];
}

function parseBlock(block: string): ExtractedRecord | null {
  if (!block || block.includes("\u0000")) return null;
  const lines = block.split("\n");
  const head = lines[0]?.trim() ?? "";
  const directive = classifyHead(head);
  if (!directive) return null;
  return materialize(directive, parseFields(lines.slice(1)));
}

function classifyHead(line: string): Directive | null {
  const architecture = ARCHITECTURE.exec(line);
  if (architecture?.[1] && architecture[2]) {
    return {
      kind: "architecture",
      fromName: architecture[1],
      toName: architecture[2],
    };
  }
  const entity = ENTITY.exec(line);
  if (entity?.[1] && entity[2]) {
    return { kind: "entity", name: entity[1], entityKind: entity[2] };
  }
  const fact = FACT.exec(line);
  if (fact?.[1] && fact[2] && fact[3]) {
    return {
      kind: "fact",
      subject: fact[1].trim(),
      predicate: fact[2].trim(),
      objectText: fact[3].trim(),
    };
  }
  const tagged = TAGGED.exec(line);
  const kind = tagged?.[1];
  const statement = tagged?.[2]?.trim();
  if (!statement) return null;
  if (
    kind === "episode" ||
    kind === "project" ||
    kind === "decision" ||
    kind === "procedure"
  ) {
    return { kind, statement };
  }
  return null;
}

function materialize(
  directive: Directive,
  fields: Fields,
): ExtractedRecord | null {
  switch (directive.kind) {
    case "episode":
      return textRecord(
        "episodic",
        directive.statement,
        "observed",
        confidence(fields, 1),
        fields,
      );
    case "project":
      return textRecord(
        "project",
        directive.statement,
        "extracted",
        confidence(fields, 0.8),
        fields,
      );
    case "decision":
      return decisionRecord(directive.statement, fields);
    case "procedure":
      return procedureRecord(directive.statement, fields);
    case "architecture":
      return architectureRecord(directive.fromName, directive.toName, fields);
    case "entity":
      return entityRecord(directive.name, directive.entityKind, fields);
    case "fact":
      return factRecord(directive, fields);
    default: {
      const unreachable: never = directive;
      return unreachable;
    }
  }
}

function textRecord(
  layer: KnowledgeLayer,
  statement: string,
  status: EpistemicStatus,
  score: number,
  fields: Fields,
): ExtractedRecord | null {
  const clipped = clip(statement);
  if (!clipped) return null;
  return record(layer, clipped, status, score, fields, [], []);
}

function decisionRecord(
  statement: string,
  fields: Fields,
): ExtractedRecord | null {
  const clipped = clip(statement);
  if (!clipped) return null;
  const status = decisionStatus(fields.status);
  return {
    ...record(
      "decision",
      clipped,
      "extracted",
      confidence(fields, 0.8),
      fields,
      [],
      [],
    ),
    decisionStatus: status,
  };
}

function procedureRecord(
  title: string,
  fields: Fields,
): ExtractedRecord | null {
  const steps = fields.steps.map((step, index) => `${index + 1}. ${step}`);
  const statement = clip(
    steps.length > 0 ? `${title}\n${steps.join("\n")}` : title,
  );
  if (!statement) return null;
  return record(
    "procedural",
    statement,
    "extracted",
    confidence(fields, 0.8),
    fields,
    [],
    [],
  );
}

function architectureRecord(
  fromName: string,
  toName: string,
  fields: Fields,
): ExtractedRecord | null {
  if (!token(fromName) || !token(toName)) return null;
  const statement = clip(`${fromName} depends on ${toName}`);
  if (!statement) return null;
  const entities: KnowledgeEntity[] = [
    { name: fromName, kind: "component" },
    { name: toName, kind: "component" },
  ];
  const relations: KnowledgeRelation[] = [
    { fromName, toName, predicate: "depends_on" },
  ];
  return record(
    "architectural",
    statement,
    "extracted",
    confidence(fields, 0.8),
    fields,
    entities,
    relations,
  );
}

function entityRecord(
  name: string,
  kind: string,
  fields: Fields,
): ExtractedRecord | null {
  if (!token(name)) return null;
  const statement = clip(name);
  if (!statement) return null;
  return record(
    "semantic",
    statement,
    "extracted",
    confidence(fields, 0.8),
    fields,
    [{ name, kind }],
    [],
  );
}

function factRecord(
  directive: Extract<Directive, { kind: "fact" }>,
  fields: Fields,
): ExtractedRecord | null {
  if (
    !token(directive.subject) ||
    !token(directive.predicate) ||
    !token(directive.objectText)
  ) {
    return null;
  }
  const statement = clip(
    `${directive.subject} ${directive.predicate} ${directive.objectText}`,
  );
  if (!statement) return null;
  return {
    ...record(
      "semantic",
      statement,
      "extracted",
      confidence(fields, 0.8),
      fields,
      [],
      [],
    ),
    subject: directive.subject,
    predicate: directive.predicate,
    objectText: directive.objectText,
  };
}

function record(
  layer: KnowledgeLayer,
  statement: string,
  status: EpistemicStatus,
  score: number,
  fields: Fields,
  entities: readonly KnowledgeEntity[],
  relations: readonly KnowledgeRelation[],
): ExtractedRecord {
  return {
    layer,
    statement,
    subject: null,
    predicate: null,
    objectText: null,
    decisionStatus: null,
    context: clip(fields.context ?? "") || null,
    alternatives: clip(fields.alternatives ?? "") || null,
    rationale: clip(fields.rationale ?? "") || null,
    epistemicStatus: status,
    confidence: score,
    entities,
    relations,
  };
}

function observedEpisode(statement: string): ExtractedRecord {
  return {
    layer: "episodic",
    statement,
    subject: null,
    predicate: null,
    objectText: null,
    decisionStatus: null,
    context: null,
    alternatives: null,
    rationale: null,
    epistemicStatus: "observed",
    confidence: 1,
    entities: [],
    relations: [],
  };
}

function parseFields(lines: readonly string[]): Fields {
  const values = new Map<string, string>();
  const steps: string[] = [];
  for (const line of lines) {
    const match = /^([a-z]+):\s*(.*)$/.exec(line.trim());
    const key = match?.[1];
    const value = match?.[2]?.trim() ?? "";
    if (!key || !value) continue;
    if (key === "step") steps.push(value);
    else if (!values.has(key)) values.set(key, value);
  }
  return {
    status: values.get("status") ?? null,
    context: values.get("context") ?? null,
    alternatives: values.get("alternatives") ?? null,
    rationale: values.get("rationale") ?? null,
    confidence: values.get("confidence") ?? null,
    steps,
  };
}

function confidence(fields: Fields, fallback: number): number {
  if (!fields.confidence) return fallback;
  const score = Number(fields.confidence);
  if (!Number.isFinite(score) || score < 0 || score > 1) return fallback;
  return score;
}

function decisionStatus(value: string | null): DecisionStatus {
  if (value === "proposed" || value === "accepted" || value === "superseded") {
    return value;
  }
  return "proposed";
}

function token(value: string): boolean {
  return /^[^\s|]{1,200}$/.test(value) && !value.includes("\u0000");
}

function clip(value: string): string {
  const text = value.trim();
  if (!text || text.includes("\u0000")) return "";
  return text.slice(0, MAX_STATEMENT);
}

function uuidFromSha256(material: string): string {
  const hex = sha256Hex(Buffer.from(material, "utf8")).slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
