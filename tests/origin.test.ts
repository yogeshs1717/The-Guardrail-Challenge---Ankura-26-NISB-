import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { requireRequestOrigin } from "../src/server/http/origin";

function request(headers: Record<string,string>) {
  return new NextRequest("http://localhost:3000/api/game", {headers, method:"POST"});
}

test("accepts the browser-facing host when Next.js uses localhost internally", () => {
  const local = request({host:"127.0.0.1:3000",origin:"http://127.0.0.1:3000"});
  assert.equal(requireRequestOrigin(local,""),"http://127.0.0.1:3000");
  const loopback = request({host:"[::1]:3000",origin:"http://[::1]:3000"});
  assert.equal(requireRequestOrigin(loopback,""),"http://[::1]:3000");
});

test("uses the configured public HTTPS origin behind a proxy and tolerates a trailing slash", () => {
  const proxied = request({host:"internal:3000",origin:"https://game.example"});
  assert.equal(requireRequestOrigin(proxied," https://game.example/ "),"https://game.example");
  assert.throws(() => requireRequestOrigin(proxied,"https://other.example"),{status:403});
});

test("rejects missing origins, different hosts, and cross-site traffic", () => {
  assert.throws(() => requireRequestOrigin(request({host:"localhost:3000"}),""),{status:403});
  assert.throws(() => requireRequestOrigin(request({host:"127.0.0.1:3000",origin:"http://localhost:3000"}),""),{status:403});
  assert.throws(() => requireRequestOrigin(request({host:"localhost:3000",origin:"http://localhost:3000","sec-fetch-site":"cross-site"}),""),{status:403});
});
