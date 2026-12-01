/**
 * Account and hero-name rules, checked on the title screen before anything reaches the server
 * (the server applies the same rules and has the last word).
 */

/** Usernames: 3-16 letters, digits or underscores (the server's rule). */
export const UsernamePattern = /^[A-Za-z0-9_]{3,16}$/;

/** Hero names: 2-20 letters, digits, spaces, apostrophes, underscores or dashes. */
export const HeroNamePattern = /^[\p{L}\p{N} '_-]{2,20}$/u;

export const PasswordLength = Object.freeze({ min: 8, max: 128 });

/** Placeholder words and staff titles nobody may register as (compared without case or spacing). */
export const ReservedUsernames = Object.freeze([
    'username', 'user', 'password', 'admin', 'administrator', 'root', 'system', 'server',
    'gm', 'gamemaster', 'moderator', 'mod', 'support', 'staff', 'highland', 'null', 'undefined',
]);

/** Field placeholders, the old default name and staff titles: never a hero's name. */
export const ReservedHeroNames = Object.freeze([
    'highland recruit', 'hero name', 'character name', 'your name', 'name', 'hero', 'username',
    'player', 'admin', 'administrator', 'gm', 'game master', 'moderator', 'system', 'server', 'staff',
]);

const Fold = text => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const ReservedUserSet = new Set(ReservedUsernames.map(Fold));
const ReservedHeroSet = new Set(ReservedHeroNames.map(Fold));

export function IsReservedUsername(username) {
    return ReservedUserSet.has(Fold(username));
}

export function IsReservedHeroName(name) {
    return ReservedHeroSet.has(Fold(name));
}

/**
 * Why a sign-in or registration cannot be sent as typed, or null when it can. Reserved names
 * only block registration, so an older account keeps signing in.
 */
export function CredentialsProblem({ username, password, register = false }) {
    const name = String(username ?? '').trim();
    if (!name) return 'Enter a username.';
    if (!UsernamePattern.test(name)) return 'Usernames are 3-16 letters, digits or underscores.';
    if (register && IsReservedUsername(name)) return `"${name}" is reserved. Choose another username.`;
    const secret = String(password ?? '');
    if (!secret) return 'Enter a password.';
    if (register && (secret.length < PasswordLength.min || secret.length > PasswordLength.max))
        return `Passwords are ${PasswordLength.min}-${PasswordLength.max} characters.`;
    return null;
}

/** Why `name` cannot be a hero's name, or null when it can. */
export function HeroNameProblem(name) {
    const trimmed = String(name ?? '').trim();
    if (!trimmed) return 'Name your hero first.';
    if (!HeroNamePattern.test(trimmed)) return 'Hero names are 2-20 letters, digits, spaces, apostrophes or dashes.';
    if (IsReservedHeroName(trimmed)) return `"${trimmed}" is reserved. Choose another name.`;
    return null;
}
