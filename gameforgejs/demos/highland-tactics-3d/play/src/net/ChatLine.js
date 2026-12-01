/**
 * How a server chat line or notice reads in the world log. No engine imports, so it is testable
 * in Node. Channels: zone (no tag), world, trade, party, guild, whisper (`[From X]` / `[To X]`)
 * and gm (staff only). Lines from game masters and admins carry a `[GM]` / `[Admin]` tag.
 */

const ChannelTags = Object.freeze({ world: 'World', trade: 'Trade', party: 'Party', guild: 'Guild', gm: 'Staff' });
const RoleTags = Object.freeze({ gm: 'GM', admin: 'Admin' });

/** `{ channel?, from, text, to?, outgoing?, role? }` -> one log line. */
export function ChatLine({ channel = 'zone', from = '?', text = '', to, outgoing = false, role } = {}) {
    const speaker = RoleTags[role] ? `[${RoleTags[role]}] ${from}` : from;
    if (channel === 'whisper') return outgoing ? `[To ${to ?? '?'}] ${text}` : `[From ${speaker}] ${text}`;
    const tag = ChannelTags[channel];
    return `${tag ? `[${tag}] ` : ''}${speaker}: ${text}`;
}

/** A server `notice`: an announcement, a staff action on you, or a command's reply. */
export function NoticeLine({ kind = 'command', from, text = '' } = {}) {
    return kind === 'announce' ? `[Announcement] ${from ? `${from}: ` : ''}${text}` : text;
}
