import test from "node:test";
import assert from "node:assert/strict";

const { refuseWrite } = await import("./write-guard.ts");

const check = (method: string, path: string, headers: Record<string, string> = {}) => refuseWrite(method, path, new Headers(headers));

test("a cross-site form or text/plain POST is refused before it reaches a route", () => {
  // What a page on another site can send without a CORS preflight.
  assert.equal(check("POST", "/api/shopping", { "content-type": "text/plain;charset=UTF-8", "content-length": "20", "sec-fetch-site": "cross-site" })?.status, 403);
  assert.equal(check("POST", "/api/shopping/clear", { "content-type": "application/x-www-form-urlencoded", "content-length": "9", "sec-fetch-site": "cross-site" })?.status, 403);
  assert.equal(check("DELETE", "/api/shopping/4", { "sec-fetch-site": "same-site" })?.status, 403);
  // A browser too old to send Sec-Fetch-Site is still stopped by the content type.
  assert.equal(check("POST", "/api/shopping", { "content-type": "text/plain", "content-length": "20" })?.status, 415);
  assert.equal(check("PUT", "/api/recipes/3", { "content-type": "multipart/form-data; boundary=x", "content-length": "200" })?.status, 415);
  // A body with no content type at all.
  assert.equal(check("POST", "/api/undo", { "content-length": "12" })?.status, 415);
  // A server action is a POST to a page: same-origin passes, another site doesn't.
  assert.equal(check("POST", "/shopping", { "content-type": "text/plain;charset=UTF-8", "content-length": "40", "sec-fetch-site": "cross-site" })?.status, 403);
});

test("the apps' own requests pass", () => {
  // iPhone, Watch and Mac (URLSession): JSON writes, no Sec-Fetch-Site.
  assert.equal(check("POST", "/api/shopping", { "content-type": "application/json", "content-length": "30" }), null);
  assert.equal(check("PATCH", "/api/shopping/4", { "content-type": "application/json", "content-length": "15", "cauldron-undo": "k1" }), null);
  // Bodiless POST (find a photo) and DELETE.
  assert.equal(check("POST", "/api/shopping/4/photo/find", { "content-length": "0" }), null);
  assert.equal(check("DELETE", "/api/shopping/4/photo", {}), null);
  // A photo upload is the image itself, on the photo route only.
  assert.equal(check("PUT", "/api/shopping/4/photo", { "content-type": "image/jpeg", "content-length": "90000" }), null);
  assert.equal(check("PUT", "/api/shopping/4", { "content-type": "image/jpeg", "content-length": "90000" })?.status, 415);
  // A file the browser has no type for goes up with none.
  assert.equal(check("PUT", "/api/shopping/4/photo", { "content-length": "90000", "sec-fetch-site": "same-origin" }), null);
  // The Life connector (httpx json=): JSON with a charset is still JSON.
  assert.equal(check("PUT", "/api/recipes/3", { "content-type": "application/json; charset=utf-8", "content-length": "500" }), null);
  // The web pages: same-origin fetches and server actions.
  assert.equal(check("PUT", "/api/shopping/4/photo", { "content-type": "image/png", "content-length": "500", "sec-fetch-site": "same-origin" }), null);
  assert.equal(check("POST", "/supplements", { "content-type": "text/plain;charset=UTF-8", "content-length": "40", "sec-fetch-site": "same-origin" }), null);
  assert.equal(check("POST", "/prep", { "content-type": "multipart/form-data; boundary=x", "content-length": "400", "sec-fetch-site": "same-origin" }), null);
  // Reads are never checked; typing the address into a browser sends Sec-Fetch-Site: none.
  assert.equal(check("GET", "/api/shopping", { "sec-fetch-site": "cross-site" }), null);
  assert.equal(check("POST", "/api/undo", { "content-type": "application/json", "content-length": "20", "sec-fetch-site": "none" }), null);
});
