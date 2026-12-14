"""Per-session language selection for the fixed public Fcoused demo."""

from api.services.configuration.registry import ServiceProviders

PUBLIC_DEMO_LANGUAGE_OPTIONS = (
    {"code": "bn-IN", "name": "Bengali", "native_name": "বাংলা"},
    {"code": "en-IN", "name": "English", "native_name": "English"},
    {"code": "gu-IN", "name": "Gujarati", "native_name": "ગુજરાતી"},
    {"code": "hi-IN", "name": "Hindi", "native_name": "हिन्दी"},
    {"code": "kn-IN", "name": "Kannada", "native_name": "ಕನ್ನಡ"},
    {"code": "ml-IN", "name": "Malayalam", "native_name": "മലയാളം"},
    {"code": "mr-IN", "name": "Marathi", "native_name": "मराठी"},
    {"code": "od-IN", "name": "Odia", "native_name": "ଓଡ଼ିଆ"},
    {"code": "pa-IN", "name": "Punjabi", "native_name": "ਪੰਜਾਬੀ"},
    {"code": "ta-IN", "name": "Tamil", "native_name": "தமிழ்"},
    {"code": "te-IN", "name": "Telugu", "native_name": "తెలుగు"},
)
PUBLIC_DEMO_LANGUAGE_BY_CODE = {
    option["code"]: option for option in PUBLIC_DEMO_LANGUAGE_OPTIONS
}
DEFAULT_PUBLIC_DEMO_LANGUAGE = "hi-IN"
PUBLIC_DEMO_CONTEXT_KEY = "fcoused_public_demo"
PUBLIC_DEMO_LANGUAGE_CONTEXT_KEY = "fcoused_demo_language"

# The brand is written as "Fcoused" in the product, but its spoken name is
# "Focused" (फोकस्ड). Keep a phonetic spelling for each supported TTS language
# so Sarvam does not try to sound out the unusual Latin spelling.
PUBLIC_DEMO_BRAND_SPOKEN_BY_LANGUAGE = {
    "bn-IN": "ফোকাসড",
    "en-IN": "Focused",
    "gu-IN": "ફોકસ્ડ",
    "hi-IN": "फोकस्ड",
    "kn-IN": "ಫೋಕಸ್ಡ್",
    "ml-IN": "ഫോക്കസ്ഡ്",
    "mr-IN": "फोकस्ड",
    "od-IN": "ଫୋକସ୍ଡ",
    "pa-IN": "ਫੋਕਸਡ",
    "ta-IN": "ஃபோகஸ்ட்",
    "te-IN": "ఫోకస్డ్",
}

# These brief, fixed openings are spoken as soon as the call pipeline is ready,
# without waiting for an LLM to compose the first turn. Keep the Hindi wording
# explicitly feminine so the voice and its self-reference agree.
PUBLIC_DEMO_GREETING_BY_LANGUAGE = {
    "bn-IN": "নমস্কার, আমি ফোকাসড-এর AI ভয়েস এজেন্ট। কীভাবে সাহায্য করতে পারি?",
    "en-IN": "Hello, I’m Focused’s AI voice agent. How can I help?",
    "gu-IN": "નમસ્તે, હું ફોકસ્ડની AI વૉઇસ એજન્ટ છું. હું કેવી રીતે મદદ કરી શકું?",
    "hi-IN": "नमस्ते, मैं फोकस्ड की AI वॉइस एजेंट हूँ। मैं आपकी कैसे मदद कर सकती हूँ?",
    "kn-IN": "ನಮಸ್ಕಾರ, ನಾನು ಫೋಕಸ್ಡ್‌ನ AI ಧ್ವನಿ ಏಜೆಂಟ್. ನಾನು ಹೇಗೆ ಸಹಾಯ ಮಾಡಬಹುದು?",
    "ml-IN": "നമസ്കാരം, ഞാൻ ഫോക്കസ്ഡ്-ന്റെ AI വോയ്സ് ഏജന്റാണ്. എങ്ങനെ സഹായിക്കാം?",
    "mr-IN": "नमस्कार, मी फोकस्डची AI व्हॉइस एजंट आहे. मी कशी मदत करू?",
    "od-IN": "ନମସ୍କାର, ମୁଁ ଫୋକସ୍ଡର AI ଭଏସ୍ ଏଜେଣ୍ଟ। କିପରି ସାହାଯ୍ୟ କରିପାରିବି?",
    "pa-IN": "ਸਤ ਸ੍ਰੀ ਅਕਾਲ, ਮੈਂ ਫੋਕਸਡ ਦੀ AI ਵੌਇਸ ਏਜੰਟ ਹਾਂ। ਮੈਂ ਕਿਵੇਂ ਮਦਦ ਕਰ ਸਕਦੀ ਹਾਂ?",
    "ta-IN": "வணக்கம், நான் ஃபோகஸ்ட்-ன் AI குரல் முகவர். நான் எப்படி உதவலாம்?",
    "te-IN": "నమస్కారం, నేను ఫోకస్డ్ యొక్క AI వాయిస్ ఏజెంట్‌ను. నేను ఎలా సహాయపడగలను?",
}


