import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { parseWatchReading } from "./parse.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const MODEL = Deno.env.get("WATCH_READER_MODEL") ?? "claude-sonnet-5-5";
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BASE64_CHARS = 2_400_000;

const SYSTEM = `You identify a luxury wristwatch from a photo of the watch, its dial, case back, warranty card or box. Text may be in English or Arabic.
Reply with ONLY one JSON object: {"brand": string, "model": string, "reference": string, "serial_number": string}.
brand is the maker (for example Rolex). model is the collection name (for example Cosmograph Daytona). reference is the manufacturer reference number printed on a card, case back or between the lugs, or the one you are certain of from the design. serial_number only if it is printed and legible.
Use an empty string for anything you cannot read or identify with confidence. Never guess a reference or a serial number.`;

// Fills the watch form from a photo so the merchant does not have to type it. Off until ANTHROPIC_API_KEY is
// set as a function secret: with no key it answers { available: false } and the app keeps manual entry.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing Authorization header" }, 401);

    const authed = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userError } = await authed.auth.getUser();
    if (userError || !userData?.user) return json({ error: "Unauthorized" }, 401);
    const { data: dealer } = await authed.rpc("watch_dealer_id");
    if (!dealer) return json({ error: "Only watch dealers can use this" }, 403);

    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) return json({ available: false });

    const body = await req.json().catch(() => ({}));
    const images: { image: string; mediaType: string }[] = (Array.isArray(body.images) ? body.images : [])
      .slice(0, 3)
      .map((i: { image?: unknown; mediaType?: unknown }) => ({
        image: typeof i?.image === "string" ? i.image : "",
        mediaType: typeof i?.mediaType === "string" ? i.mediaType : "image/jpeg",
      }));
    if (!images.length || images.some((i) => !i.image || i.image.length > MAX_BASE64_CHARS || !ALLOWED_TYPES.has(i.mediaType)))
      return json({ error: "Invalid image" }, 400);

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 200,
        system: SYSTEM,
        messages: [{
          role: "user",
          content: [
            ...images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mediaType, data: i.image } })),
            { type: "text", text: "Identify this watch." },
          ],
        }],
      }),
    });
    if (!res.ok) {
      console.error("read-watch: model call failed", res.status, (await res.text()).slice(0, 300));
      return json({ available: true, watch: null });
    }
    const out = await res.json();
    const text = Array.isArray(out.content) ? out.content.map((c: { text?: string }) => c.text ?? "").join("") : "";
    return json({ available: true, watch: parseWatchReading(text) });
  } catch (err) {
    console.error("read-watch failed:", err instanceof Error ? err.message : err);
    return json({ available: true, watch: null });
  }
});
