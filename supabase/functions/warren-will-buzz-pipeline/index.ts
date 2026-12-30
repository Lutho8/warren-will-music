import { createClient } from "jsr:@supabase/supabase-js@2.57.4";
import { readMailbox } from "./mailbox.ts";

const projectUrl = Deno.env.get("SUPABASE_URL")!;
const db = createClient(
  projectUrl,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const sendActions = new Map([
  ["mail_verify", "verify"],
  ["mail_test_send", "test_send"],
  ["mail_test_check", "test_check"],
  ["mail_send", "send"],
  ["mail_send_internal", "send_internal"],
  ["mail_reconcile_send", "reconcile_send"],
]);

function reply(status: number, body: unknown) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return reply(405, { error: "Use POST." });

  const key = request.headers.get("x-warren-pipeline-key") ?? "";
  if (!/^[a-f0-9]{64}$/.test(key)) {
    return reply(401, { error: "Invalid integration credential." });
  }
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const digest = Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 4_000_000) return reply(413, { error: "Request too large." });
    body = JSON.parse(raw);
    // Only internal mail carries files; every other action keeps the small limit.
    if (raw.length > 16_384 && body?.action !== "mail_send_internal") {
      return reply(413, { error: "Request too large." });
    }
  } catch {
    return reply(400, { error: "Expected a JSON request." });
  }
  if (!body || typeof body.action !== "string" || body.action.length > 64) {
    return reply(400, { error: "An action is required." });
  }

  const sendAction = sendActions.get(body.action);
  if (sendAction) {
    try {
      const result = await fetch(new URL("/functions/v1/booking-mail", projectUrl), {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json", "x-warren-pipeline-key": key },
        body: JSON.stringify({ ...body, action: sendAction }),
      });
      return reply(result.status, await result.json());
    } catch {
      return reply(502, { error: "Booking mail did not return a result. Check the dispatch before retrying." });
    }
  }

  if (body.action.startsWith("mail_")) {
    const auth = await db.rpc("warren_will_buzz_mailbox_authorized", { p_digest: digest });
    if (auth.error) return reply(503, { error: "Mailbox authorization is unavailable." });
    if (auth.data !== true) return reply(401, { error: "Invalid integration credential." });
    const { status, ...payload } = await readMailbox(body);
    return reply(status, payload);
  }

  const input = { p_digest: digest, p_input: body };
  const { data, error } = body.action === "conversation"
    ? await db.rpc("warren_will_buzz_conversation", input)
    : await db.rpc("warren_will_buzz_pipeline", { ...input, p_action: body.action });
  if (error || !Number.isInteger(data?.status)) {
    return reply(500, { error: "The booking pipeline is temporarily unavailable." });
  }
  const { status, ...payload } = data;
  return reply(status, payload);
});
