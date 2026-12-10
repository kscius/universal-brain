export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export type SectionId = "status" | "search" | "snapshots" | "systems" | "keys";

const SECTIONS: readonly {
  readonly id: SectionId;
  readonly href: string;
  readonly label: string;
}[] = [
  { id: "status", href: "/", label: "Status" },
  { id: "search", href: "/search", label: "Search" },
  { id: "snapshots", href: "/snapshots", label: "Snapshots" },
  { id: "systems", href: "/systems", label: "Systems" },
  { id: "keys", href: "/keys", label: "Keys" },
];

const STYLES = `
:root {
  color-scheme: dark;
  --bg: #0c1110;
  --bg-2: #161d1a;
  --ink: #f4efe6;
  --muted: #c8bba8;
  --faint: #b3a794;
  --line: rgba(244, 239, 230, 0.14);
  --brass: #e2b15a;
  --brass-ink: #1a1408;
  --ok: #b7dcc8;
  --bad: #f0b0a2;
  --bad-bg: rgba(240, 176, 162, 0.12);
  --serif: "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif;
  --sans: "Avenir Next", "Segoe UI Variable", "Segoe UI", sans-serif;
  --mono: ui-monospace, "SFMono-Regular", "Cascadia Code", Menlo, Consolas, monospace;
}
*, *::before, *::after { box-sizing: border-box; }
html { background: var(--bg); }
@media (pointer: fine) { html { overscroll-behavior: none; } }
body {
  margin: 0;
  min-height: 100dvh;
  font-family: var(--sans);
  font-size: 1rem;
  line-height: 1.5;
  color: var(--ink);
  background:
    radial-gradient(1100px 560px at -10% -20%, rgba(226, 177, 90, 0.16), transparent 58%),
    radial-gradient(820px 480px at 110% -10%, rgba(90, 130, 110, 0.2), transparent 52%),
    var(--bg);
  text-rendering: optimizeLegibility;
  -webkit-tap-highlight-color: transparent;
}
body::before {
  content: "";
  position: fixed;
  inset: 0;
  pointer-events: none;
  background-image:
    linear-gradient(rgba(244, 239, 230, 0.018) 1px, transparent 1px),
    linear-gradient(90deg, rgba(244, 239, 230, 0.018) 1px, transparent 1px);
  background-size: 56px 56px;
  mask-image: radial-gradient(ellipse at 30% 0%, #000 20%, transparent 72%);
}
a, button { cursor: pointer; touch-action: manipulation; }
a { color: var(--brass); }
button, input { font: inherit; }
::selection { background: var(--brass); color: var(--brass-ink); }
.skip {
  position: absolute;
  left: 1rem;
  top: -4rem;
  z-index: 20;
  background: var(--brass);
  color: var(--brass-ink);
  padding: 0.55rem 0.8rem;
  border-radius: 999px;
  text-decoration: none;
}
.skip:focus { top: calc(0.75rem + env(safe-area-inset-top)); }
.top {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 1.25rem;
  padding: calc(0.85rem + env(safe-area-inset-top)) calc(1.15rem + env(safe-area-inset-right)) 0.85rem calc(1.15rem + env(safe-area-inset-left));
  border-bottom: 1px solid var(--line);
  background: rgba(12, 17, 16, 0.9);
  backdrop-filter: blur(16px);
}
.brand {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  min-width: 0;
  color: var(--ink);
  text-decoration: none;
  font-family: var(--serif);
  font-size: 1.2rem;
  letter-spacing: -0.03em;
}
.brand em { font-style: italic; color: var(--brass); }
.glyph { display: block; color: var(--brass); flex: none; }
.nav { display: flex; gap: 1.15rem; min-width: 0; }
.nav a {
  color: var(--muted);
  text-decoration: none;
  border-bottom: 2px solid transparent;
  padding: 0.35rem 0;
  white-space: nowrap;
}
.nav a:hover { color: var(--ink); }
.nav a[aria-current="page"] { color: var(--ink); border-bottom-color: var(--brass); }
.nav a:focus-visible, .brand:focus-visible, .skip:focus-visible, main a:focus-visible, button:focus-visible, input:focus-visible {
  outline: 2px solid var(--brass);
  outline-offset: 3px;
}
.signout { margin: 0 0 0 auto; }
.signout button {
  background: transparent;
  color: var(--muted);
  border: 1px solid var(--line);
  border-radius: 999px;
  min-height: 44px;
  padding: 0.45rem 0.95rem;
}
.signout button:hover { color: var(--ink); border-color: var(--muted); }
main {
  width: min(1080px, 100%);
  margin-inline: auto;
  padding: 2rem calc(1.15rem + env(safe-area-inset-right)) calc(3rem + env(safe-area-inset-bottom)) calc(1.15rem + env(safe-area-inset-left));
}
main:focus-visible { outline: 2px solid var(--brass); outline-offset: 4px; }
.kicker {
  margin: 0;
  font-family: var(--mono);
  font-size: 0.72rem;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--brass);
}
.pagehead { margin-bottom: 1.5rem; }
h1, h2 { font-family: var(--serif); font-weight: 500; letter-spacing: -0.03em; text-wrap: balance; scroll-margin-top: 5.5rem; }
.pagehead h1, .gate-hero h1 {
  margin: 0.15rem 0 0;
  font-size: clamp(2.6rem, 6vw, 4.4rem);
  line-height: 0.92;
}
h2 { margin: 0 0 0.75rem; font-size: clamp(1.5rem, 2vw, 1.9rem); }
.block { margin-top: 2rem; }
p { max-width: 68ch; }
.pulse, .notice, .alert, .empty {
  max-width: 100%;
  padding: 0.85rem 1rem;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--bg-2);
  overflow-wrap: anywhere;
}
.pulse { display: flex; align-items: center; gap: 0.7rem; width: fit-content; }
.pulse::before {
  content: "";
  width: 0.55rem;
  height: 0.55rem;
  border-radius: 50%;
  background: var(--bad);
  flex: none;
}
.pulse[data-live="yes"]::before { background: var(--ok); }
.alert { border-color: rgba(240, 176, 162, 0.5); background: var(--bad-bg); }
.tiles, .identity {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
  gap: 0.75rem;
  margin: 0.9rem 0 0;
}
.tile, .identity div, ul.flags li, ul.log li, ul.hits li {
  background: var(--bg-2);
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: 0.95rem 1rem;
  min-width: 0;
}
.tile dt, .identity dt {
  font-family: var(--mono);
  font-size: 0.72rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--muted);
}
.tile dd, .identity dd {
  margin: 0.4rem 0 0;
  font-family: var(--mono);
  font-size: 1.25rem;
  font-variant-numeric: tabular-nums;
  word-break: break-word;
}
.tile[data-check="ok"] dd { color: var(--ok); }
.tile[data-check="fail"] dd { color: var(--bad); }
ul.flags, ul.log, ul.hits { list-style: none; padding: 0; margin: 0.9rem 0 0; display: grid; gap: 0.7rem; }
ul.flags li[data-on="yes"] { box-shadow: inset 3px 0 0 var(--ok); }
ul.flags li[data-on="no"] { box-shadow: inset 3px 0 0 var(--bad); }
ul.log li, ul.hits li { display: grid; gap: 0.35rem; overflow-wrap: anywhere; }
code, pre, time, .snap span {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
}
code { color: var(--muted); font-size: 0.78rem; overflow-wrap: anywhere; }
.meta { margin: 0.35rem 0 0; color: var(--muted); font-family: var(--mono); font-size: 0.78rem; }
.cap-name { margin: 0; font-family: var(--serif); font-size: 1.25rem; }
.spec { display: grid; grid-template-columns: repeat(auto-fit, minmax(6.5rem, 1fr)); gap: 0.65rem 1rem; margin: 0.75rem 0 0; }
.spec div { min-width: 0; }
.spec dt { font-family: var(--mono); font-size: 0.75rem; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); }
.spec dd { margin: 0.2rem 0 0; font-family: var(--mono); font-variant-numeric: tabular-nums; }
ul.flags li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.35rem 0.75rem; }
ul.flags li span { font-family: var(--serif); font-size: 1.15rem; }
ul.flags li code { min-width: 0; overflow-wrap: anywhere; }
ul.flags li b { margin-left: auto; font-weight: 600; font-family: var(--mono); font-size: 0.85rem; }
ul.flags li[data-on="yes"] b { color: var(--ok); }
ul.flags li[data-on="no"] b { color: var(--bad); }
pre {
  margin: 0.6rem 0 1rem;
  padding: 1rem;
  overflow-x: auto;
  color: var(--ink);
  background: #090d0c;
  border: 1px dashed var(--brass);
  border-radius: 14px;
  user-select: all;
}
main form, .panel form { display: grid; gap: 0.9rem; margin: 1rem 0 1.4rem; }
.fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); gap: 0.85rem; }
main form > label, .panel form > label, .fields label {
  display: grid;
  gap: 0.4rem;
  min-width: 0;
  color: var(--muted);
  font-size: 0.72rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
input:not([type="checkbox"]) {
  width: 100%;
  min-height: 44px;
  padding: 0.7rem 0.8rem;
  color: var(--ink);
  background: #090d0c;
  border: 1px solid var(--line);
  border-radius: 12px;
  font-family: var(--mono);
  font-size: 0.84rem;
  letter-spacing: 0;
  text-transform: none;
}
input::placeholder { color: var(--faint); opacity: 1; }
main button, .panel button {
  justify-self: start;
  min-height: 44px;
  padding: 0.7rem 1.15rem;
  border: 0;
  border-radius: 999px;
  background: var(--brass);
  color: var(--brass-ink);
  font-weight: 600;
  letter-spacing: 0;
  text-transform: none;
  transition: background-color 180ms ease, transform 180ms ease;
}
main button:hover, .panel button:hover { background: #efc36f; }
main button:active, .panel button:active { transform: translateY(1px); }
fieldset {
  margin: 0;
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 0.75rem 1rem 0.4rem;
}
legend {
  padding: 0 0.35rem;
  color: var(--muted);
  font-size: 0.72rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
fieldset label {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  min-height: 44px;
  color: var(--ink);
  font-size: 1rem;
  letter-spacing: 0;
  text-transform: none;
}
input[type="checkbox"] { width: 1.15rem; height: 1.15rem; accent-color: var(--brass); }
.snap { display: grid; gap: 0.25rem; }
.snap span { color: var(--muted); font-size: 0.82rem; }
.gate-main {
  width: 100%;
  max-width: none;
  min-height: 100dvh;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(18rem, 0.75fr);
}
.gate-hero {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  padding: calc(3rem + env(safe-area-inset-top)) 6vw calc(3rem + env(safe-area-inset-bottom));
  border-right: 1px solid var(--line);
}
.gate-hero::after {
  content: "UB";
  position: absolute;
  right: -0.06em;
  bottom: -0.28em;
  font-family: var(--serif);
  font-size: clamp(8rem, 22vw, 18rem);
  line-height: 0.8;
  letter-spacing: -0.05em;
  color: var(--ink);
  opacity: 0.05;
  pointer-events: none;
}
.gate-hero > * { position: relative; z-index: 1; }
.gate-hero h1 { max-width: 8ch; animation: rise 640ms ease both; }
.gate-hero .lede { margin: 1rem 0 0; color: var(--muted); font-size: 1.05rem; }
.gate-side {
  display: flex;
  align-items: flex-end;
  padding: calc(2rem + env(safe-area-inset-top)) 4vw calc(3rem + env(safe-area-inset-bottom));
}
.panel {
  width: min(100%, 24rem);
  padding: 1.35rem 1.25rem 1.15rem;
  border: 1px solid var(--line);
  border-radius: 22px;
  background: rgba(12, 17, 16, 0.78);
}
.panel button { width: 100%; }
@media (max-width: 800px) {
  .top { flex-wrap: wrap; }
  .nav { order: 3; flex: 1 0 100%; overflow-x: auto; }
  .gate-main { grid-template-columns: 1fr; }
  .gate-hero { min-height: 42vh; border-right: 0; border-bottom: 1px solid var(--line); }
  .gate-hero h1 { font-size: clamp(3rem, 14vw, 4.4rem); }
}
@media (prefers-reduced-motion: reduce) {
  .gate-hero h1 { animation: none; }
  main button, .panel button { transition: none; }
  main button:active, .panel button:active { transform: none; }
}
@keyframes rise {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: none; }
}
`;

