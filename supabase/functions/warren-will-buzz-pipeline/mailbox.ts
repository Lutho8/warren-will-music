import { ImapFlow } from "npm:imapflow@2.12.1";
import { simpleParser } from "npm:mailparser@3.14.5";
import { Buffer } from "node:buffer";

type MailRequest = {
  action: string;
  folder?: string;
  before?: number;
  uid?: number;
  uid_validity?: string;
};

function positiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 4294967295;
}

function leafParts(node: any): any[] {
  return node.childNodes?.length ? node.childNodes.flatMap(leafParts) : [node];
}

export async function readMailbox(input: MailRequest) {
  if (!["mail_folders", "mail_list", "mail_read"].includes(input.action)) {
    return { status: 403, error: "Action outside mailbox scope." };
  }
  if (input.action !== "mail_folders" &&
    (typeof input.folder !== "string" || !input.folder || input.folder.length > 500)) {
    return { status: 400, error: "Choose a mailbox folder." };
  }
  if (input.before !== undefined && !positiveInteger(input.before)) {
    return { status: 400, error: "Invalid pagination position." };
  }
  if (input.action === "mail_read" &&
    (!positiveInteger(input.uid) || !/^[0-9]{1,20}$/.test(input.uid_validity ?? ""))) {
    return { status: 400, error: "A message UID and folder UID validity are required." };
  }
  const password = Deno.env.get("BOOKING_MAILBOX_PASSWORD");
  if (!password) return { status: 503, error: "The IONOS mailbox is not configured." };
  const client = new ImapFlow({
    host: "imap.ionos.de",
    port: 993,
    secure: true,
    auth: { user: "booking@warrenwilliam.de", pass: password },
    logger: false,
    connectionTimeout: 12000,
    socketTimeout: 15000,
    tls: { minVersion: "TLSv1.2" },
  });
  try {
    await client.connect();
    const folders = (await client.list()).filter((folder) => !folder.flags?.has("\\Noselect"));
    if (input.action === "mail_folders") {
      return { status: 200, folders: folders.map(({ path, specialUse }) => ({ path, special_use: specialUse })) };
    }
    const folder = folders.find(({ path }) => path === input.folder);
    if (!folder) return { status: 404, error: "Mailbox folder unavailable." };
    const box = await client.mailboxOpen(folder.path, { readOnly: true });
    const uidValidity = String(box.uidValidity);
    if (input.action === "mail_list") {
      const last = Math.min(box.exists, input.before === undefined ? box.exists : input.before - 1);
      const first = Math.max(1, last - 24);
      const rows = last > 0
        ? await client.fetchAll(`${first}:${last}`, { uid: true, envelope: true, size: true, flags: true })
        : [];
      return {
        status: 200,
        uid_validity: uidValidity,
        next_before: first > 1 ? first : null,
        messages: rows.reverse().map(({ uid, envelope, size, flags }) => ({
          uid, subject: envelope?.subject, date: envelope?.date,
          from: envelope?.from, to: envelope?.to, size, seen: flags?.has("\\Seen") ?? false,
        })),
      };
    }
    if (input.uid_validity !== uidValidity) {
      return { status: 409, error: "Folder identifiers changed. List the folder again." };
    }
    const metadata = await client.fetchOne(input.uid!, { size: true, envelope: true, bodyStructure: true }, { uid: true });
    if (!metadata) return { status: 404, error: "Message unavailable." };
    // Parsing a large source exceeds the worker's memory: load only its text part.
    if ((metadata.size ?? 0) > 2 * 1024 * 1024 && metadata.bodyStructure) {
      const parts = leafParts(metadata.bodyStructure);
      const isText = (part: any, type: string) => part.type === type && part.disposition !== "attachment";
      const text = parts.find((part) => isText(part, "text/plain")) ?? parts.find((part) => isText(part, "text/html"));
      let body = "";
      let truncated = false;
      if (text) {
        const { content } = await client.download(String(input.uid), text.part ?? "1", { uid: true, maxBytes: 400000 });
        const chunks: Uint8Array[] = [];
        for await (const chunk of content) chunks.push(chunk);
        body = Buffer.concat(chunks).toString("utf8");
        if (text.type === "text/html") {
          body = body.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n").replace(/<[^>]+>/g, "");
        }
        truncated = body.length > 24000 || (text.size ?? 0) > 400000;
      }
      const people = (list: any[] | undefined) => (list ?? []).map(({ name, address }) => name ? `"${name}" <${address}>` : address).join(", ");
      return {
        status: 200,
        message: {
          from: people(metadata.envelope?.from), to: people(metadata.envelope?.to),
          subject: metadata.envelope?.subject, date: metadata.envelope?.date,
          body: body.slice(0, 24000), truncated,
          attachments: parts.filter((part) => part !== text && !/^text\/(plain|html)$/.test(part.type) || part.disposition === "attachment")
            .map((part) => ({ filename: part.dispositionParameters?.filename ?? part.parameters?.name, contentType: part.type, size: part.size })),
        },
      };
    }
    if ((metadata.size ?? 0) > 15 * 1024 * 1024) {
      return { status: 413, error: "Message exceeds the integration size limit. Open it in IONOS." };
    }
    const fetched = await client.fetchOne(input.uid!, { source: true }, { uid: true });
    if (!fetched || !fetched.source) return { status: 404, error: "Message unavailable." };
    const parsed = await simpleParser(fetched.source, { skipImageLinks: true });
    const body = parsed.text ?? "";
    return {
      status: 200,
      message: {
        from: parsed.from?.text,
        to: Array.isArray(parsed.to) ? parsed.to.map(({ text }) => text) : parsed.to?.text,
        subject: parsed.subject, date: parsed.date,
        body: body.slice(0, 24000), truncated: body.length > 24000,
        attachments: parsed.attachments.map(({ filename, contentType, size }) => ({ filename, contentType, size })),
      },
    };
  } catch {
    return { status: 502, error: "The IONOS mailbox could not be read." };
  } finally {
    client.close();
  }
}
