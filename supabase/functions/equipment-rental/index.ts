// Public equipment-rental endpoint for warrenwill.net.
// availability: per-offer price and stock check for a date range.
// request: stores non-binding draft equipment_bookings (one per offer) on the CRM contact.
// Drafts never block stock; the team confirms them in the CRM (status reserved), which then blocks the dates.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { dueStage, groups, sendStage, type Row } from "./nurture.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const clean = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const DAY = 864e5;

type Offer = { code: string; name: string; price_cents: number; components: Record<string, number> };

export function rentalDays(start: Date, end: Date) {
  return Math.max(1, Math.ceil((end.getTime() - start.getTime()) / DAY));
}

export function checkStock(offers: Offer[], codes: string[], stock: Record<string, number | null>, used: Record<string, number>) {
  const need: Record<string, number> = {};
  for (const c of codes) {
    const o = offers.find((x) => x.code === c);
    if (!o) continue;
    for (const [k, n] of Object.entries(o.components)) need[k] = (need[k] || 0) + Number(n);
  }
  const short = Object.entries(need).filter(([k, n]) => stock[k] == null || (used[k] || 0) + n > (stock[k] as number)).map(([k]) => k);
  return { ok: short.length === 0, short };
}

function parseRange(b: Record<string, unknown>) {
  const start = new Date(clean(b.start, 40)), end = new Date(clean(b.end, 40));
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) throw new Error("Bitte gültigen Mietbeginn und Rückgabe wählen.");
  if (end.getTime() - start.getTime() > 30 * DAY) throw new Error("Online-Anfragen sind bis 30 Tage möglich. Längere Mieten bitte per E-Mail.");
  if (start.getTime() < Date.now() - DAY || start.getTime() > Date.now() + 400 * DAY) throw new Error("Bitte ein Datum innerhalb der nächsten 13 Monate wählen.");
  return { start, end };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  if (b.action === "nurture_job") return nurtureJob(req, sb);
  try {
    const { start, end } = parseRange(b);
    const [{ data: offers, error: e1 }, { data: inv, error: e2 }, { data: busy, error: e3 }] = await Promise.all([
      sb.from("equipment_offers").select("code,name,price_cents,components"),
      sb.from("equipment_inventory").select("code,quantity"),
      sb.from("equipment_bookings").select("components").in("status", ["reserved", "collected"]).lt("starts_at", end.toISOString()).gt("ends_at", start.toISOString()),
    ]);
    if (e1 || e2 || e3) return json({ ok: false, error: "Verfügbarkeit gerade nicht abrufbar." }, 503);
    const stock: Record<string, number | null> = Object.fromEntries((inv || []).map((i) => [i.code, i.quantity]));
    const used: Record<string, number> = {};
    for (const r of busy || []) for (const [k, n] of Object.entries(r.components || {})) used[k] = (used[k] || 0) + Number(n);
    const days = rentalDays(start, end);
    const list = (offers || []) as Offer[];
    const codes = Array.isArray(b.codes) ? [...new Set((b.codes as unknown[]).map((c) => clean(c, 40)))].filter((c) => list.some((o) => o.code === c)).slice(0, 15) : [];
    const cart = checkStock(list, codes, stock, used);

    if (b.action === "availability") {
      return json({
        ok: true, days,
        offers: list.map((o) => ({ code: o.code, name: o.name, price_cents: o.price_cents, total_cents: o.price_cents * days, available: checkStock(list, [o.code], stock, used).ok })),
        cart: { codes, available: cart.ok, total_cents: codes.reduce((s, c) => s + (list.find((o) => o.code === c)!.price_cents * days), 0) },
      });
    }

    if (b.action === "request") {
      if (clean(b.website)) return json({ ok: true, dropped: true });
      const name = clean(b.name, 120), email = clean(b.email, 160).toLowerCase();
      if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !codes.length || b.consent !== true) throw new Error("Bitte Name, gültige E-Mail, Equipment und Datenschutz-Zustimmung angeben.");
      const { data: contact } = await sb.from("contacts").select("id").eq("email", email).maybeSingle();
      const details = {
        source: "website-rental", phone: clean(b.phone, 60), customer_type: clean(b.customer_type, 60), location: clean(b.location, 200),
        request_id: crypto.randomUUID(), email, occasion: clean(b.occasion, 60),
        logistics: clean(b.logistics, 60), use: clean(b.use, 60), guests: clean(String(b.guests ?? ""), 10), message: clean(b.message, 3000),
        requested_at: new Date().toISOString(), stock_available_at_request: cart.ok, stock_short: cart.short,
      };
      const rows = codes.map((c) => {
        const o = list.find((x) => x.code === c)!;
        return { customer_name: name, contact_id: contact?.id ?? null, starts_at: start.toISOString(), ends_at: end.toISOString(), status: "draft", offer_code: o.code, components: o.components, total_cents: o.price_cents * days, notes: `Website-Anfrage (unverbindlich) · ${email}`, rental_details: details };
      });
      const { data: saved, error } = await sb.from("equipment_bookings").insert(rows).select("id,status,starts_at,ends_at,offer_code,total_cents,customer_name,rental_details");
      if (error) return json({ ok: false, error: "Anfrage konnte nicht gespeichert werden." }, 500);
      await sb.from("crm_audit").insert({ actor: "website", action: "equipment_rental_request", entity_id: saved?.map((s) => s.id).join(","), details: { email, codes, days } });
      let confirmation_sent = false;
      try {
        const g = groups((saved || []) as Row[])[0];
        if (g) confirmation_sent = (await sendStage(sb, g, "confirm", Object.fromEntries(list.map((o) => [o.code, o.name])))).ok;
      } catch { /* the scheduled job retries the confirmation */ }
      return json({ ok: true, confirmation_sent, booking_ids: saved?.map((s) => s.id), days, available: cart.ok, total_cents: rows.reduce((s, r) => s + r.total_cents, 0) });
    }
    return json({ ok: false, error: "unknown action" }, 400);
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : "Fehler" }, 400);
  }
});

// Scheduled job: sends due confirm / checklist / thanks emails. Authorised by a random token kept in Vault
// (rental_nurture_token); only its SHA-256 hash is stored in rental_nurture_state.
async function nurtureJob(req: Request, sb: any) {
  const token = req.headers.get("x-rental-nurture-token") || "";
  const hash = token ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))).map((x) => x.toString(16).padStart(2, "0")).join("") : "";
  const { data: state } = await sb.from("rental_nurture_state").select("token_hash").eq("id", 1).maybeSingle();
  if (!hash || !state || hash !== state.token_hash) return json({ ok: false, error: "unauthorised" }, 401);
  const since = new Date(Date.now() - 10 * 864e5).toISOString(), until = new Date(Date.now() + 3 * 864e5).toISOString();
  const [{ data: rows }, { data: offers }] = await Promise.all([
    sb.from("equipment_bookings").select("id,status,starts_at,ends_at,offer_code,total_cents,customer_name,rental_details").in("status", ["draft", "reserved", "returned"]).gte("ends_at", since).lte("starts_at", until).eq("rental_details->>source", "website-rental"),
    sb.from("equipment_offers").select("code,name"),
  ]);
  const names = Object.fromEntries((offers || []).map((o: any) => [o.code, o.name]));
  const results: unknown[] = [];
  for (const g of groups((rows || []) as Row[])) {
    const stage = dueStage(g);
    if (!stage) continue;
    results.push({ request_id: g.request_id, stage, ...(await sendStage(sb, g, stage, names)) });
  }
  return json({ ok: true, results });
}
