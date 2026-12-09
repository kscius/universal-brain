export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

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

function row(label: string, value: string): string {
  return `<tr><th>${text(label)}</th><td>${text(value)}</td></tr>`;
}

function document(body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Universal Brain</title>
</head>
<body>
<h1>Universal Brain</h1>
<p><a href="/search">Search</a> <a href="/snapshots">Snapshots</a></p>
${body}
</body>
</html>
`;
}

export function renderPage(model: PageModel): string {
  if (model.kind === "unreachable") {
    return document(
      "<p>The API could not be read. This page does not report the service as ready.</p>",
    );
  }
  const ready =
    model.ready === null
      ? "<p>Readiness could not be read.</p>"
      : `<p>${model.ready.status === "ready" ? "The API process reports ready." : "The API process reports not ready."}</p>
<table>
${row("postgres", model.ready.postgres)}
${row("pgvector", model.ready.pgvector)}
${row("redis", model.ready.redis)}
</table>`;
  const service =
    model.service === null
      ? "<p>Service identity could not be read.</p>"
      : `<table>
${row("name", model.service.name)}
${row("version", model.service.version)}
${row("milestone", model.service.milestone)}
</table>
<h2>Provider keys</h2>
<ul>
${model.service.providers
  .map(
    (provider) =>
      `<li>${text(provider.product)} (${text(provider.id)}): ${yesNo(provider.configured)}</li>`,
  )
  .join("\n")}
</ul>`;
  const capabilities =
    model.capabilities === null
      ? "<p>Provider capabilities could not be read.</p>"
      : `<h2>Capture</h2>
<ul>
${model.capabilities
  .map(
    (row) =>
      `<li>${text(row.id)}: supported ${yesNo(row.supported)}; live ${text(row.liveEventStream)}; history ${yesNo(row.historicalImport)}; attachments ${yesNo(row.attachments)}; files ${yesNo(row.fileChanges)}. ${text(row.gap)}</li>`,
  )
  .join("\n")}
</ul>`;
  const live = model.live
    ? "<p>The API liveness check returned live.</p>"
    : "<p>The API liveness check did not return live.</p>";
  return document(`${live}\n${ready}\n${service}\n${capabilities}`);
}
