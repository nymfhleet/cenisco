// Supabase Edge Function: CORS-free .ics feed proxy
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const { url } = await req.json();
    if (!url || !/^https?:\/\//i.test(url)) {
      return new Response(JSON.stringify({ error: "Valid http(s) .ics URL required" }), { status: 400, headers: { ...CORS, "Content-Type": "application/json" } });
    }
    const resp = await fetch(url, { headers: { "User-Agent": "Cenisco-ICS-Fetcher/1.0" } });
    if (!resp.ok) throw new Error(`Upstream returned ${resp.status}`);
    const text = await resp.text();
    if (!text.includes("BEGIN:VCALENDAR")) throw new Error("Response is not a valid iCalendar feed");
    return new Response(JSON.stringify({ ics: text }), { headers: { ...CORS, "Content-Type": "application/json" } });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), { status: 500, headers: { ...CORS, "Content-Type": "application/json" } });
  }
});
