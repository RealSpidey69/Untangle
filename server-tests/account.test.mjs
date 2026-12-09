import { test } from "node:test";
import assert from "node:assert/strict";
import { deleteAccountHandler } from "../supabase/functions/delete-account/handler.mjs";
test("account deletion requires the configured origin and verified token, ignoring a supplied victim ID", async () => {
  const deleted = [];
  const handler = deleteAccountHandler({
    allowedOrigin: "https://untangle.example",
    admin: {
      auth: {
        getUser: async (token) =>
          token === "valid"
            ? { data: { user: { id: "self" } }, error: null }
            : { data: { user: null }, error: new Error("Invalid") },
        admin: {
          deleteUser: async (id) => {
            deleted.push(id);
            return { error: null };
          },
        },
      },
    },
  });
  const request = (origin, token, body = {}) =>
    new Request("https://api.example/delete-account", {
      method: "POST",
      headers: {
        origin,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await handler(request("https://evil.example", "valid"))).status,
    403,
  );
  assert.equal(
    (await handler(request("https://untangle.example", null))).status,
    401,
  );
  assert.equal(
    (await handler(request("https://untangle.example", "invalid"))).status,
    401,
  );
  assert.deepEqual(deleted, []);
  assert.equal(
    (
      await handler(
        request("https://untangle.example", "valid", { userId: "victim" }),
      )
    ).status,
    200,
  );
  assert.deepEqual(deleted, ["self"]);
});

test("account deletion cleans owned storage first and stops if cleanup fails", async () => {
  const calls = [];
  const admin = {
    auth: {
      getUser: async () => ({ data: { user: { id: "self" } }, error: null }),
      admin: {
        deleteUser: async (id) => {
          calls.push(`delete:${id}`);
          return { error: null };
        },
      },
    },
  };
  const request = () =>
    new Request("https://api.example/delete-account", {
      method: "POST",
      headers: {
        origin: "https://untangle.example",
        authorization: "Bearer valid",
      },
    });
  const success = deleteAccountHandler({
    allowedOrigin: "https://untangle.example",
    admin,
    cleanup: async (id) => {
      calls.push(`cleanup:${id}`);
    },
  });
  assert.equal((await success(request())).status, 200);
  assert.deepEqual(calls, ["cleanup:self", "delete:self"]);
  calls.length = 0;
  const failed = deleteAccountHandler({
    allowedOrigin: "https://untangle.example",
    admin,
    cleanup: async () => {
      throw new Error("Unavailable");
    },
  });
  assert.equal((await failed(request())).status, 503);
  assert.deepEqual(calls, []);
});
