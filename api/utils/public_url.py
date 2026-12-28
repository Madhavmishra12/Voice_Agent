"""Check that a URL points at the public internet before the server fetches it."""

import ipaddress
import socket
from urllib.parse import urlparse


def is_public_http_url(url: str) -> bool:
    """True for http(s) URLs whose host resolves only to public addresses.

    Blocks private, loopback, link-local, reserved and multicast targets so a
    user-supplied URL cannot reach internal services. Resolves DNS: call it
    from a worker thread in async code.
    """
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    try:
        for info in socket.getaddrinfo(parsed.hostname, None):
            address = ipaddress.ip_address(info[4][0])
            if (
                address.is_private
                or address.is_loopback
                or address.is_link_local
                or address.is_reserved
                or address.is_multicast
            ):
                return False
    except (socket.gaierror, ValueError):
        return False
    return True
