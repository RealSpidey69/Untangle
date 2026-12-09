import { createClient } from "npm:@supabase/supabase-js@2";
import { deleteAccountHandler } from "./handler.mjs";
const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);
Deno.serve(
  deleteAccountHandler({
    allowedOrigin: Deno.env.get("APP_ORIGIN"),
    admin,
    cleanup: async (userId: string) => {
      const bucket = admin.storage.from("untangle-previews");
      const { data, error } = await bucket.list(userId, { limit: 1000 });
      if (error) throw error;
      if (data?.length) {
        const result = await bucket.remove(
          data.map((file) => `${userId}/${file.name}`),
        );
        if (result.error) throw result.error;
      }
    },
  }),
);
