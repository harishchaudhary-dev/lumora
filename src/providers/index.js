import { config } from "../config.js";
import * as gemini from "./gemini.js";
import * as claude from "./claude.js";

// Gemini when GEMINI_API_KEY is set, otherwise Claude.
export const provider = config.gemini.key ? gemini : claude;
export const providerName = config.gemini.key ? `Gemini (${config.gemini.models.join(" → ")})` : `Claude (${config.claudeModel})`;
