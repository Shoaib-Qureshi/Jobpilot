import { resumeSchema, type Resume } from "./profile";

function extractJson(content: string): unknown {
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

export async function requestOpenRouterJson(
  system: string,
  user: string,
): Promise<unknown> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  const model = process.env.OPENROUTER_MODEL;
  if (!apiKey || !model) throw new Error("OpenRouter is not configured");

  let lastError = "OpenRouter returned invalid JSON";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.APP_BASE_URL ?? "http://localhost:3000",
        "X-Title": "JobPilot",
      },
      body: JSON.stringify({
        model,
        response_format: { type: "json_object" },
        temperature: 0,
        messages: [
          {
            role: "system",
            content: attempt === 0 ? system : `${system}\nYour previous response was invalid. Return valid JSON only.`,
          },
          { role: "user", content: user },
        ],
      }),
      signal: AbortSignal.timeout(120_000),
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`OpenRouter request failed (${response.status}): ${detail.slice(0, 300)}`);
    }

    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) {
      lastError = "OpenRouter returned an empty response";
      continue;
    }
    try {
      return extractJson(content);
    } catch (error) {
      lastError = error instanceof Error ? error.message : lastError;
    }
  }
  throw new Error(lastError);
}

export async function extractResume(resumeText: string): Promise<Resume> {
  const output = await requestOpenRouterJson(
    `You convert resumes into structured JSON. Extract only facts present in the resume. Never invent employers, dates, titles, skills, metrics, degrees, or certifications. Return JSON with this shape: {"summary":string|null,"skills":string[],"experience":[{"company":string,"title":string,"start":string|null,"end":string|null,"location":string|null,"bullets":string[]}],"education":[{"school":string,"degree":string|null,"year":string|null}],"certifications":string[],"links":{"linkedin":string|null,"github":string|null,"portfolio":string|null}}.`,
    resumeText.slice(0, 30000),
  );
  return resumeSchema.parse(output);
}
