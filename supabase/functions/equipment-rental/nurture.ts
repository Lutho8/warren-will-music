// Customer emails for website rental requests, sent from booking@warrenwilliam.de via IONOS.
// Stages (stored per row in rental_details.nurture):
//   confirm  – right after a website request (status draft)
//   checklist – status reserved, pickup within the next 48 h
//   thanks   – status returned, return within the last 7 days
// Only rows with rental_details.source = 'website-rental' and a request_id are nurtured.
export type Row = { id: string; status: string; starts_at: string; ends_at: string; offer_code: string; total_cents: number; customer_name: string; rental_details: Record<string, any> };
export type Group = { request_id: string; email: string; name: string; rows: Row[] };
export type Stage = "confirm" | "checklist" | "thanks";

const SITE = "https://www.warrenwill.net/dj-equipment-mieten-muenchen.html";
const GUIDE = "https://www.warrenwill.net/assets/WARREN_WILL_Equipment_Hire_Customer_Guide_Munich.pdf";
const WA = "https://wa.me/4915111625271";
const esc = (t: unknown) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const euro = (c: number) => (c / 100).toLocaleString("de-DE", { maximumFractionDigits: 2 }) + " €";
const when = (s: string) => new Date(s).toLocaleString("de-DE", { timeZone: "Europe/Berlin", weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const first = (n: string) => (n || "").trim().split(/\s+/)[0] || "";

export function groups(rows: Row[]): Group[] {
  const m = new Map<string, Group>();
  for (const r of rows) {
    const d = r.rental_details || {};
    if (d.source !== "website-rental" || !d.request_id || !d.email) continue;
    const g = m.get(d.request_id) || { request_id: d.request_id, email: d.email, name: r.customer_name, rows: [] };
    g.rows.push(r);
    m.set(d.request_id, g);
  }
  return [...m.values()];
}

export function dueStage(g: Group, now = new Date()): Stage | null {
  const sent = (s: Stage) => g.rows.some((r) => r.rental_details?.nurture?.[s]);
  const st = new Set(g.rows.map((r) => r.status));
  const start = new Date(g.rows[0].starts_at).getTime(), end = new Date(g.rows[0].ends_at).getTime(), t = now.getTime();
  const requested = new Date(g.rows[0].rental_details?.requested_at || 0).getTime();
  if (st.has("returned") && !sent("thanks") && t - end < 7 * 864e5 && t >= end) return "thanks";
  if (st.has("reserved") && !sent("checklist") && start - t <= 48 * 36e5 && start > t) return "checklist";
  if (!sent("confirm") && st.has("draft") && t - requested < 2 * 864e5 && start > t) return "confirm";
  return null;
}

function shell(title: string, inner: string) {
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;background:#f4f1eb;padding:24px 12px;font:16px/1.55 Arial,Helvetica,sans-serif;color:#1d1b19"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden"><tr><td style="background:#070707;padding:20px 26px;color:#c8a96e;font:bold 14px Arial;letter-spacing:3px">WARREN WILL · EQUIPMENT</td></tr><tr><td style="padding:26px">${inner}<p style="margin:26px 0 0;color:#6b665e;font-size:13px">Fragen? Antworte einfach auf diese E-Mail oder schreib uns per <a href="${WA}" style="color:#8a6d35">WhatsApp +49 151 11625271</a>.<br>WARREN WILL · DJ-Equipment-Verleih München</p></td></tr></table></td></tr></table></body></html>`;
}
const btn = (href: string, label: string) => `<a href="${href}" style="display:inline-block;background:#c8a96e;color:#0b0b0b;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:999px;margin-top:8px">${esc(label)}</a>`;

export function render(stage: Stage, g: Group, names: Record<string, string>) {
  const r0 = g.rows[0], d = r0.rental_details || {};
  const total = g.rows.reduce((s, r) => s + (r.total_cents || 0), 0);
  const items = g.rows.map((r) => `<tr><td style="padding:6px 0;border-bottom:1px solid #eee">${esc(names[r.offer_code] || r.offer_code)}</td><td align="right" style="padding:6px 0;border-bottom:1px solid #eee">${euro(r.total_cents)}</td></tr>`).join("");
  const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0;font-size:15px">${items}<tr><td style="padding-top:10px"><b>Gesamt</b> <span style="color:#6b665e">(zzgl. Kaution)</span></td><td align="right" style="padding-top:10px"><b>${euro(total)}</b></td></tr></table><p style="margin:0;color:#6b665e;font-size:14px">${esc(when(r0.starts_at))} – ${esc(when(r0.ends_at))}<br>Übergabe: ${esc(d.logistics || "Selbstabholung")}${d.location ? " · " + esc(d.location) : ""}</p>`;
  const hi = `<p style="margin:0 0 12px">Servus ${esc(first(g.name))},</p>`;
  const itemList = g.rows.map((r) => names[r.offer_code] || r.offer_code).join(", ");
  if (stage === "confirm") {
    return {
      subject: `Deine Reservierung ist vorgemerkt: ${itemList}`,
      text: `Servus ${first(g.name)},\n\ndanke für deine Reservierung. Wir haben vorgemerkt: ${itemList}, ${when(r0.starts_at)} – ${when(r0.ends_at)}, ${euro(total)} zzgl. Kaution.\n\nSo geht's weiter:\n1. Wir prüfen Bestand und Logistik und schicken dir innerhalb von 48 Stunden Angebot und Mietvertrag.\n2. Nach Annahme und Zahlung von Miete und Kaution ist dein Termin fix.\n3. Übergabe mit Protokoll und Funktionstest in München – oder Lieferung.\n\nDie Reservierung ist unverbindlich; bis zur Bestätigung ist das Equipment nicht fest geblockt.\nMietguide: ${GUIDE}\n\nWARREN WILL`,
      html: shell("Reservierung vorgemerkt", `${hi}<p style="margin:0 0 6px">danke für deine Reservierung – wir haben sie vorgemerkt:</p>${table}<h3 style="margin:24px 0 8px;font-size:17px">So geht's weiter</h3><ol style="margin:0;padding-left:20px"><li style="margin-bottom:6px">Wir prüfen Bestand und Logistik und schicken dir <b>innerhalb von 48 Stunden</b> Angebot und Mietvertrag.</li><li style="margin-bottom:6px">Nach Annahme und Zahlung von Miete und Kaution ist dein Termin fix.</li><li>Übergabe mit Protokoll und Funktionstest in München – oder wir liefern.</li></ol><p style="margin:16px 0 0;color:#6b665e;font-size:14px">Die Reservierung ist unverbindlich; bis zur Bestätigung ist das Equipment nicht fest geblockt.</p><p style="margin:18px 0 0">${btn(GUIDE, "Mietguide ansehen (PDF)")}</p>`),
    };
  }
  if (stage === "checklist") {
    return {
      subject: `Bald geht's los – deine Checkliste für die Übergabe`,
      text: `Servus ${first(g.name)},\n\nam ${when(r0.starts_at)} ist Übergabe für: ${itemList}.\n\nCheckliste:\n- Gültigen Lichtbildausweis mitbringen\n- Kaution laut Angebot (falls noch nicht überwiesen)\n- Transport: genug Platz, Geräte in den Cases liegend transportieren\n- Musik: USB drive mit deiner exportierten Library vorbereiten\n- Beim Funktionstest kurz alles mitprüfen – dann bist du sicher\n\nRückgabe: ${when(r0.ends_at)}. Bei Verspätung bitte sofort melden.\n\nWARREN WILL`,
      html: shell("Checkliste Übergabe", `${hi}<p style="margin:0 0 6px">bald ist Übergabe – hier alles auf einen Blick:</p>${table}<h3 style="margin:24px 0 8px;font-size:17px">Checkliste</h3><ul style="margin:0;padding-left:20px"><li>Gültigen <b>Lichtbildausweis</b> mitbringen</li><li><b>Kaution</b> laut Angebot, falls noch nicht überwiesen</li><li><b>Transport</b>: genug Platz, Geräte in den Cases liegend transportieren</li><li><b>Musik</b>: USB drive mit deiner exportierten Library vorbereiten</li><li>Beim <b>Funktionstest</b> kurz alles mitprüfen</li></ul><p style="margin:16px 0 0">Rückgabe: <b>${esc(when(r0.ends_at))}</b>. Bei Verspätung bitte sofort melden.</p>`),
    };
  }
  const again = `${SITE}?setup=${encodeURIComponent(r0.offer_code)}#buchen`;
  return {
    subject: `Danke fürs Mieten – wie lief dein Event?`,
    text: `Servus ${first(g.name)},\n\ndanke, dass du mit WARREN WILL Equipment gemietet hast. Wie lief dein Event? Antworte gern kurz auf diese E-Mail – dein Feedback hilft uns sehr.\n\nNächstes Event? Dein Setup ist mit einem Klick wieder reserviert: ${again}\n\nWARREN WILL`,
    html: shell("Danke", `${hi}<p style="margin:0 0 12px">danke, dass du mit WARREN WILL Equipment gemietet hast. <b>Wie lief dein Event?</b> Antworte gern kurz auf diese E-Mail – dein Feedback hilft uns, den Verleih noch besser zu machen.</p><p style="margin:0 0 6px">Nächstes Event schon in Planung? Dein Setup ist mit einem Klick wieder vorgemerkt:</p><p style="margin:0">${btn(again, "Setup wieder reservieren")}</p>`),
  };
}

export async function sendStage(sb: any, g: Group, stage: Stage, names: Record<string, string>) {
  const password = Deno.env.get("BOOKING_MAILBOX_PASSWORD") || "";
  if (!password) return { ok: false, error: "mailbox_not_configured" };
  const { default: nodemailer } = await import("npm:nodemailer@10.6.0");
  const t = nodemailer.createTransport({ host: "smtp.ionos.de", port: 465, secure: true, auth: { user: "booking@warrenwilliam.de", pass: password }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 25000, tls: { minVersion: "TLSv1.2" } });
  const m = render(stage, g, names);
  try {
    const res = await t.sendMail({ from: '"WARREN WILL Equipment" <booking@warrenwilliam.de>', to: g.email, replyTo: "booking@warrenwilliam.de", subject: m.subject, text: m.text, html: m.html });
    if (!res.accepted?.length) return { ok: false, error: "not_accepted" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : "smtp_error" };
  } finally { t.close(); }
  const at = new Date().toISOString();
  for (const r of g.rows) {
    const d = { ...(r.rental_details || {}), nurture: { ...(r.rental_details?.nurture || {}), [stage]: at } };
    await sb.from("equipment_bookings").update({ rental_details: d }).eq("id", r.id);
  }
  await sb.from("crm_audit").insert({ actor: "website", action: `equipment_rental_email_${stage}`, entity_id: g.rows.map((r) => r.id).join(","), details: { email: g.email, request_id: g.request_id } });
  return { ok: true };
}
