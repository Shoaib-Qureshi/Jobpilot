import { getSupabaseAdmin } from "./supabase";

type TelegramResponse<T> = { ok: boolean; result?: T; description?: string };

function token(): string {
  const value = process.env.TELEGRAM_BOT_TOKEN;
  if (!value) throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  return value;
}

async function telegramCall<T>(
  method: string,
  body: Record<string, unknown>,
): Promise<T> {
  const response = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json() as TelegramResponse<T>;
  if (!response.ok || !payload.ok) {
    throw new Error(`Telegram ${method} failed: ${payload.description ?? response.status}`);
  }
  return payload.result as T;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

type MatchWithJob = {
  id: string;
  score: number;
  reasoning: string;
  apply_kind: "email" | "portal";
  jobs: {
    title: string;
    company: string;
    location: string;
    source: string;
    apply_url: string;
    apply_email: string | null;
    kind: "job" | "gig";
    salary: string | null;
  };
};

export async function sendMatch(
  chatId: string,
  match: MatchWithJob,
): Promise<string> {
  const isGig = match.jobs.kind === "gig";
  const kindTag = isGig ? "🧩 Gig" : "💼 Job";
  const icon = match.apply_kind === "email"
    ? `✉️ email-apply → ${escapeHtml(match.jobs.apply_email ?? "")}`
    : "🔗 portal/manual";
  const text = [
    `${kindTag} · <b>Match ${match.score}/100 — ${escapeHtml(match.jobs.title)} @ ${escapeHtml(match.jobs.company)}</b>`,
    `📍 ${escapeHtml(match.jobs.location || "Location not listed")} · via ${escapeHtml(match.jobs.source)}`
      + (match.jobs.salary ? ` · 💰 ${escapeHtml(match.jobs.salary)}` : ""),
    `<b>Why:</b> ${escapeHtml(match.reasoning)}`,
    `<b>Apply path:</b> ${icon}`,
    `<a href="${escapeHtml(match.jobs.apply_url)}">${isGig ? "Open gig" : "Open job listing"}</a>`,
  ].join("\n");
  const result = await telegramCall<{ message_id: number }>("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [[
        { text: "✅ Approve", callback_data: `approve:${match.id}` },
        { text: "❌ Reject", callback_data: `reject:${match.id}` },
      ]],
    },
  });
  return String(result.message_id);
}

export async function sendText(chatId: string, text: string) {
  return telegramCall("sendMessage", { chat_id: chatId, text });
}

export type InlineButton = { text: string; callback_data: string };

export async function sendMessageWithButtons(
  chatId: string,
  text: string,
  keyboard: InlineButton[][],
): Promise<string> {
  const result = await telegramCall<{ message_id: number }>("sendMessage", {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: keyboard },
  });
  return String(result.message_id);
}

export async function sendDocument(
  chatId: string,
  bytes: Uint8Array,
  filename: string,
  caption?: string,
) {
  const form = new FormData();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  form.set("chat_id", chatId);
  form.set("document", new Blob([copy.buffer], { type: "application/pdf" }), filename);
  if (caption) form.set("caption", caption);
  const response = await fetch(`https://api.telegram.org/bot${token()}/sendDocument`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(30_000),
  });
  const payload = await response.json() as TelegramResponse<unknown>;
  if (!response.ok || !payload.ok) {
    throw new Error(`Telegram sendDocument failed: ${payload.description ?? response.status}`);
  }
  return payload.result;
}

export async function answerCallback(callbackQueryId: string, text?: string) {
  return telegramCall("answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    ...(text ? { text } : {}),
  });
}

export async function editMatchMessage(input: {
  chatId: string;
  messageId: string | number;
  text: string;
  buttons?: InlineButton[][];
}) {
  return telegramCall("editMessageText", {
    chat_id: input.chatId,
    message_id: input.messageId,
    text: input.text,
    ...(input.buttons ? { reply_markup: { inline_keyboard: input.buttons } } : {}),
  });
}

export async function notifyPendingMatches(matchIds: string[], chatId: string) {
  if (!matchIds.length) return { notified: 0, failed: 0 };
  const { data, error } = await getSupabaseAdmin()
    .from("matches")
    .select("id,score,reasoning,apply_kind,jobs(title,company,location,source,apply_url,apply_email,kind,salary)")
    .in("id", matchIds)
    .eq("status", "pending");
  if (error) throw new Error(`Could not load Telegram matches: ${error.message}`);

  let notified = 0;
  let failed = 0;
  for (const row of data ?? []) {
    try {
      const messageId = await sendMatch(chatId, row as unknown as MatchWithJob);
      const { error: updateError } = await getSupabaseAdmin()
        .from("matches")
        .update({ telegram_message_id: messageId })
        .eq("id", row.id);
      if (updateError) throw updateError;
      notified += 1;
    } catch {
      failed += 1;
    }
  }
  return { notified, failed };
}
