import { ChatLine } from './ChatLine.js';
import { CycleChannel, ParseChatInput } from './ChatInput.js';

/**
 * What the online panels show: chat tabs, the party, the guild, an open trade, the vault and
 * invitations waiting for an answer. Server pushes and replies fill it (see RemoteLink); the HUD
 * only reads it. No engine imports, so it is testable in Node.
 */

/** Chat tabs over the world log: what the log shows. The chat bar's pill picks where a line goes. */
export const ChatTabs = Object.freeze(['all', 'party', 'guild', 'whisper']);
/** Chat lines kept per session. */
export const ChatKeep = 80;
/** How long an invitation stays on screen (the server's 60 s party/guild window; trades last 30 s). */
export const InviteSeconds = Object.freeze({ party: 60, guild: 60, trade: 30 });
/** Gold steps of the trade and bank buttons. */
export const GoldSteps = Object.freeze([10, 100, 1000]);

export class SocialState {
    constructor() {
        this.party = null;
        this.guild = null;
        this.trade = null;
        this.bank = null;
        /** `{ kind, from, guild?, player?, left }`, oldest first */
        this.invites = [];
        /** `{ channel, text }`, newest last */
        this.lines = [];
        this.tab = 'all';
        /** The chat bar's channel (zone, world, trade, party, guild, gm or whisper). */
        this.channel = 'zone';
        /** Who a whisper goes to: the hero who whispered last, or the last /w target. */
        this.whisperTo = null;
        /** What this side is putting into the open trade: `{ items: { name: count }, gold }`. */
        this.offer = { items: {}, gold: 0 };
    }

    // ---------- chat ----------

    /** A `chat` push (any channel). */
    Chat(message) {
        const channel = message.channel ?? 'zone';
        if (channel === 'whisper') this.whisperTo = message.outgoing ? message.to ?? this.whisperTo : message.from ?? this.whisperTo;
        this.lines = [...this.lines, { channel, text: ChatLine(message) }].slice(-ChatKeep);
    }

    /** The last `count` chat lines of a tab (`all` is the HUD's own log and is not kept here). */
    Lines(tab, count) {
        const channel = tab === 'all' ? null : tab;
        return this.lines.filter(line => !channel || line.channel === channel).slice(-count);
    }

    /**
     * What submitting `typed` in the chat bar does (see `ParseChatInput`); the pill follows
     * channel switches and whisper targets. Returns `{ send?, error? }`.
     */
    Submit(typed, role = 'player') {
        const result = ParseChatInput(typed, { channel: this.channel, whisperTo: this.whisperTo }, role);
        if (result.channel) this.channel = result.channel;
        if (result.whisperTo) this.whisperTo = result.whisperTo;
        return result;
    }

    /** Steps the chat bar's channel (Tab in the bar, or a tap on the pill). */
    CycleChannel(step = 1, role = 'player') {
        this.channel = CycleChannel(this.channel, step, role);
    }

    CycleTab(step = 1) {
        const index = ChatTabs.indexOf(this.tab);
        this.tab = ChatTabs[(index + step + ChatTabs.length) % ChatTabs.length];
    }

    // ---------- invitations ----------

    /** A `party.invite`, `guild.invite` or `trade.invite` push. Replaces an older one of the same kind and sender. */
    Invite(kind, message) {
        const from = kind === 'trade' ? message.from?.name : message.from;
        const invite = { kind, from: from ?? '?', guild: message.guild ?? null, player: kind === 'trade' ? message.from?.id : from, left: InviteSeconds[kind] };
        this.invites = [...this.invites.filter(other => !(other.kind === kind && other.from === invite.from)), invite];
        return invite;
    }

    /** Counts invitations down; expired ones go. */
    Update(dt) {
        if (!this.invites.length) return;
        for (const invite of this.invites) invite.left -= dt;
        this.invites = this.invites.filter(invite => invite.left > 0);
    }

    Dismiss(invite) {
        this.invites = this.invites.filter(other => other !== invite);
    }

    // ---------- party and guild ----------

    /** A `party` reply or push. */
    SetParty(party) {
        this.party = party ?? null;
    }

    SetGuild(guild) {
        this.guild = guild ?? null;
    }

    /** The account's own row in the guild (its rank decides what the panel offers). */
    GuildRank(accountId) {
        return this.guild?.members?.find(member => member.id === accountId)?.rank ?? null;
    }

    PartyLeader(accountId) {
        return Boolean(this.party?.members?.some(member => member.id === accountId && member.leader));
    }

    // ---------- trade ----------

    /** A `trade` push or reply (null once it ends); the offer follows what the server holds for this side. */
    SetTrade(trade) {
        if (!trade) {
            this.trade = null;
            this.offer = { items: {}, gold: 0 };
            return;
        }
        this.trade = trade;
        this.offer = { items: Object.fromEntries(trade.mine?.items ?? []), gold: trade.mine?.gold ?? 0 };
    }

    /**
     * The offer after adding `count` of `item` (negative removes), kept within what the hero
     * carries (`carried`) and at least zero.
     */
    OfferWith(item, count, carried) {
        const items = { ...this.offer.items };
        const next = Math.max(0, Math.min(carried, (items[item] ?? 0) + count));
        if (next) items[item] = next;
        else delete items[item];
        return { items, gold: this.offer.gold };
    }

    OfferGold(amount, carried) {
        return { items: { ...this.offer.items }, gold: Math.max(0, Math.min(carried, this.offer.gold + amount)) };
    }

    // ---------- bank ----------

    SetBank(bank) {
        this.bank = bank ?? null;
    }

    /** One vault tab as `slotsPerTab` entries: `{ item, count }` or null. */
    BankTab(tab) {
        const bank = this.bank;
        if (!bank) return [];
        const slots = Array.from({ length: bank.slotsPerTab ?? 0 }, () => null);
        for (const slot of bank.slots ?? []) if (slot.tab === tab && slots[slot.slot] !== undefined) slots[slot.slot] = { item: slot.item, count: slot.count };
        return slots;
    }
}