function head(title: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#0c1110">
<title>${escapeHtml(title)}</title>
<style>${STYLES}</style>
</head>`;
}

const MARK = `<svg class="glyph" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" focusable="false"><circle cx="16" cy="16" r="10.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M16 3.5v5.2M16 23.3v5.2M3.5 16h5.2M23.3 16h5.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="16" cy="16" r="2.2" fill="currentColor"/></svg>`;

export function appDocument(input: {
  readonly title: string;
  readonly active: SectionId;
  readonly main: string;
}): string {
  const links = SECTIONS.map((section) => {
    const current = section.id === input.active ? ` aria-current="page"` : "";
    return `<a href="${section.href}"${current}>${section.label}</a>`;
  }).join("\n");
  return `${head(input.title)}
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top">
<a class="brand" href="/" translate="no">${MARK}<span>Universal <em>Brain</em></span></a>
<nav class="nav" aria-label="Sections">
${links}
</nav>
<form class="signout" method="post" action="/logout"><button type="submit">Sign out</button></form>
</header>
<main id="main" tabindex="-1">
${input.main}
</main>
</body>
</html>
`;
}

export function gateDocument(input: {
  readonly title: string;
  readonly panel: string;
}): string {
  return `${head(input.title)}
<body class="gate">
<a class="skip" href="#main">Skip to content</a>
<main id="main" class="gate-main" tabindex="-1">
<div class="gate-hero">
<p class="kicker">Private</p>
<h1>Universal Brain</h1>
<p class="lede">A closed record of this system.</p>
</div>
<div class="gate-side">
<div class="panel">
${input.panel}
</div>
</div>
</main>
</body>
</html>
`;
}
