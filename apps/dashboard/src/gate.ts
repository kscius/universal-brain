import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { gateDocument } from "./shell.js";

const COOKIE = "ub_session";
const SESSION_MS = 12 * 60 * 60 * 1000;

export interface DashboardAuth {
  readonly password: string;
  readonly sessionSecret: string;
}

export function passwordMatches(provided: string, expected: string): boolean {
  const left = createHash("sha256").update(provided).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

export function issueSession(secret: string, now = Date.now()): string {
  const exp = String(now + SESSION_MS);
  const mac = createHmac("sha256", secret).update(exp).digest("base64url");
  return `${exp}.${mac}`;
}

export function sessionValid(
  token: string | null,
  secret: string,
  now = Date.now(),
): boolean {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const exp = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  if (!/^\d{1,16}$/.test(exp)) return false;
  const expected = createHmac("sha256", secret).update(exp).digest("base64url");
  const left = Buffer.from(mac);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  if (!timingSafeEqual(left, right)) return false;
  return Number(exp) > now;
}

export function readSessionCookie(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq) === COOKIE) return trimmed.slice(eq + 1);
  }
  return null;
}

export function sessionCookie(token: string, secure: boolean): string {
  const flag = secure ? "; Secure" : "";
  return `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}${flag}`;
}

export function clearSessionCookie(secure: boolean): string {
  const flag = secure ? "; Secure" : "";
  return `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${flag}`;
}

export function requestIsSecure(request: IncomingMessage): boolean {
  const forwarded = request.headers["x-forwarded-proto"];
  const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  return value === "https";
}

export function sameOriginPost(request: IncomingMessage): boolean {
  const host = request.headers.host;
  if (!host) return false;
  const origin = request.headers.origin;
  // A form POST from a page with Referrer-Policy: no-referrer sends the
  // literal origin "null". Sec-Fetch-Site is set by the browser, so a
  // cross-site post still fails closed.
  if (typeof origin === "string" && origin !== "" && origin !== "null") {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return request.headers["sec-fetch-site"] !== "cross-site";
}

export async function readForm(
  request: IncomingMessage,
): Promise<URLSearchParams | "too_large"> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > 8_192) return "too_large";
    chunks.push(buf);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

export function loginPage(rejected: boolean): string {
  const message = rejected
    ? `<p class="alert" role="alert">The password was not accepted.</p>`
    : `<p>Sign in to continue.</p>`;
  return gateDocument({
    title: "Sign in · Universal Brain",
    panel: `<p class="kicker">Operator</p>
${message}
<form method="post" action="/login">
<label for="password">Password <input id="password" name="password" type="password" autocomplete="current-password" spellcheck="false" required></label>
<button type="submit">Sign in</button>
</form>`,
  });
}

export function lockedPage(): string {
  return gateDocument({
    title: "Sign in · Universal Brain",
    panel: `<p class="kicker">Operator</p>
<p class="alert" role="status">Sign-in is not configured.</p>`,
  });
}
