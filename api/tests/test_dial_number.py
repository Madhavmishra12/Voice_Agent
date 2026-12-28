import pytest

from api.services.telephony.dial_number import DialNumberError, to_international


@pytest.mark.parametrize(
    "raw, country, expected",
    [
        ("9718543210", "IN", "+919718543210"),  # Indian mobile starting 971
        ("97185 43210", "IN", "+919718543210"),
        ("09718543210", "IN", "+919718543210"),  # trunk zero
        ("9198765432", "IN", "+919198765432"),  # 10 digits starting 91
        ("919718543210", "IN", "+919718543210"),  # country code without +
        ("+971501234567", "IN", "+971501234567"),  # explicit UAE stays UAE
        ("00971501234567", "IN", "+971501234567"),
        ("(415) 555-0100", "US", "+14155550100"),
    ],
)
def test_to_international(raw, country, expected):
    assert to_international(raw, country) == expected


def test_local_number_without_caller_country_is_rejected():
    with pytest.raises(DialNumberError):
        to_international("9718543210", None)


def test_rejects_letters_and_bad_lengths():
    with pytest.raises(DialNumberError):
        to_international("98abc", "IN")
    with pytest.raises(DialNumberError):
        to_international("+1234", "IN")