def selected_public_demo_language(context: dict) -> str | None:
    """Return a language only for a marked public demo run."""
    if context.get(PUBLIC_DEMO_CONTEXT_KEY) is not True:
        return None
    language_code = context.get(PUBLIC_DEMO_LANGUAGE_CONTEXT_KEY)
    if language_code not in PUBLIC_DEMO_LANGUAGE_BY_CODE:
        raise ValueError("Unsupported public demo language")
    return language_code


def apply_public_demo_language(user_config, language_code: str):
    """Copy Sarvam STT/TTS language settings without mutating saved config."""
    stt = user_config.stt
    tts = user_config.tts
    if (
        stt is None
        or tts is None
        or str(getattr(stt.provider, "value", stt.provider))
        != ServiceProviders.SARVAM.value
        or str(getattr(tts.provider, "value", tts.provider))
        != ServiceProviders.SARVAM.value
    ):
        raise ValueError(
            "The public demo requires Sarvam speech recognition and speech output"
        )

    return user_config.model_copy(
        update={
            "stt": stt.model_copy(update={"language": language_code}),
            "tts": tts.model_copy(update={"language": language_code}),
        }
    )


def public_demo_prompt_instruction(prompt: str, context: dict) -> str:
    """Append a language instruction to this demo call's node prompt only."""
    language_code = selected_public_demo_language(context)
    if language_code is None:
        return prompt
    language = PUBLIC_DEMO_LANGUAGE_BY_CODE[language_code]
    spoken_brand = PUBLIC_DEMO_BRAND_SPOKEN_BY_LANGUAGE[language_code]
    return (
        f"{prompt}\n\n"
        "PUBLIC DEMO LANGUAGE REQUIREMENT: The visitor selected "
        f"{language['name']} ({language['native_name']}, {language_code}) "
        "before the call. Speak and reply in that language throughout this demo. "
        "Do not ask the visitor to choose a language again. Keep the fixed "
        "Fcoused Demo Assistant identity and this workflow's product-demo task. "
        "Your persona and speaking voice are feminine. In languages with "
        "grammatical gender, consistently use feminine forms when referring "
        "to yourself; never use masculine self-reference. In Hindi, say "
        "'मैं कर सकती हूँ', never 'मैं कर सकता हूँ'. Identify yourself as "
        "the AI voice agent for Fcoused. The company name is pronounced like "
        "the English word 'focused' (फोकस्ड), not by spelling its letters. "
        f"When speaking, use this pronunciation spelling for the company name: "
        f"'{spoken_brand}'. Do not say the Latin spelling 'Fcoused' aloud. "
        "The opening greeting has "
        "already been spoken, so do not greet or introduce yourself again."
    )


def public_demo_greeting_override(context: dict) -> dict | None:
    """Return the immediate, localized opening for a marked demo call."""
    language_code = selected_public_demo_language(context)
    if language_code is None:
        return None
    return {
        "type": "text",
        "text": PUBLIC_DEMO_GREETING_BY_LANGUAGE[language_code],
    }
