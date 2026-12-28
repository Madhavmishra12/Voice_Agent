type Identity = { displayName?: string | null; name?: string | null; email?: string | null } | null;

/** Name for the dashboard greeting: the account's full name, else a readable form of the email. */
export function greetingName(user: Identity): string | undefined {
    const email = user?.email ?? '';
    const name = [user?.displayName, user?.name]
        .map((v) => (v ?? '').trim().replace(/\s+/g, ' '))
        .find((v) => v && v !== email && v !== 'Local User' && !v.includes('@'));
    if (name) return name;
    // "madhav.kumar691996@…" → "Madhav Kumar": drop digits, split on separators.
    const words = (email.split('@')[0] ?? '')
        .replace(/\d+/g, ' ')
        .split(/[._+\-\s]+/)
        .filter(Boolean);
    if (!words.length) return undefined;
    return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}
