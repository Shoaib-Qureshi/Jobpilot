import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { getSupabaseAdmin } from "./supabase";

async function accessToken(refreshToken: string): Promise<string> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json() as { access_token?: string; error_description?: string };
  if (!response.ok || !payload.access_token) {
    throw new Error(payload.error_description ?? "Could not refresh Gmail access");
  }
  return payload.access_token;
}

function wrapBase64(value: string): string {
  return value.match(/.{1,76}/g)?.join("\r\n") ?? value;
}

function encodedHeader(value: string): string {
  return `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=`;
}

function htmlEmail(body: string): string {
  const escaped = body
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const linked = escaped
    .replace(
      /(https?:\/\/[^\s<]+)/g,
      '<a href="$1" style="color:#1769aa;text-decoration:none">$1</a>',
    )
    .replace(
      /\b([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b/gi,
      '<a href="mailto:$1" style="color:#1769aa;text-decoration:none">$1</a>',
    );
  const paragraphs = linked.split(/\n{2,}/).map((paragraph) =>
    `<p style="margin:0 0 16px;line-height:1.65">${paragraph.replace(/\n/g, "<br>")}</p>`,
  ).join("");
  return `<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif;color:#202124;font-size:15px"><div style="max-width:680px">${paragraphs}</div></body></html>`;
}

function mimeMessage(input: {
  from: string;
  to: string;
  subject: string;
  body: string;
  pdf: Uint8Array;
  filename: string;
}) {
  const boundary = `jobpilot_${Date.now().toString(36)}`;
  const alternative = `${boundary}_alternative`;
  return [
    `From: ${input.from}`,
    `To: ${input.to}`,
    `Subject: ${encodedHeader(input.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    `Content-Type: multipart/alternative; boundary="${alternative}"`,
    "",
    `--${alternative}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(Buffer.from(input.body, "utf8").toString("base64")),
    `--${alternative}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(Buffer.from(htmlEmail(input.body), "utf8").toString("base64")),
    `--${alternative}--`,
    `--${boundary}`,
    `Content-Type: application/pdf; name="${input.filename}"`,
    `Content-Disposition: attachment; filename="${input.filename}"`,
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(Buffer.from(input.pdf).toString("base64")),
    `--${boundary}--`,
  ].join("\r\n");
}

export async function sendGmail(input: {
  refreshToken: string;
  from: string;
  to: string;
  subject: string;
  body: string;
  pdf: Uint8Array;
  filename: string;
}) {
  const token = await accessToken(input.refreshToken);
  const raw = Buffer.from(mimeMessage(input), "utf8").toString("base64url");
  const response = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(30_000),
    },
  );
  const payload = await response.json() as { id?: string; error?: { message?: string } };
  if (!response.ok || !payload.id) {
    throw new Error(payload.error?.message ?? "Gmail send failed");
  }
  return payload.id;
}

async function sendViaSmtp(input: {
  from: string;
  to: string;
  subject: string;
  body: string;
  pdf: Uint8Array;
  filename: string;
  appPassword: string;
}): Promise<string> {
  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: input.from, pass: input.appPassword },
  });
  const info = await transporter.sendMail({
    from: input.from,
    to: input.to,
    subject: input.subject,
    text: input.body,
    html: htmlEmail(input.body),
    attachments: [{
      filename: input.filename,
      content: Buffer.from(input.pdf),
      contentType: "application/pdf",
    }],
  });
  return info.messageId ?? `smtp-${Date.now()}`;
}

// Prefers SMTP with a Gmail App Password (never expires) and falls back to the
// OAuth refresh token (expires every 7 days while the OAuth app is in testing).
export async function sendApplicationMail(input: {
  from: string;
  to: string;
  subject: string;
  body: string;
  pdf: Uint8Array;
  filename: string;
  refreshToken?: string | null;
}): Promise<string> {
  const appPassword = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
  if (appPassword) {
    return sendViaSmtp({ ...input, appPassword });
  }
  if (!input.refreshToken) {
    throw new Error("Gmail is not connected (no app password and no OAuth token)");
  }
  return sendGmail({
    refreshToken: input.refreshToken,
    from: input.from,
    to: input.to,
    subject: input.subject,
    body: input.body,
    pdf: input.pdf,
    filename: input.filename,
  });
}

// Saves the fully-formed application email (recipient, subject, body, resume
// attached) into the user's Gmail Drafts via IMAP, so they can edit and send
// it from Gmail themselves. Uses the same app password as SMTP sending.
export async function saveGmailDraft(input: {
  from: string;
  to: string;
  subject: string;
  body: string;
  pdf: Uint8Array;
  filename: string;
}): Promise<void> {
  const appPassword = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
  if (!appPassword) {
    throw new Error("Saving drafts needs GMAIL_APP_PASSWORD (IMAP)");
  }
  const raw = mimeMessage(input);
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: input.from, pass: appPassword },
    logger: false,
  });
  await client.connect();
  try {
    let draftsPath = "[Gmail]/Drafts";
    try {
      const mailboxes = await client.list();
      const drafts = mailboxes.find((box) => box.specialUse === "\\Drafts");
      if (drafts) draftsPath = drafts.path;
    } catch {
      // Listing failed — the Gmail default path almost always exists.
    }
    await client.append(draftsPath, raw, ["\\Draft"]);
  } finally {
    await client.logout().catch(() => undefined);
  }
}

export async function sentToday(): Promise<number> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const { count, error } = await getSupabaseAdmin()
    .from("applications")
    .select("id", { count: "exact", head: true })
    .gte("sent_at", start.toISOString());
  if (error) throw new Error(`Could not check daily send cap: ${error.message}`);
  return count ?? 0;
}
