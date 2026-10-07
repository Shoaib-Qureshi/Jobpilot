import { NextRequest, NextResponse, after } from "next/server";
import {
  applicationSubject,
  deliverPortal,
  saveApplicationDraft,
  sendApplicationEmail,
} from "@/lib/delivery";
import { companyWebsite, discoverHiringEmail } from "@/lib/email-discovery";
import { getSupabaseAdmin } from "@/lib/supabase";
import { runScan } from "@/lib/scan";
import { generateTailoredApplication } from "@/lib/tailoring";
import {
  answerCallback,
  editMatchMessage,
  sendMessageWithButtons,
  sendText,
} from "@/lib/telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type TelegramUpdate = {
  message?: {
    text?: string;
    chat: { id: number | string };
  };
  callback_query?: {
    id: string;
    data?: string;
    message?: {
      message_id: number;
      chat: { id: number | string };
    };
  };
};

function authorized(request: NextRequest): boolean {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET;
  const supplied = request.headers.get("x-telegram-bot-api-secret-token");
  return Boolean(expected && supplied && supplied === expected);
}

async function linkedChatId(): Promise<string | null> {
  const { data } = await getSupabaseAdmin()
    .from("profile")
    .select("telegram_chat_id")
    .eq("id", 1)
    .single();
  return data?.telegram_chat_id ?? null;
}

// /scan (jobs + gigs) and /gigs (freelance only) — run a hunt on demand.
// Telegram needs a fast webhook response, so the pipeline runs after the reply
// via after(); matches and the digest arrive as separate messages when done.
async function handleScanCommand(update: TelegramUpdate) {
  const message = update.message;
  if (!message?.text) return false;
  const command = message.text.trim().split(/\s+/)[0]?.toLowerCase();
  if (command !== "/scan" && command !== "/gigs") return false;
  const only = command === "/gigs" ? ("gig" as const) : undefined;
  const chatId = String(message.chat.id);
  if (await linkedChatId() !== chatId) {
    await sendText(chatId, "This chat is not linked to JobPilot.");
    return true;
  }
  await sendText(
    chatId,
    only === "gig"
      ? "🧩 Hunting freelance gigs now — matches will arrive here in a minute or two…"
      : "🔎 Scanning all sources now — matches will arrive here in a minute or two…",
  );
  after(async () => {
    try {
      await runScan({ only });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown error";
      await sendText(chatId, `⚠️ Scan failed — ${reason}`).catch(() => undefined);
    }
  });
  return true;
}

async function handleStart(update: TelegramUpdate) {
  const message = update.message;
  if (!message?.text?.startsWith("/start")) return false;
  const chatId = String(message.chat.id);
  const code = message.text.trim().split(/\s+/)[1];
  const expectedCode = process.env.TELEGRAM_LINK_CODE;

  if (!expectedCode || code !== expectedCode) {
    if (await linkedChatId() === chatId) {
      await sendText(chatId, "✅ Already linked. /scan hunts jobs + gigs, /gigs hunts freelance only.");
    } else {
      await sendText(chatId, "Link code invalid. Open JobPilot setup and try again.");
    }
    return true;
  }

  const { error } = await getSupabaseAdmin()
    .from("profile")
    .update({ telegram_chat_id: chatId })
    .eq("id", 1);
  if (error) throw new Error(`Could not link Telegram: ${error.message}`);
  await sendText(chatId, "✅ JobPilot linked. Strong job matches will arrive here.");
  return true;
}

// Atomic status transition: returns true only for the request that actually
// flipped the row. Duplicate callbacks (double-tap, redelivery, second poller)
// match zero rows and must stop, or emails would be sent twice.
async function claimStatus(matchId: string, from: string, to: string): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin()
    .from("matches")
    .update({ status: to, error: null })
    .eq("id", matchId)
    .eq("status", from)
    .select("id");
  if (error) throw new Error(`Could not update match: ${error.message}`);
  return Boolean(data?.length);
}

type CallbackJob = {
  title: string;
  company: string;
  apply_email: string | null;
  apply_url: string;
  employer_website: string | null;
};

