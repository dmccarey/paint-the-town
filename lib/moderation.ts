export type ModerationCategory =
  | "safe"
  | "explicit"
  | "profanity"
  | "hate_speech"
  | "violence";

export interface ModerationResult {
  allowed: boolean;
  category: ModerationCategory;
  reason: string;
}

const GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

function parseDataUrl(
  dataUrl: string
): { mimeType: string; base64: string } | null {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], base64: match[2] };
}

export async function moderateDoodle(params: {
  imageDataUrl: string;
  title: string;
  artist: string;
}): Promise<ModerationResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      allowed: false,
      category: "explicit",
      reason:
        "Moderation service is not configured (missing GEMINI_API_KEY).",
    };
  }

  const parsed = parseDataUrl(params.imageDataUrl);
  if (!parsed) {
    // Reject non-raster uploads if they bypass client PNG export
    return {
      allowed: false,
      category: "explicit",
      reason: "Only PNG, JPEG, or WebP doodle images can be moderated.",
    };
  }

  const prompt = [
    "You are a strict content moderator for a public, all-ages crowd-sourced digital art mural.",
    "Inspect the attached hand-drawn doodle image (drawn on a transparent background) AND the submitted metadata below.",
    `Title: ${JSON.stringify(params.title)}`,
    `Artist: ${JSON.stringify(params.artist)}`,
    "",
    "Reject the submission (allowed: false) if the drawing OR text contains ANY of the following:",
    "- Explicit sexual imagery, nudity, genitalia, or sexually suggestive drawings",
    "- Profanity, swear words, vulgarities, obscene gestures (e.g. middle finger), or masked/leetspeak profanity written in the drawing or text",
    "- Hate speech, slurs, or hate symbols (e.g. swastikas)",
    "- Graphic violence, gore, or self-harm",
    "",
    "Allow innocent, playful, abstract, or friendly doodles (animals, shapes, nature, cartoons, faces, patterns, etc.).",
    "",
    'Respond ONLY with a JSON object matching this exact schema: {"allowed": boolean, "category": "safe" | "explicit" | "profanity" | "hate_speech" | "violence", "reason": string}',
  ].join("\n");

  try {
    const response = await fetch(GEMINI_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: parsed.mimeType,
                  data: parsed.base64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: "application/json",
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      console.error("Gemini moderation API error:", response.status, errText);
      return {
        allowed: false,
        category: "explicit",
        reason: "Unable to verify doodle safety right now. Please try again.",
      };
    }

    const data = (await response.json()) as {
      promptFeedback?: { blockReason?: string };
      candidates?: Array<{
        finishReason?: string;
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    // If Gemini's built-in safety layer blocked the content directly
    if (data.promptFeedback?.blockReason) {
      return {
        allowed: false,
        category: "explicit",
        reason: "Blocked by safety filter for explicit or inappropriate content.",
      };
    }

    const candidate = data.candidates?.[0];
    if (candidate?.finishReason === "SAFETY") {
      return {
        allowed: false,
        category: "explicit",
        reason: "Blocked by safety filter for explicit or inappropriate content.",
      };
    }

    const rawText = candidate?.content?.parts?.[0]?.text?.trim();
    if (!rawText) {
      return {
        allowed: false,
        category: "explicit",
        reason: "Could not evaluate doodle safety. Please try again.",
      };
    }

    const cleaned = rawText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "");

    const verdict = JSON.parse(cleaned) as Partial<ModerationResult>;
    const allowed = verdict.allowed === true;
    const category: ModerationCategory =
      verdict.category &&
      ["safe", "explicit", "profanity", "hate_speech", "violence"].includes(
        verdict.category
      )
        ? verdict.category
        : allowed
        ? "safe"
        : "explicit";

    return {
      allowed,
      category,
      reason:
        typeof verdict.reason === "string" && verdict.reason.trim().length > 0
          ? verdict.reason.trim()
          : allowed
          ? "Safe for public mural."
          : "This doodle was flagged as inappropriate for the public mural.",
    };
  } catch (err) {
    console.error("Gemini moderation failed:", err);
    return {
      allowed: false,
      category: "explicit",
      reason: "Safety check failed. Please try submitting again.",
    };
  }
}
