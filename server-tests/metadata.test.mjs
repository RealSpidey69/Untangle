import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isPublicAddress,
  resolvePublic,
  fetchMetadata,
  extractMetadata,
  requestPage,
} from "../worker/fetch-metadata.mjs";
test("blocks private, loopback, reserved, mapped and link-local addresses", () => {
  for (const ip of [
    "127.0.0.1",
    "10.0.0.1",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "0.0.0.0",
    "100.64.0.1",
    "224.0.0.1",
    "::1",
    "::",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "2001:db8::1",
  ])
    assert.equal(isPublicAddress(ip), false, ip);
  assert.equal(isPublicAddress("93.184.215.14"), true);
});
test("blocks credentials, non-web schemes, unusual ports and mixed DNS results", async () => {
  for (const value of [
    "file:///etc/passwd",
    "https://user:pass@example.com",
    "http://example.com:8080",
    "http://2130706433",
    "http://[::ffff:127.0.0.1]",
  ])
    await assert.rejects(resolvePublic(new URL(value)));
  await assert.rejects(
    resolvePublic(new URL("https://example.com"), async () => [
      { address: "93.184.215.14", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]),
    /not public/,
  );
});
test("checks every redirect and pins validated public DNS result", async () => {
  let requests = 0;
  await assert.rejects(
    fetchMetadata("https://example.com", {
      resolver: async () => [{ address: "93.184.215.14", family: 4 }],
      request: async (_url, address) => {
        requests++;
        assert.equal(address.address, "93.184.215.14");
        return { redirect: "http://169.254.169.254/latest/meta-data" };
      },
    }),
    /not public/,
  );
  assert.equal(requests, 1);
});
test("redirect bounds and DNS timeouts", async () => {
  await assert.rejects(
    fetchMetadata("https://example.com", {
      resolver: async () => [{ address: "93.184.215.14", family: 4 }],
      request: async () => ({ redirect: "/again" }),
    }),
    /Too many redirects/,
  );
  // Keep the process alive while AbortSignal's unref'ed timer runs.
  const timer = setTimeout(() => {}, 100);
  await assert.rejects(
    fetchMetadata("https://example.com", {
      timeout: 20,
      resolver: () => new Promise(() => {}),
    }),
    /timed out/,
  );
  clearTimeout(timer);
});
test("extracts bounded text without executable markup", () => {
  const result = extractMetadata(
    '<title>Useful &amp; interesting</title><meta name="description" content="A summary"><script>throw Error()</script>',
  );
  assert.deepEqual(result, {
    title: "Useful & interesting",
    description: "A summary",
  });
  assert.equal(
    extractMetadata(`<title>${"a".repeat(1000)}</title>`).title.length,
    500,
  );
});

test("HTTP transport enforces body limits, content type, timeout and a pinned address", async () => {
  const { createServer } = await import("node:http");
  const server = createServer((req, res) => {
    if (req.url === "/slow") {
      return;
    }
    if (req.url === "/binary") {
      res.setHeader("Content-Type", "application/octet-stream");
      res.end("data");
      return;
    }
    res.setHeader("Content-Type", "text/html");
    res.end(
      req.url === "/large"
        ? "x".repeat(1_000_001)
        : "<title>Pinned host</title>",
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const address = { address: "127.0.0.1", family: 4 };
  // Directly exercise the internal transport against a test server. The public resolver rejects this address.
  try {
    const result = await requestPage(
      new URL(`http://unresolvable.invalid:${port}/`),
      address,
      AbortSignal.timeout(1000),
    );
    assert.match(result.html, /Pinned host/);
    await assert.rejects(
      requestPage(
        new URL(`http://unresolvable.invalid:${port}/large`),
        address,
        AbortSignal.timeout(1000),
      ),
      /exceeds/,
    );
    await assert.rejects(
      requestPage(
        new URL(`http://unresolvable.invalid:${port}/binary`),
        address,
        AbortSignal.timeout(1000),
      ),
      /not HTML/,
    );
    await assert.rejects(
      requestPage(
        new URL(`http://unresolvable.invalid:${port}/slow`),
        address,
        AbortSignal.timeout(30),
      ),
      /aborted/,
    );
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});
