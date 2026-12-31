// Cookie-free visitor statistics for warrenwill.net. Adds one to a daily total; stores no IP address, user agent or visitor ID.
import { createClient } from "jsr:@supabase/supabase-js@2";
const ORIGINS = new Set(["https://www.warrenwill.net", "https://warrenwill.net"]);
const EVENTS = new Set(["view", "visit", "play_set", "open_soundcloud", "book_click", "inquiry_sent", "newsletter_signup", "whatsapp", "rental_add", "rental_reserve"]);
const PAGES = new Set(["index", "de", "epk", "tech-house-dj-muenchen", "dj-equipment-mieten-muenchen", "dj-equipment-mieten-augsburg", "dj-equipment-mieten-ingolstadt", "dj-equipment-mieten-rosenheim", "cdj-3000-mieten-muenchen", "dj-anlage-mieten-hochzeit-muenchen", "impressum", "datenschutz"]);
const word = (v: unknown, n = 40) => (typeof v === "string" ? v.toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, n) : "");
Deno.serve(async (req) => {
  const origin = req.headers.get("origin") || "";
  const h = { "Access-Control-Allow-Origin": ORIGINS.has(origin) ? origin : "https://www.warrenwill.net", "Vary": "Origin" };
  const done = (s = 204) => new Response(null, { status: s, headers: h });
  if (req.method === "OPTIONS") return done();
  if (req.method !== "POST" || !ORIGINS.has(origin)) return done(403);
  const ua = req.headers.get("user-agent") || "";
  if (!ua || /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|facebookexternalhit/i.test(ua)) return done();
  const raw = await req.text(); if (raw.length > 600) return done(413);
  let b: any; try { b = JSON.parse(raw); } catch { return done(400); }
  if (!b || !EVENTS.has(b.e) || !PAGES.has(b.p)) return done(400);
  const device = /ipad|tablet/i.test(ua) ? "tablet" : /mobi|iphone|android/i.test(ua) ? "phone" : "computer";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { error } = await sb.rpc("site_stats_hit", { p_event: b.e, p_page: b.p, p_source: word(b.s, 60), p_campaign: word(b.c), p_device: device, p_detail: word(b.d) });
  if (error) { console.error("site_stats_hit", error.code); return done(500); }
  return done();
});
