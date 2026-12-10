// The server has no login: it is reachable only on a private network. But a page on any other site, open in a browser
// on a device that can reach it, can still send it a form or text/plain POST without asking first (no CORS preflight).
// So no write may come from another site (Sec-Fetch-Site), and every API write with a body must be JSON, a type a
// cross-site page can't send without a preflight this server never answers. The photo route takes the image itself
// (with no type when the browser can't tell a file's type; the route checks the bytes).
// Pages' server actions (POSTs to a page) send text/plain or form bodies, so only the site check applies to them.
// The apps (URLSession) and the Life connector (httpx) send no Sec-Fetch-Site and JSON or no body. Used by proxy.ts.
const READS = new Set(["GET", "HEAD", "OPTIONS"]);
const PHOTO = /^\/api\/shopping\/\d+\/photo\/?$/;

export function refuseWrite(method: string, path: string, headers: Headers): { status: number; error: string } | null {
  if (READS.has(method.toUpperCase())) return null;
  const site = headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return { status: 403, error: "Writes from other sites are not allowed." };
  if (!path.startsWith("/api/")) return null;
  const type = headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
  const length = headers.get("content-length");
  const bodiless = !type && !headers.get("transfer-encoding") && (length === null || length === "0");
  if (bodiless || type === "application/json") return null;
  if (PHOTO.test(path) && method.toUpperCase() === "PUT" && (type === "" || type.startsWith("image/"))) return null;
  return { status: 415, error: "The body must be application/json." };
}
