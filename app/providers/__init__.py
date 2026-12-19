from ..config import config
from . import claude, gemini

# Gemini when GEMINI_API_KEY is set, otherwise Claude.
provider = gemini if config.gemini_key else claude
provider_name = f"Gemini ({' → '.join(config.gemini_models)})" if config.gemini_key else f"Claude ({config.claude_model})"
