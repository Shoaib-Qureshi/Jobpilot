const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
const baseUrl = process.env.APP_BASE_URL || "http://localhost:3000";

if (!token || !secret) {
  console.error("TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET are required.");
  process.exit(1);
}

let offset = 0;
let stopping = false;

process.on("SIGINT", () => {
  stopping = true;
  console.log("\nStopping Telegram local bridge…");
});

console.log(`Telegram local bridge → ${baseUrl}/api/telegram/webhook`);
console.log("Waiting for bot messages and button clicks. Press Ctrl+C to stop.");

while (!stopping) {
  try {
    const updatesResponse = await fetch(
      `https://api.telegram.org/bot${token}/getUpdates?timeout=25&offset=${offset}`,
      { signal: AbortSignal.timeout(30_000) },
    );
    const updatesPayload = await updatesResponse.json();
    if (!updatesPayload.ok) {
      throw new Error(updatesPayload.description || "Telegram getUpdates failed");
    }

    for (const update of updatesPayload.result) {
      const webhookResponse = await fetch(`${baseUrl}/api/telegram/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": secret,
        },
        body: JSON.stringify(update),
        signal: AbortSignal.timeout(290_000),
      });
      const responseText = await webhookResponse.text();
      if (!webhookResponse.ok) {
        throw new Error(`Local webhook ${webhookResponse.status}: ${responseText}`);
      }
      offset = update.update_id + 1;
      const kind = update.callback_query ? "button" : "message";
      console.log(`Processed ${kind} update ${update.update_id}`);
    }
  } catch (error) {
    if (stopping) break;
    console.error(error instanceof Error ? error.message : error);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
