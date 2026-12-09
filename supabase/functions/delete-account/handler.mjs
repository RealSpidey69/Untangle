export function deleteAccountHandler({
  allowedOrigin,
  admin,
  cleanup = async () => {},
}) {
  return async (request) => {
    const origin = request.headers.get("origin");
    const headers = {
      "Access-Control-Allow-Origin": allowedOrigin || "",
      "Access-Control-Allow-Headers":
        "authorization, x-client-info, apikey, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      Vary: "Origin",
    };
    if (!allowedOrigin || origin !== allowedOrigin)
      return new Response("Origin not allowed", { status: 403 });
    if (request.method === "OPTIONS") return new Response("ok", { headers });
    if (request.method !== "POST")
      return new Response("Method not allowed", { status: 405, headers });
    const token = request.headers
      .get("authorization")
      ?.replace(/^Bearer /i, "");
    if (!token)
      return new Response("Authentication required", { status: 401, headers });
    try {
      const { data, error } = await admin.auth.getUser(token);
      if (error || !data.user)
        return new Response("Authentication required", {
          status: 401,
          headers,
        });
      // Only the verified token's subject can be deleted, regardless of request body.
      await cleanup(data.user.id);
      const deletion = await admin.auth.admin.deleteUser(data.user.id);
      return new Response(
        JSON.stringify(
          deletion.error
            ? { error: "Account deletion failed" }
            : { deleted: true },
        ),
        {
          status: deletion.error ? 500 : 200,
          headers: { ...headers, "Content-Type": "application/json" },
        },
      );
    } catch {
      return new Response("Account service unavailable", {
        status: 503,
        headers,
      });
    }
  };
}