const SEND_BUTTONS = (matchId: string) => [[
  { text: "📤 Send", callback_data: `send:${matchId}` },
  { text: "📝 Draft", callback_data: `draft:${matchId}` },
  { text: "🚫 Cancel", callback_data: `cancel:${matchId}` },
]];

async function handleCallback(update: TelegramUpdate) {
  const callback = update.callback_query;
  if (!callback?.data || !callback.message) return false;
  const [action, matchId] = callback.data.split(":");
  if (!["approve", "reject", "send", "draft", "cancel"].includes(action) || !matchId) return false;
  const chatId = String(callback.message.chat.id);
  const messageId = callback.message.message_id;

  const supabase = getSupabaseAdmin();
  const { data: profile, error: profileError } = await supabase
    .from("profile")
    .select("telegram_chat_id,sender_name")
    .eq("id", 1)
    .single();
  if (profileError || profile.telegram_chat_id !== chatId) {
    await answerCallback(callback.id, "This Telegram account is not linked.");
    return true;
  }

  const { data: match, error: matchError } = await supabase
    .from("matches")
    .select("id,status,job_id,apply_kind,cover_letter_text,jobs(title,company,apply_email,apply_url,employer_website)")
    .eq("id", matchId)
    .single();
  if (matchError || !match) {
    await answerCallback(callback.id, "Match not found.");
    return true;
  }
  const job = match.jobs as unknown as CallbackJob;

  if (action === "reject") {
    if (!(await claimStatus(matchId, "pending", "rejected"))) {
      await answerCallback(callback.id, `Already handled: ${match.status}`).catch(() => undefined);
      return true;
    }
    await editMatchMessage({
      chatId,
      messageId,
      text: `❌ Skipped — ${job.title} @ ${job.company}`,
    }).catch(() => undefined);
    await answerCallback(callback.id, "Skipped").catch(() => undefined);
    return true;
  }

  if (action === "cancel") {
    if (!(await claimStatus(matchId, "ready_to_send", "rejected"))) {
      await answerCallback(callback.id, `Already handled: ${match.status}`).catch(() => undefined);
      return true;
    }
    await editMatchMessage({
      chatId,
      messageId,
      text: `🚫 Cancelled — nothing was sent.\n${job.title} @ ${job.company}`,
    }).catch(() => undefined);
    await answerCallback(callback.id, "Cancelled").catch(() => undefined);
    return true;
  }

  if (action === "send") {
    if (!(await claimStatus(matchId, "ready_to_send", "sending"))) {
      await answerCallback(callback.id, `Already handled: ${match.status}`).catch(() => undefined);
      return true;
    }
    await answerCallback(callback.id).catch(() => undefined);
    await editMatchMessage({ chatId, messageId, text: "📤 Sending…" }).catch(() => undefined);
    try {
      const result = await sendApplicationEmail(matchId);
      await editMatchMessage({
        chatId,
        messageId,
        text: `✅ Sent to ${result.to}\n${job.title} @ ${job.company}`,
      }).catch(() => undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      if (message.includes("Daily Gmail send cap")) {
        // Not a failure — keep the draft and its buttons for tomorrow.
        await supabase.from("matches").update({ status: "ready_to_send" }).eq("id", matchId);
        await editMatchMessage({
          chatId,
          messageId,
          text: `⏳ Daily send cap reached — draft kept, tap Send again tomorrow.\n${job.title} @ ${job.company}`,
          buttons: SEND_BUTTONS(matchId),
        }).catch(() => undefined);
      } else {
        await supabase.from("matches").update({ status: "error", error: message }).eq("id", matchId);
        await editMatchMessage({
          chatId,
          messageId,
          text: `⚠️ Send failed — ${message}`,
        }).catch(() => undefined);
      }
    }
    return true;
  }

  if (action === "draft") {
    // Reuses 'sending' as the in-flight lock so Send and Draft can't race.
    if (!(await claimStatus(matchId, "ready_to_send", "sending"))) {
      await answerCallback(callback.id, `Already handled: ${match.status}`).catch(() => undefined);
      return true;
    }
    await answerCallback(callback.id).catch(() => undefined);
    await editMatchMessage({ chatId, messageId, text: "📝 Saving draft to your Gmail…" }).catch(() => undefined);
    try {
      const result = await saveApplicationDraft(matchId);
      await editMatchMessage({
        chatId,
        messageId,
        text: `📝 Saved to your Gmail Drafts (To: ${result.to})\n${job.title} @ ${job.company}\nEdit and send it from Gmail.`,
      }).catch(() => undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      // Not fatal — restore the draft and its buttons for another try.
      await supabase.from("matches").update({ status: "ready_to_send" }).eq("id", matchId);
      await editMatchMessage({
        chatId,
        messageId,
        text: `⚠️ Could not save the Gmail draft — ${message}\n${job.title} @ ${job.company}`,
        buttons: SEND_BUTTONS(matchId),
      }).catch(() => undefined);
    }
    return true;
  }

  // action === "approve"
  if (match.status === "pending") {
    if (!(await claimStatus(matchId, "pending", "approved"))) {
      await answerCallback(callback.id, "Already being processed.").catch(() => undefined);
      return true;
    }
  } else if (match.status !== "approved") {
    // "approved" without a draft means a previous attempt crashed — allow retry.
    await answerCallback(callback.id, `Already handled: ${match.status}`).catch(() => undefined);
    return true;
  }
  await answerCallback(callback.id).catch(() => undefined);
  await editMatchMessage({
    chatId,
    messageId,
    text: `⏳ Approved — ${job.title} @ ${job.company}\nPreparing your application draft…`,
  }).catch(() => undefined);

  try {
    await generateTailoredApplication(matchId);

    // Find where this application can be emailed. Jobs without a listed email
    // get one chance at discovery on the company's own website.
    let recipient = job.apply_email;
    let discovered = false;
    if (!recipient && companyWebsite(job)) {
      recipient = await discoverHiringEmail(companyWebsite(job));
      if (recipient) {
        discovered = true;
        await supabase.from("jobs").update({ apply_email: recipient }).eq("id", match.job_id);
        await supabase.from("matches").update({ apply_kind: "email" }).eq("id", matchId);
      }
    }

    if (recipient) {
      await supabase.from("matches").update({ status: "ready_to_send" }).eq("id", matchId);
      const { data: fresh } = await supabase
        .from("matches")
        .select("cover_letter_text")
        .eq("id", matchId)
        .single();
      const override = process.env.APPLICATION_EMAIL_OVERRIDE?.trim();
      const subject = applicationSubject(job.title, profile.sender_name);
      const preview = [
        `✍️ Draft ready — ${job.title} @ ${job.company}`,
        override
          ? `To: ${override} (safe mode — real target: ${recipient})`
          : `To: ${recipient}${discovered ? " (found on company website)" : ""}`,
        `Subject: ${override ? "[TEST] " : ""}${subject}`,
        "",
        fresh?.cover_letter_text ?? "",
      ].join("\n").slice(0, 3900);
      await sendMessageWithButtons(chatId, preview, SEND_BUTTONS(matchId));
      await editMatchMessage({
        chatId,
        messageId,
        text: `✍️ Draft ready — ${job.title} @ ${job.company}\nReview the preview below, then tap Send.`,
      }).catch(() => undefined);
    } else {
      await deliverPortal(matchId);
      await editMatchMessage({
        chatId,
        messageId,
        text: `📎 Ready to upload — ${job.title} @ ${job.company}\nNo hiring email found; resume and cover letter sent below for manual apply.`,
      }).catch(() => undefined);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    await supabase.from("matches").update({ status: "error", error: message }).eq("id", matchId);
    await editMatchMessage({
      chatId,
      messageId,
      text: `⚠️ Application failed — ${message}`,
    }).catch(() => undefined);
  }
  return true;
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const update = await request.json() as TelegramUpdate;
    if (await handleScanCommand(update)) return NextResponse.json({ ok: true });
    if (await handleStart(update)) return NextResponse.json({ ok: true });
    if (await handleCallback(update)) return NextResponse.json({ ok: true });
    return NextResponse.json({ ok: true, ignored: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Webhook failed" },
      { status: 500 },
    );
  }
}
