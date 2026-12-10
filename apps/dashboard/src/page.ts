import { appDocument, escapeHtml } from "./shell.js";

export { escapeHtml };

export type Check = "ok" | "fail";

export interface ReadyView {
  readonly status: "ready" | "not_ready";
  readonly postgres: Check;
  readonly pgvector: Check;
  readonly redis: Check;
}

export interface ProviderFlag {
  readonly id: string;
  readonly product: string;
  readonly configured: boolean;
}

export interface ServiceView {
  readonly name: string;
  readonly version: string;
  readonly milestone: string;
  readonly providers: readonly ProviderFlag[];
}

export interface CapabilityView {
  readonly id: string;
  readonly supported: boolean;
  readonly liveEventStream: string;
  readonly historicalImport: boolean;
  readonly attachments: boolean;
  readonly fileChanges: boolean;
  readonly gap: string;
}

export type PageModel =
  | { readonly kind: "unreachable" }
  | {
      readonly kind: "status";
      readonly live: boolean;
      readonly ready: ReadyView | null;
      readonly service: ServiceView | null;
      readonly capabilities: readonly CapabilityView[] | null;
    };

function text(value: string): string {
  return escapeHtml(value);
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

function meter(label: string, value: Check): string {
  return `<div class="tile" data-check="${value}"><dt>${text(label)}</dt><dd>${text(value)}</dd></div>`;
}

function spec(label: string, value: string): string {
  return `<div><dt>${text(label)}</dt><dd>${text(value)}</dd></div>`;
}

function document(body: string): string {
  return appDocument({
    title: "Universal Brain",
    active: "status",
    main: `<header class="pagehead"><p class="kicker">Console</p><h1>Status</h1></header>
${body}`,
  });
}

export function renderPage(model: PageModel): string {
  if (model.kind === "unreachable") {
    return document(
      `<p class="notice">The API could not be read. This page does not report the service as ready.</p>`,
    );
  }
  const live = model.live
    ? `<p class="pulse" data-live="yes">The API liveness check returned live.</p>`
    : `<p class="pulse" data-live="no">The API liveness check did not return live.</p>`;
  const ready =
    model.ready === null
      ? `<p class="notice">Readiness could not be read.</p>`
      : `<section class="block" aria-labelledby="readiness">
<h2 id="readiness">Readiness</h2>
<p>${model.ready.status === "ready" ? "The API process reports ready." : "The API process reports not ready."}</p>
<dl class="tiles">
${meter("postgres", model.ready.postgres)}
${meter("pgvector", model.ready.pgvector)}
${meter("redis", model.ready.redis)}
</dl>
</section>`;
  const service =
    model.service === null
      ? `<p class="notice">Service identity could not be read.</p>`
      : `<section class="block" aria-labelledby="service">
<h2 id="service">Service</h2>
<dl class="identity">
<div><dt>name</dt><dd>${text(model.service.name)}</dd></div>
<div><dt>version</dt><dd>${text(model.service.version)}</dd></div>
<div><dt>milestone</dt><dd>${text(model.service.milestone)}</dd></div>
</dl>
</section>
<section class="block" aria-labelledby="providers">
<h2 id="providers">Provider Keys</h2>
<ul class="flags">
${model.service.providers
  .map(
    (provider) =>
      `<li data-on="${provider.configured ? "yes" : "no"}"><span>${text(provider.product)}</span><code>${text(provider.id)}</code><b>${yesNo(provider.configured)}</b></li>`,
  )
  .join("\n")}
</ul>
</section>`;
  const capabilities =
    model.capabilities === null
      ? `<p class="notice">Provider capabilities could not be read.</p>`
      : `<section class="block" aria-labelledby="capture">
<h2 id="capture">Capture</h2>
<ul class="log">
${model.capabilities
  .map(
    (row) =>
      `<li class="cap"><p class="cap-name">${text(row.id)}</p><dl class="spec">${spec("supported", yesNo(row.supported))}${spec("live", row.liveEventStream)}${spec("history", yesNo(row.historicalImport))}${spec("attachments", yesNo(row.attachments))}${spec("files", yesNo(row.fileChanges))}</dl><p class="meta">${text(row.gap)}</p></li>`,
  )
  .join("\n")}
</ul>
</section>`;
  return document(`${live}\n${ready}\n${service}\n${capabilities}`);
}
