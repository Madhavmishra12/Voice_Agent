"""Turn what a person typed into a dialable E.164 number.

People type local numbers ("97185 43210", "098765 43210"). Sent as-is, a
provider reads the leading digits as a country code: an Indian mobile starting
971 dials the UAE. A number without "+" or "00" is therefore treated as
national and given the caller-ID number's country code.
"""

import re

from api.utils.telephony_helper import get_country_code

_SEPARATORS = re.compile(r"[\s\-\(\)\.]")


class DialNumberError(ValueError):
    pass


def to_international(raw: str, country_iso: str | None) -> str:
    """Return ``+<digits>`` for ``raw``, using ``country_iso`` for local numbers."""
    text = _SEPARATORS.sub("", (raw or "").strip())
    if text.startswith("+"):
        digits, international = text[1:], True
    elif text.startswith("00"):
        digits, international = text[2:], True
    else:
        digits, international = text, False
    if not digits.isdigit():
        raise DialNumberError("Enter a phone number using digits only.")

    if not international:
        dial = get_country_code(country_iso) if country_iso else ""
        if not dial:
            raise DialNumberError(
                "Include the country code, for example +91 98765 43210."
            )
        # 11+ digits already starting with the country code were typed with
        # it but without "+"; national numbers are shorter than that.
        if not (len(digits) >= 11 and digits.startswith(dial)):
            digits = dial + digits.lstrip("0")

    if not 8 <= len(digits) <= 15:
        raise DialNumberError("That phone number has the wrong number of digits.")
    return f"+{digits}"
