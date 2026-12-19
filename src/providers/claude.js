import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";

let client; // created lazily so the app starts without Anthropic credentials

const toBlocks = m => !m.files?.length ? m.content : [
  ...m.files.map(f => f.mime === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: f.mime, data: f.data } }
    : { type: "image", source: { type: "base64", media_type: f.mime, data: f.data } }),
  { type: "text", text: m.content }
];

export async function stream({ system, messages, onText }) {
  client ??= new Anthropic(); // reads ANTHROPIC_API_KEY or an `ant auth login` profile
  const s = client.beta.messages.stream({
    model: config.claudeModel,
    max_tokens: 4096,
    thinking: { type: "adaptive" },
    output_config: { effort: "low" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system,
    messages: messages.map(m => ({ role: m.role, content: toBlocks(m) }))
  });
  s.on("text", onText);
  const final = await s.finalMessage();
  return { refused: final.stop_reason === "refusal" };
}
