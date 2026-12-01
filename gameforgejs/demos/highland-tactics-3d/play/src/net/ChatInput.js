/**
 * The chat bar's channel and what a typed line does, in the style of a tactics MMO chat: a
 * channel pill (Zone, World, Trade, Party, Guild, GM for staff), slash commands that switch it,
 * and whispers that stick to their target. No engine imports, so it is testable in Node.
 */

/** Channels the pill cycles through, in order. `gm` only for game masters and admins. */
export const ChatChannels = Object.freeze(['zone', 'world', 'trade', 'party', 'guild', 'gm']);

export const ChannelLabels = Object.freeze({ zone: 'Zone', world: 'World', trade: 'Trade', party: 'Party', guild: 'Guild', gm: 'GM', whisper: 'Whisper' });

/** Pill and caret colours per channel. */
export const ChannelColors = Object.freeze({
    zone: '#dce8ff', world: '#f4d26a', trade: '#e7a35b', party: '#7cc4ff', guild: '#8fe3a1', gm: '#ff8f8f', whisper: '#e59cff',
});

/** Slash commands that pick a channel (alone they switch the pill; with text they also send it). */
export const ChannelCommands = Object.freeze({
    s: 'zone', say: 'zone', z: 'zone',
    world: 'world', 1: 'world',
    trade: 'trade', 2: 'trade',
    party: 'party', p: 'party',
    guild: 'guild', g: 'guild',
    gm: 'gm',
});

const WhisperCommands = new Set(['w', 'whisper', 'tell', 'msg']);

/** Staff roles that may use the GM channel. */
export const StaffRoles = Object.freeze(['gm', 'admin']);

export const IsStaff = role => StaffRoles.includes(role);

/** The channels `role` may pick. */
export function ChannelsFor(role) {
    return IsStaff(role) ? ChatChannels : ChatChannels.filter(channel => channel !== 'gm');
}

/** The next channel `step` places away from `current` (a whisper steps from Zone). */
export function CycleChannel(current, step = 1, role = 'player') {
    const channels = ChannelsFor(role);
    const index = Math.max(0, channels.indexOf(current));
    return channels[(index + step + channels.length) % channels.length];
}

/** Splits `/w "Two Words" rest` or `/w name rest` into the target and the message. */
function WhisperTarget(rest) {
    const quoted = /^"([^"]+)"\s*(.*)$/s.exec(rest);
    if (quoted) return { to: quoted[1].trim(), text: quoted[2].trim() };
    const [to = '', ...words] = rest.split(/\s+/);
    return { to, text: words.join(' ').trim() };
}

const Quote = name => /\s/.test(name) ? `"${name}"` : name;

/**
 * What submitting `typed` does, given the pill's state `{ channel, whisperTo }` and the player's
 * `role`. Returns `{ send?: { text, channel? }, channel?, whisperTo?, error? }`:
 *
 * - plain text goes to the pill's channel (a whisper pill sends `/w target text`);
 * - `/world`, `/trade`, `/p`, `/g`, `/s`, `/gm` alone switch the pill; with text they also send;
 * - `/w name` alone points the pill at that hero; `/w name text` sends and points it there;
 * - any other `/command` goes to the server as typed (`/invite Oak`, `/help`, `/kick`, ...).
 */
export function ParseChatInput(typed, { channel = 'zone', whisperTo = null } = {}, role = 'player') {
    const clean = String(typed ?? '').trim();
    if (!clean) return {};
    if (!clean.startsWith('/')) {
        if (channel === 'whisper') {
            if (!whisperTo) return { error: 'Nobody to whisper to yet · type /w <name> <message>.' };
            return { send: { text: `/w ${Quote(whisperTo)} ${clean}` } };
        }
        if (channel === 'gm' && !IsStaff(role)) return { error: 'The GM channel is for game masters.', channel: 'zone' };
        return { send: channel === 'zone' ? { text: clean } : { text: clean, channel } };
    }
    const [, command = '', rest = ''] = /^\/(\S*)\s*(.*)$/s.exec(clean) ?? [];
    const name = command.toLowerCase();
    if (WhisperCommands.has(name)) {
        const { to, text } = WhisperTarget(rest.trim());
        if (!to) return { error: 'Usage: /w <name> <message>' };
        return text ? { send: { text: `/w ${Quote(to)} ${text}` }, channel: 'whisper', whisperTo: to } : { channel: 'whisper', whisperTo: to };
    }
    const target = ChannelCommands[name];
    if (target) {
        if (target === 'gm' && !IsStaff(role)) return { error: 'The GM channel is for game masters.' };
        const text = rest.trim();
        if (!text) return { channel: target };
        return { send: target === 'zone' ? { text } : { text, channel: target }, channel: target };
    }
    return { send: { text: clean } };
}

/** The pill's text: `Zone`, `World`, ..., or `To Name` for a whisper. */
export function ChannelLabel({ channel = 'zone', whisperTo = null } = {}) {
    return channel === 'whisper' ? `To ${whisperTo ?? '?'}` : ChannelLabels[channel] ?? 'Zone';
}
