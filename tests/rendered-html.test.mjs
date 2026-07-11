import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", String(Date.now()));
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request("http://localhost/", {
      headers: {
        accept: "text/html",
        host: "localhost",
        "x-forwarded-proto": "http",
      },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the finished CineJaal shell and social metadata", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /CineJaal/i);
  assert.match(html, /Hindi cinema/i);
  assert.match(html, /og\.png/i);
  assert.match(html, /Threading five decades of Hindi cinema/i);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/i);
});

test("ships the normalized local archive and removes starter dependencies", async () => {
  const [graphText, metadataText, page, layout, packageJson] = await Promise.all([
    readFile(new URL("../public/data/graph.json", import.meta.url), "utf8"),
    readFile(new URL("../public/data/metadata.json", import.meta.url), "utf8"),
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
  ]);
  const graph = JSON.parse(graphText);
  const metadata = JSON.parse(metadataText);
  assert.equal(metadata.coverage.movieCount, 500);
  assert.equal(graph.nodes.length, metadata.coverage.nodeCount);
  assert.equal(graph.edges.length, metadata.coverage.edgeCount);
  assert.match(page, /CineJaalApp/);
  assert.match(layout, /generateMetadata/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
  await access(new URL("../public/og.png", import.meta.url));
  await assert.rejects(
    access(new URL("../app/_sites-preview/SkeletonPreview.tsx", import.meta.url)),
  );
});
