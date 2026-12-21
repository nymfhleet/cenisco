// Supabase Edge Function: Inbound email webhook -> Section Task Queue
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

serve(async (req) => {
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
  try {
    const { to, subject, text } = await req.json();
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: section } = await supabase.from("sections").select("id").eq("inbound_email", String(to || "").toLowerCase()).maybeSingle();
    if (!section) return new Response(JSON.stringify({ error: "Unknown section inbox" }), { status: 404 });

    const { error } = await supabase.from("tasks").insert({
      scope: "section",
      title: String(subject || "Forwarded Notice").slice(0, 120),
      activity_type: "Assignment",
      im_title: "Forwarded Professor Email",
      im_notes: String(text || "").slice(0, 4000),
      source: "email"
    });
    if (error) throw error;
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), { status: 500 });
  }
});
