// WarrenWill newsletter (Brevo). Public: subscribe (double opt-in into the list saved in newsletter_admin_state).
// Admin (x-newsletter-admin-token, hash in newsletter_admin_state): state, lists, setup_doi_template, update_campaign, send_test.
// schedule_campaign is the only list send: one per owner approval. It needs the approved draft's fingerprint, subject, lists
// to match exactly, and only works on a draft. cancel_campaign suspends a scheduled send.
import { createClient } from "jsr:@supabase/supabase-js@2";
const CAMPAIGN_ID = 33, SENDER = { name: "Warren Will", email: "booking@warrenwilliam.de" };
// Extra owner-approved test inboxes live in the NEWSLETTER_TEST_TO secret (comma separated), not in the source.
const TEST_ALLOWED = new Set(["booking@warrenwilliam.de", ...(Deno.env.get("NEWSLETTER_TEST_TO") || "").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean)]);
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, x-newsletter-admin-token", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const clean = (v: unknown, n = 200) => (typeof v === "string" ? v.trim().slice(0, n) : "");
async function brevo(path: string, method = "GET", body?: unknown) {
  const r = await fetch("https://api.brevo.com/v3" + path, { method, headers: { "api-key": Deno.env.get("BREVO_API_KEY") || "", accept: "application/json", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let d: any = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { status: r.status, data: d };
}
const sha = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))).map((x) => x.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false }, 405);
  let b: any; try { b = await req.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  if (b.action === "subscribe") {
    if (clean(b.website)) return json({ ok: true });
    const email = clean(b.email, 160).toLowerCase(), name = clean(b.name, 120);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ ok: false, error: "Bitte gültige E-Mail angeben." }, 400);
    const { data: st } = await sb.from("newsletter_admin_state").select("doi_template_id,list_id").eq("id", 1).maybeSingle();
    if (!st?.doi_template_id || !st?.list_id) return json({ ok: false, error: "not_configured" }, 503);
    const r = await brevo("/contacts/doubleOptinConfirmation", "POST", { email, attributes: name ? { VORNAME: name.split(/\s+/)[0] } : {}, includeListIds: [st.list_id], templateId: st.doi_template_id, redirectionUrl: "https://www.warrenwill.net/?newsletter=confirmed#community" });
    await sb.from("crm_audit").insert({ actor: "website", action: "newsletter_doi_requested", entity_id: email, details: { status: r.status } });
    return r.status < 300 ? json({ ok: true }) : json({ ok: false, error: "provider" }, 502);
  }

  const token = req.headers.get("x-newsletter-admin-token") || "";
  const { data: st } = await sb.from("newsletter_admin_state").select("*").eq("id", 1).maybeSingle();
  if (!token || !st || (await sha(token)) !== st.token_hash) return json({ ok: false, error: "unauthorised" }, 401);

  const LIST_ID = st.list_id;
  if (b.action === "setup_list") {
    if (LIST_ID) return json({ ok: true, id: LIST_ID, existing: true });
    const f = await brevo("/contacts/folders?limit=10");
    const folderId = f.data?.folders?.[0]?.id;
    const r = await brevo("/contacts/lists", "POST", { name: "WarrenWill Inner Circle – Newsletter (Double Opt-in)", folderId });
    if (r.status >= 300) return json({ ok: false, provider: r.data }, 502);
    await sb.from("newsletter_admin_state").update({ list_id: r.data.id }).eq("id", 1);
    return json({ ok: true, id: r.data.id });
  }
  if (b.action === "state") {
    const [acct, list, camp, tpl, senders] = await Promise.all([brevo("/account"), LIST_ID ? brevo(`/contacts/lists/${LIST_ID}`) : Promise.resolve({ status: 0, data: null }), brevo(`/emailCampaigns/${CAMPAIGN_ID}`), brevo("/smtp/templates?limit=50"), brevo("/senders")]);
    return json({ ok: true, account: acct.data?.email, plan: acct.data?.plan, list: { status: list.status, name: list.data?.name, subscribers: list.data?.uniqueSubscribers ?? list.data?.totalSubscribers }, campaign: { status: camp.status, name: camp.data?.name, subject: camp.data?.subject, state: camp.data?.status, recipients: camp.data?.recipients, sender: camp.data?.sender }, templates: (tpl.data?.templates || []).map((t: any) => ({ id: t.id, name: t.name, tag: t.tag, active: t.isActive })), senders: (senders.data?.senders || []).map((s: any) => ({ email: s.email, active: s.active })), doi_template_id: st.doi_template_id, list_id: LIST_ID });
  }
  if (b.action === "setup_doi_template") {
    const r = await brevo("/smtp/templates", "POST", { templateName: "WarrenWill Inner Circle – Double Opt-in", tag: "optin", isActive: true, sender: SENDER, subject: clean(b.subject, 150), htmlContent: String(b.html || "") });
    if (r.status >= 300) return json({ ok: false, provider: r.data }, 502);
    await sb.from("newsletter_admin_state").update({ doi_template_id: r.data.id }).eq("id", 1);
    return json({ ok: true, id: r.data.id });
  }
  if (b.action === "lists") {
    // Counts only: no contact details leave Brevo.
    const [l, at] = await Promise.all([brevo("/contacts/lists?limit=50"), brevo("/contacts/attributes")]);
    const ids: number[] = (Array.isArray(b.listIds) ? b.listIds : []).filter((x: unknown) => Number.isInteger(x)).slice(0, 10), seen = new Map<number, any>();
    for (const id of ids) for (let o = 0; ; o += 500) {
      const c = await brevo(`/contacts/lists/${id}/contacts?limit=500&offset=${o}`), rows = c.data?.contacts || [];
      for (const x of rows) seen.set(x.id, x);
      if (rows.length < 500) break;
    }
    const all = [...seen.values()], ok = all.filter((x) => !x.emailBlacklisted && x.email);
    return json({ ok: true, lists: (l.data?.lists || []).map((x: any) => ({ id: x.id, name: x.name, subscribers: x.uniqueSubscribers ?? x.totalSubscribers, blocked: x.totalBlacklisted })), attributes: (at.data?.attributes || []).map((x: any) => x.name), unique: all.length, mailable: ok.length, with_first_name: ok.filter((x) => x.attributes?.FIRSTNAME).length, with_vorname: ok.filter((x) => x.attributes?.VORNAME).length });
  }
  if (b.action === "report") {
    // Totals only, no contact details.
    const [g, l] = await Promise.all([brevo(`/emailCampaigns/${CAMPAIGN_ID}?statistics=globalStats`), brevo(`/emailCampaigns/${CAMPAIGN_ID}?statistics=linksStats`)]);
    return json({ ok: g.status < 300 && l.status < 300, status: g.data?.status, sent_at: g.data?.sentDate, global: g.data?.statistics?.globalStats, links: l.data?.statistics?.linksStats });
  }
  if (b.action === "history") {
    // Totals of earlier sent campaigns (benchmark), plus a fingerprint of the saved draft for the pre-send check.
    const [h, c] = await Promise.all([brevo("/emailCampaigns?status=sent&statistics=globalStats&limit=50&excludeHtmlContent=true"), brevo(`/emailCampaigns/${CAMPAIGN_ID}`)]);
    return json({ ok: h.status < 300 && c.status < 300, sent: (h.data?.campaigns || []).map((x: any) => ({ name: x.name, sent_at: x.sentDate, stats: x.statistics?.globalStats })), draft: { status: c.data?.status, scheduled_at: c.data?.scheduledAt, subject: c.data?.subject, preview: c.data?.previewText, reply_to: c.data?.replyTo, lists: c.data?.recipients?.lists, html_sha256: await sha(String(c.data?.htmlContent || "")), html_length: String(c.data?.htmlContent || "").length, html: b.html === true ? c.data?.htmlContent : undefined } });
  }
  if (b.action === "schedule_campaign") {
    const c = await brevo(`/emailCampaigns/${CAMPAIGN_ID}`), at = Date.parse(clean(b.at, 40));
    if (c.status >= 300) return json({ ok: false, error: "campaign unreadable" }, 502);
    const want = JSON.stringify((Array.isArray(b.listIds) ? b.listIds : []).slice().sort()), have = JSON.stringify((c.data?.recipients?.lists || []).slice().sort());
    if (c.data?.status !== "draft") return json({ ok: false, error: "not a draft", status: c.data?.status }, 409);
    if ((await sha(String(c.data?.htmlContent || ""))) !== b.html_sha256 || c.data?.subject !== b.subject || want !== have) return json({ ok: false, error: "draft differs from the approved version" }, 409);
    if (!(at > Date.now() + 5 * 60_000 && at < Date.now() + 7 * 86_400_000)) return json({ ok: false, error: "time must be 5 minutes to 7 days ahead" }, 400);
    const r = await brevo(`/emailCampaigns/${CAMPAIGN_ID}`, "PUT", { scheduledAt: new Date(at).toISOString() });
    await sb.from("crm_audit").insert({ actor: "newsletter_admin", action: "newsletter_scheduled", entity_id: String(CAMPAIGN_ID), details: { status: r.status, at: new Date(at).toISOString() } });
    const n = await brevo(`/emailCampaigns/${CAMPAIGN_ID}`);
    return json({ ok: r.status < 300, provider: r.data, status: n.data?.status, scheduled_at: n.data?.scheduledAt }, r.status < 300 ? 200 : 502);
  }
  if (b.action === "cancel_campaign") {
    const r = await brevo(`/emailCampaigns/${CAMPAIGN_ID}/status`, "PUT", { status: "suspended" });
    const n = await brevo(`/emailCampaigns/${CAMPAIGN_ID}`);
    return json({ ok: r.status < 300, provider: r.data, status: n.data?.status });
  }
  if (b.action === "update_campaign") {
    const body: any = { subject: clean(b.subject, 200), previewText: clean(b.previewText, 200), htmlContent: String(b.html || ""), sender: SENDER, replyTo: SENDER.email };
    const lists = (Array.isArray(b.listIds) ? b.listIds : []).filter((x: unknown) => Number.isInteger(x));
    if (lists.length || LIST_ID) body.recipients = { listIds: lists.length ? lists : [LIST_ID] };
    if (b.name) body.name = clean(b.name, 120);
    const r = await brevo(`/emailCampaigns/${CAMPAIGN_ID}`, "PUT", body);
    return r.status < 300 ? json({ ok: true }) : json({ ok: false, provider: r.data }, 502);
  }
  if (b.action === "send_test") {
    const to = (Array.isArray(b.to) ? b.to : []).map((x: unknown) => clean(x, 160).toLowerCase()).filter((x: string) => TEST_ALLOWED.has(x));
    if (!to.length) return json({ ok: false, error: "test recipient is not approved" }, 400);
    if (b.direct === true) {
      // For approved inboxes that are not Brevo contacts: the saved campaign as one ordinary email.
      const c = await brevo(`/emailCampaigns/${CAMPAIGN_ID}`);
      if (c.status >= 300 || !c.data?.htmlContent) return json({ ok: false, error: "campaign unreadable" }, 502);
      const html = String(c.data.htmlContent).replace(/{%\s*if contact\.VORNAME\s*%}[\s\S]*?{%\s*endif\s*%}/g, clean(b.name, 60) ? " " + clean(b.name, 60).replace(/[<>&"{}]/g, "") : "").replace(/{{\s*unsubscribe\s*}}/g, "mailto:" + SENDER.email);
      const d = await brevo("/smtp/email", "POST", { sender: SENDER, replyTo: { email: SENDER.email }, to: to.map((email: string) => ({ email })), subject: "[Test] " + c.data.subject, htmlContent: html });
      return d.status < 300 ? json({ ok: true, to, id: d.data?.messageId }) : json({ ok: false, provider: d.data }, 502);
    }
    const r = await brevo(`/emailCampaigns/${CAMPAIGN_ID}/sendTest`, "POST", { emailTo: to });
    return r.status < 300 ? json({ ok: true, to }) : json({ ok: false, provider: r.data }, 502);
  }
  return json({ ok: false, error: "unknown action" }, 400);
});
