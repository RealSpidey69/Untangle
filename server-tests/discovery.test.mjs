import { test } from "node:test";
import assert from "node:assert/strict";
import { createDiscoveryHandler } from "../supabase/functions/discovery/handler.mjs";
const workspaceId = "50000000-0000-0000-0000-000000000001";
function fixture(options = {}) {
  const calls = [],
    provider = [];
  const handler = createDiscoveryHandler({
    origin: "https://untangle.test",
    apiKey: "test-key",
    clientFor: () => ({
      auth: {
        getUser: async () => ({
          data: { user: options.anonymous ? null : { id: "user" } },
        }),
      },
      rpc: async (name) => {
        calls.push(name);
        if (name === "read_board")
          return options.denied
            ? { error: { code: "42501" } }
            : {
                data: {
                  aiEnabled: !options.disabled,
                  role: options.role || "editor",
                  board: {
                    nodes: ["a", "b"].map((id) => ({
                      id,
                      data: { title: id, note: "Research", tags: [], url: "" },
                    })),
                  },
                },
              };
        return options.limited ? { error: { code: "P0001" } } : { data: 9 };
      },
    }),
    fetchImpl: async (url, init) => {
      provider.push({ url, body: JSON.parse(init.body) });
      if (options.providerError) throw new Error("offline");
      return new Response(
        JSON.stringify(
          url.endsWith("embeddings")
            ? {
                data: [
                  { index: 2, embedding: [0, 1] },
                  { index: 0, embedding: [1, 0] },
                  { index: 1, embedding: [1, 0] },
                ],
              }
            : {
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        tags: [
                          { itemId: "a", tag: "learning" },
                          { itemId: "missing", tag: "injected" },
                        ],
                        connections: [
                          { source: "a", target: "b", label: "related" },
                          { source: "a", target: "a", label: "bad" },
                        ],
                      }),
                    },
                  },
                ],
              },
        ),
      );
    },
  });
  return {
    calls,
    provider,
    request: (body = {}, headers = {}) =>
      handler(
        new Request("https://edge.test", {
          method: "POST",
          headers: {
            Origin: "https://untangle.test",
            Authorization: "Bearer token",
            ...headers,
          },
          body: JSON.stringify({
            workspaceId,
            action: "search",
            query: "learning",
            itemIds: ["a", "b"],
            ...body,
          }),
        }),
      ),
  };
}
test("semantic search uses indexed embeddings and consumes budget before provider", async () => {
  const f = fixture();
  const response = await f.request();
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.matches, [
    { id: "a", score: 1 },
    { id: "b", score: 0 },
  ]);
  assert.deepEqual(f.calls, ["read_board", "reserve_ai_usage"]);
  assert.equal(f.provider[0].body.model, "text-embedding-3-small");
});
test("access denial, opt-out and quotas never call provider", async () => {
  for (const [options, status] of [
    [{ anonymous: true }, 401],
    [{ denied: true }, 403],
    [{ disabled: true }, 403],
    [{ limited: true }, 429],
  ]) {
    const f = fixture(options);
    assert.equal((await f.request()).status, status);
    assert.equal(f.provider.length, 0);
  }
});
test("suggestions discard unknown IDs and self-connections, never write the board", async () => {
  const f = fixture();
  const result = await (await f.request({ action: "suggest" })).json();
  assert.deepEqual(result.suggestions, {
    tags: [{ itemId: "a", tag: "learning" }],
    connections: [{ source: "a", target: "b", label: "related" }],
  });
  assert.deepEqual(f.calls, ["read_board", "reserve_ai_usage"]);
  assert.equal(
    (await fixture({ role: "viewer" }).request({ action: "suggest" })).status,
    403,
  );
});
test("request validation, origin checks, unsaved cards and provider failures", async () => {
  assert.equal(
    (await fixture().request({}, { Origin: "https://evil.test" })).status,
    403,
  );
  assert.equal((await fixture().request({ itemIds: ["missing"] })).status, 409);
  assert.equal(
    (await fixture().request({ query: "x".repeat(600) })).status,
    400,
  );
  assert.equal(
    (await fixture().request({ query: "x".repeat(12000) })).status,
    413,
  );
  assert.equal((await fixture({ providerError: true }).request()).status, 502);
});
