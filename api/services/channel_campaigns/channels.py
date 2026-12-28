"""Channel catalogue: what each outreach channel needs to connect and how it sends.

Voice is listed so campaigns can include it, but it has no connection here: it
runs through the existing telephony-backed voice campaigns.
"""

from dataclasses import dataclass, field

DIRECT_CHANNELS = ("bulk_email", "bulk_sms", "whatsapp")
SOCIAL_CHANNELS = ("facebook", "instagram", "linkedin")
VOICE_CHANNEL = "voice_call"
ALL_CHANNELS = (VOICE_CHANNEL, *DIRECT_CHANNELS, *SOCIAL_CHANNELS)
CONNECTABLE_CHANNELS = (*DIRECT_CHANNELS, *SOCIAL_CHANNELS)

LINKEDIN_POST_LIMIT = 3000
SMS_LIMIT = 1600


@dataclass(frozen=True)
class ConfigField:
    key: str
    label: str
    secret: bool = False
    required: bool = True
    placeholder: str = ""
    help: str = ""


@dataclass(frozen=True)
class ChannelSpec:
    id: str
    title: str
    provider: str
    fields: tuple[ConfigField, ...] = field(default_factory=tuple)


CHANNEL_SPECS: dict[str, ChannelSpec] = {
    "bulk_email": ChannelSpec(
        "bulk_email",
        "Email",
        "SMTP (Gmail, Outlook, SES, Brevo…)",
        (
            ConfigField("host", "SMTP host", placeholder="smtp.gmail.com"),
            ConfigField("port", "Port", placeholder="587"),
            ConfigField("username", "Username", placeholder="you@yourbusiness.com"),
            ConfigField(
                "password",
                "Password or app password",
                secret=True,
                help="For Gmail, create an app password in your Google account.",
            ),
            ConfigField("from_email", "From email", placeholder="you@yourbusiness.com"),
            ConfigField(
                "from_name", "From name", required=False, placeholder="Your Business"
            ),
        ),
    ),
    "bulk_sms": ChannelSpec(
        "bulk_sms",
        "SMS",
        "Fast2SMS (India)",
        (
            ConfigField(
                "api_key",
                "Fast2SMS API key",
                secret=True,
                help="Fast2SMS dashboard → Dev API → copy the API key.",
            ),
            ConfigField(
                "sender_id",
                "DLT sender ID",
                required=False,
                placeholder="GROWQR",
                help="Leave sender ID and template ID blank to send Quick SMS (no DLT needed, numeric sender). Fill both once your DLT registration is approved.",
            ),
            ConfigField(
                "dlt_message_id",
                "DLT message (template) ID",
                required=False,
                placeholder="171234",
                help="From Fast2SMS → DLT Manager. In DLT mode the campaign message is the template's variable values separated by |, e.g. {first_name}|GrowQR.",
            ),
        ),
    ),
    "whatsapp": ChannelSpec(
        "whatsapp",
        "WhatsApp",
        "WhatsApp Cloud API (Meta)",
        (
            ConfigField(
                "phone_number_id",
                "Phone number ID",
                help="developers.facebook.com → your app → WhatsApp → API Setup. It is the long number under the sender phone, not the phone number itself.",
            ),
            ConfigField(
                "access_token",
                "Access token",
                secret=True,
                help="For a token that does not expire: business.facebook.com → Settings → System users → Generate token with whatsapp_business_messaging.",
            ),
            ConfigField(
                "template_name",
                "Approved template name",
                required=False,
                help="WhatsApp only allows free text within 24 hours of the lead's last message. Set an approved template to message anyone; its first body variable is filled with the lead's name.",
            ),
            ConfigField(
                "template_language",
                "Template language",
                required=False,
                placeholder="en",
            ),
        ),
    ),
    "facebook": ChannelSpec(
        "facebook",
        "Facebook",
        "Facebook Page (Graph API)",
        (
            ConfigField("page_id", "Page ID"),
            ConfigField(
                "page_access_token",
                "Page access token",
                secret=True,
                help="A Page token with pages_manage_posts permission.",
            ),
        ),
    ),
    "instagram": ChannelSpec(
        "instagram",
        "Instagram",
        "Instagram Graph API (business account)",
        (
            ConfigField("ig_user_id", "Instagram business account ID"),
            ConfigField(
                "access_token",
                "Access token",
                secret=True,
                help="Needs instagram_content_publish permission. Instagram posts require an image URL on the campaign.",
            ),
        ),
    ),
    "linkedin": ChannelSpec(
        "linkedin",
        "LinkedIn",
        "LinkedIn Posts API",
        (
            ConfigField(
                "author_urn",
                "Author URN",
                placeholder="urn:li:organization:12345678",
                help="Your Company Page (urn:li:organization:…) or your own profile (urn:li:person:…).",
            ),
            ConfigField(
                "access_token",
                "Access token",
                secret=True,
                help="An OAuth token with w_organization_social (Company Page) or w_member_social (profile) permission.",
            ),
        ),
    ),
}


def mask_secret(value: str) -> str:
    value = str(value or "")
    if not value:
        return ""
    return f"••••{value[-4:]}" if len(value) > 8 else "••••"


def masked_config(channel: str, config: dict) -> dict:
    """Connection config safe to return to the browser."""
    spec = CHANNEL_SPECS[channel]
    return {
        item.key: (
            mask_secret(config.get(item.key, ""))
            if item.secret
            else config.get(item.key, "")
        )
        for item in spec.fields
    }


def merge_config(channel: str, existing: dict, incoming: dict) -> dict:
    """Apply an update; a blank or still-masked secret keeps the stored value."""
    spec = CHANNEL_SPECS[channel]
    merged: dict = {}
    for item in spec.fields:
        value = str(incoming.get(item.key, "") or "").strip()
        if item.secret and (not value or value.startswith("••••")):
            value = str(existing.get(item.key, "") or "")
        merged[item.key] = value
    return merged


def missing_fields(channel: str, config: dict) -> list[str]:
    # A WhatsApp linked by QR code needs none of the Cloud API fields.
    if channel == "whatsapp" and (config or {}).get("mode") == "qr":
        return []
    return [
        item.label
        for item in CHANNEL_SPECS[channel].fields
        if item.required and not str(config.get(item.key, "") or "").strip()
    ]


def render_message(template: str, contact=None) -> str:
    """Fill {name}, {first_name} and {company}; social posts get them blanked."""
    name = (getattr(contact, "name", "") or "").strip()
    values = {
        "{name}": name,
        "{first_name}": name.split(" ")[0] if name else "",
        "{company}": (getattr(contact, "company", "") or "").strip(),
    }
    text = template
    for placeholder, value in values.items():
        text = text.replace(placeholder, value)
    return text.strip()
