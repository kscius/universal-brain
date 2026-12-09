export type ApiPath =
  "/health/live" | "/health/ready" | "/api/v1" | "/api/v1/providers";

export function parseApiOrigin(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("api_origin_invalid");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("api_origin_invalid");
  }
  if (url.username !== "" || url.password !== "") {
    throw new Error("api_origin_invalid");
  }
  if (url.search !== "" || url.hash !== "") {
    throw new Error("api_origin_invalid");
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new Error("api_origin_invalid");
  }
  return url;
}

export function apiUrl(origin: URL, path: ApiPath): URL {
  return new URL(path, origin);
}
