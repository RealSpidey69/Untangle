import { createClient } from "npm:@supabase/supabase-js@2";
import { createDiscoveryHandler } from "./handler.mjs";
Deno.serve(
  createDiscoveryHandler({
    origin: Deno.env.get("APP_ORIGIN") || "",
    apiKey: Deno.env.get("OPENAI_API_KEY"),
    chatModel: Deno.env.get("AI_CHAT_MODEL") || "gpt-4.1-mini",
    clientFor: (authorization: string) =>
      createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        {
          global: { headers: { Authorization: authorization } },
          auth: { persistSession: false, autoRefreshToken: false },
        },
      ),
  }),
);
