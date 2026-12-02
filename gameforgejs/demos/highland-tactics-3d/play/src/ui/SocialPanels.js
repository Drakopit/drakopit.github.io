import { ChatTabs, GoldSteps } from '../net/SocialState.js';
import { MerchantWindow } from './MerchantPanel.js';
import { DrawItemIcon, RarityColor } from './ItemIcons.js';

/**
 * The online panels: Social [G] (party, guild and the heroes nearby), the trade window, the
 * Banker's vault, the party frame, invitation prompts and the chat tabs over the world log.
 * They read the RemoteLink's SocialState and send requests through the link; the server's
 * answer is what they show next. Every control is an engine Button placed by the HUD.
 */

export const SocialTabs = Object.freeze(['party', 'guild', 'nearby']);
/** List rows shown at once in the social, trade and bank lists. */
export const SocialRows = 7, TradeRows = 6, BankBagRows = 8;
export const BankColumns = 6;
const RowHeight = 28;

/** Social panel rectangles: tabs, list rows, the action buttons and the hint line. */
export function SocialLayout(x, y, width) {
    const tabWidth = (width - 24 - 8) / 3;
    const tabs = SocialTabs.map((tab, index) => ({ tab, x: x + 12 + index * (tabWidth + 4), y: y + 40, width: tabWidth, height: 24 }));
    const top = y + 92;
    const rows = Array.from({ length: SocialRows }, (_, index) => ({ x: x + 12, y: top + index * (RowHeight + 3), width: width - 24, height: RowHeight }));
    const actionsY = top + SocialRows * (RowHeight + 3) + 6, actionWidth = (width - 24 - 12) / 4;
    const actions = Array.from({ length: 4 }, (_, index) => ({ x: x + 12 + index * (actionWidth + 4), y: actionsY, width: actionWidth, height: 28 }));
    return { tabs, rows, actions, info: { x: x + 14, y: y + 82 }, hint: { x: x + 14, y: actionsY + 46 }, height: actionsY + 58 - y };
}

/** Trade window rectangles: both offers, the bag list, gold steps and Lock / Confirm / Cancel. */
export function TradeLayout(x, y, width) {
    const half = (width - 24 - 10) / 2;
    const mine = { x: x + 12, y: y + 56, width: half, height: 150 };
    const theirs = { x: mine.x + half + 10, y: mine.y, width: half, height: 150 };
    const bagTop = mine.y + mine.height + 30;
    const bag = Array.from({ length: TradeRows }, (_, index) => ({ x: x + 12, y: bagTop + index * (RowHeight + 3), width: half, height: RowHeight }));
    const offerRows = Array.from({ length: 5 }, (_, index) => ({ x: mine.x + 4, y: mine.y + 22 + index * 24, width: half - 8, height: 22 }));
    const stepWidth = (half - 8) / 2;
    // Adding gold on the left column, taking it back on the right, smallest step first.
    const gold = [...GoldSteps.map(step => step), ...GoldSteps.map(step => -step)].map((step, index) => ({
        step, x: theirs.x + (step < 0 ? stepWidth + 8 : 0), y: bagTop + (index % GoldSteps.length) * 30, width: stepWidth, height: 26,
    }));
    const buttonsY = bagTop + TradeRows * (RowHeight + 3) + 8, buttonWidth = (width - 24 - 8) / 3;
    const buttons = ['lock', 'confirm', 'cancel'].map((name, index) => ({ name, x: x + 12 + index * (buttonWidth + 4), y: buttonsY, width: buttonWidth, height: 30 }));
    return { mine, theirs, offerRows, bag, bagTitle: { x: x + 14, y: bagTop - 8 }, gold, buttons, message: { x: x + 14, y: buttonsY + 48 }, height: buttonsY + 60 - y };
}

/**
 * Vault rectangles: the three tab buttons, a 6×4 slot grid, the bag list (under a short title),
 * the gold buttons, then a full-width how-to line and the message line.
 */
export function BankLayout(x, y, width, tabs = 3, slotsPerTab = 24) {
    const gridWidth = Math.min(300, width * 0.55), cell = (gridWidth - (BankColumns - 1) * 4) / BankColumns;
    const tabWidth = (gridWidth - 4 * (tabs - 1)) / tabs;
    const tabRects = Array.from({ length: tabs }, (_, index) => ({ tab: index, x: x + 12 + index * (tabWidth + 4), y: y + 56, width: tabWidth, height: 24 }));
    const gridTop = y + 88;
    const slots = Array.from({ length: slotsPerTab }, (_, index) => ({
        slot: index, x: x + 12 + (index % BankColumns) * (cell + 4), y: gridTop + Math.floor(index / BankColumns) * (cell + 4), width: cell, height: cell,
    }));
    const gridBottom = gridTop + Math.ceil(slotsPerTab / BankColumns) * (cell + 4);
    const bagX = x + 12 + gridWidth + 14, bagWidth = x + width - 12 - bagX;
    const bag = Array.from({ length: BankBagRows }, (_, index) => ({ x: bagX, y: y + 88 + index * (RowHeight + 3), width: bagWidth, height: RowHeight }));
    const goldTop = Math.max(gridBottom, y + 88 + BankBagRows * (RowHeight + 3)) + 10, goldWidth = (width - 24 - 20) / 6;
    const gold = [...GoldSteps.map(step => step), ...GoldSteps.map(step => -step)].map((step, index) => ({
        step, x: x + 12 + index * (goldWidth + 4), y: goldTop, width: goldWidth, height: 26,
    }));
    return { tabs: tabRects, slots, bag, bagTitle: { x: bagX + 2, y: y + 76 }, gold, hint: { x: x + 14, y: goldTop + 44 }, message: { x: x + 14, y: goldTop + 60 }, height: goldTop + 72 - y };
}

/** The vault's how-to line, under the gold buttons (the bag column is too narrow for it on a phone). */
export const BankHint = 'Tap a bag item to deposit the stack · tap a vault slot to withdraw it.';

/** Party frame rectangle (top left, under the status header), one row per member. */
export function PartyFrameLayout(x, y, members) {
    return { x, y, width: 196, height: 24 + members * 22 };
}

const Zone = zone => String(zone ?? '').replace(/-/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
const GoldLabel = step => `${step > 0 ? '+' : '−'}${Math.abs(step)}G`;

/** Rows a social tab lists: `{ id, label, detail, muted, data }`. */
export function SocialRowsFor(tab, social, ghosts = []) {
    if (tab === 'party')
        return (social.party?.members ?? []).map(member => ({
            id: member.id, label: `${member.leader ? '★ ' : ''}${member.hero} · Lv ${member.level ?? '?'}`,
            detail: member.online ? Zone(member.zone) : 'offline', muted: !member.online, data: member,
        }));
    if (tab === 'guild')
        return (social.guild?.members ?? []).map(member => ({
            id: member.id, label: `${member.hero} · Lv ${member.level ?? '?'}`,
            detail: `${member.rank.toUpperCase()} · ${member.online ? Zone(member.zone) : 'offline'}`, muted: !member.online, data: member,
        }));
    return ghosts.map(ghost => ({
        id: ghost.stats.playerId, label: `${ghost.stats.name} · Lv ${ghost.stats.level}`,
        detail: ghost.stats.inBattle ? 'in battle' : 'here', muted: Boolean(ghost.stats.inBattle), data: ghost,
    }));
}

const RankOrder = { member: 0, officer: 1, leader: 2 };

/**
 * What the action buttons offer for the selected row: `[label, type, payload]` requests to send
 * through the link (or `[label, 'trade', ghost]` for a trade request).
 */
export function SocialActions(tab, social, accountId, row) {
    const actions = [];
    if (tab === 'party' && social.party) {
        const leader = social.PartyLeader(accountId), other = row && row.id !== accountId ? row.data : null;
        if (leader && other) {
            if (other.online) actions.push(['MAKE LEADER', 'party.lead', { player: other.hero }]);
            actions.push(['REMOVE', 'party.kick', { player: other.hero }]);
        }
        actions.push(['LEAVE PARTY', 'party.leave', {}]);
    }
    if (tab === 'guild' && social.guild) {
        const rank = social.GuildRank(accountId), other = row && row.id !== accountId ? row.data : null;
        if (other && rank === 'leader') {
            if (other.rank === 'member') actions.push(['PROMOTE', 'guild.rank', { player: other.hero, rank: 'officer' }]);
            if (other.rank === 'officer') actions.push(['DEMOTE', 'guild.rank', { player: other.hero, rank: 'member' }]);
            actions.push(['MAKE LEADER', 'guild.rank', { player: other.hero, rank: 'leader' }]);
        }
        if (other && RankOrder[rank] >= RankOrder.officer && RankOrder[other.rank] < RankOrder[rank]) actions.push(['REMOVE', 'guild.kick', { player: other.hero }]);
        const alone = social.guild.members.length === 1;
        actions.push(rank === 'leader' && !alone ? ['DISBAND', 'guild.disband', {}] : ['LEAVE GUILD', 'guild.leave', {}]);
    }
    if (tab === 'nearby' && row) {
        const name = row.data.stats.name;
        if (!social.party || social.PartyLeader(accountId)) actions.push(['INVITE', 'party.invite', { player: name }]);
        if (RankOrder[social.GuildRank(accountId)] >= RankOrder.officer) actions.push(['GUILD INVITE', 'guild.invite', { player: name }]);
        if (!row.data.stats.inBattle) actions.push(['TRADE', 'trade', row.data]);
    }
    return actions.slice(0, 4);
}

/** The Social panel [O]: party, guild and the heroes in this zone. */
export class SocialPanel {
    constructor(hud) {
        this.hud = hud;
        this.tab = 'party';
        this.selection = 0;
        this.tabs = SocialTabs.map(tab => ({ ...hud.Button(tab.toUpperCase(), () => { this.tab = tab; this.selection = 0; }), tab }));
        this.rows = Array.from({ length: SocialRows }, (_, index) => hud.Button('', () => { this.selection = this.start + index; }));
        this.actions = [];
        this.actionButtons = Array.from({ length: 4 }, (_, index) => hud.Button('', () => this.Run(this.actions[index])));
        this.start = 0;
    }

    get remote() { return this.hud.level.remote; }

    Run(action) {
        const remote = this.remote;
        if (!action || !remote) return;
        const [, type, payload] = action;
        if (type === 'trade') remote.RequestTrade(payload);
        else remote.Social(type, payload);
    }

    Height(width) {
        return SocialLayout(0, 0, width).height;
    }

    Draw(x, y, width) {
        const hud = this.hud, f = hud.frame, remote = this.remote, layout = SocialLayout(x, y, width);
        if (!remote) {
            f.Text('Parties, guilds and trades need the online world.', x + 14, y + 60, { size: 10, color: f.theme.muted, maxWidth: width - 28 });
            return;
        }
        const social = remote.social, accountId = remote.session.account?.id;
        this.tabs.forEach((item, index) => {
            const rect = layout.tabs[index];
            hud.Place(item, rect.x, rect.y, rect.width, rect.height, true, this.tab === item.tab);
        });
        const rows = SocialRowsFor(this.tab, social, remote.Ghosts());
        const info = this.tab === 'party' ? (social.party ? `Party · ${social.party.members.length}/${social.party.size}` : 'Not in a party.')
            : this.tab === 'guild' ? (social.guild ? `${social.guild.name} · ${social.guild.members.length} member${social.guild.members.length === 1 ? '' : 's'}${social.guild.motd ? ` · “${social.guild.motd}”` : ''}` : 'Not in a guild.')
                : `${rows.length} other hero${rows.length === 1 ? '' : 'es'} in this zone.`;
        f.Text(info, layout.info.x, layout.info.y, { size: 10, weight: 700, color: f.theme.gold, maxWidth: width - 28 });
        this.selection = Math.max(0, Math.min(this.selection, rows.length - 1));
        this.start = MerchantWindow(this.selection, rows.length, SocialRows);
        rows.slice(this.start, this.start + SocialRows).forEach((row, index) => {
            const rect = layout.rows[index], selected = this.start + index === this.selection;
            hud.Place(this.rows[index], rect.x, rect.y, rect.width, rect.height, true, selected);
            f.Text(row.label, rect.x + 10, rect.y + 18, { size: 10, weight: selected ? 700 : 400, color: row.muted ? f.theme.muted : f.theme.text, maxWidth: rect.width * 0.6 });
            f.Text(row.detail, rect.x + rect.width - 10, rect.y + 18, { size: 9, align: 'right', color: f.theme.muted, maxWidth: rect.width * 0.38 });
        });
        this.actions = SocialActions(this.tab, social, accountId, rows[this.selection]);
        this.actionButtons.forEach((item, index) => {
            const action = this.actions[index], rect = layout.actions[index];
            item.label = action?.[0] ?? '';
            hud.Place(item, rect.x, rect.y, rect.width, rect.height, Boolean(action));
        });
        const hint = this.tab === 'party' ? 'Invite from NEARBY, or type /invite <name> · /p talks to the party.'
            : this.tab === 'guild' ? (social.guild ? '/g talks to the guild · officers set the message with /gmotd <text>.' : 'Found a guild with /gcreate <name> in chat.')
                : 'Pick a hero to invite them or to trade (stand within 6 tiles).';
        f.Text(hint, layout.hint.x, layout.hint.y, { size: 9, color: f.theme.muted, maxWidth: width - 28 });
    }
}

/** Draws an item row: icon, name in its rarity colour and a count. */
function DrawItemRow(hud, rect, name, count, selected = false) {
    const f = hud.frame, c = hud.screen.Context;
    DrawItemIcon(c, name, { x: rect.x + 4, y: rect.y + 3, width: rect.height - 6, height: rect.height - 6 }, { frame: false });
    f.Text(name, rect.x + rect.height + 4, rect.y + rect.height * 0.64, { size: 10, weight: selected ? 700 : 400, color: RarityColor(name), maxWidth: rect.width - rect.height - 50 });
    f.Text(`×${count}`, rect.x + rect.width - 8, rect.y + rect.height * 0.64, { size: 10, align: 'right', color: f.theme.text });
}

/** The trade window: both offers, the bag to offer from, gold steps, Lock, Confirm and Cancel. */
export class TradePanel {
    constructor(hud) {
        this.hud = hud;
        this.bagStart = 0;
        this.bagRows = Array.from({ length: TradeRows }, (_, index) => hud.Button('', () => this.Add(this.bag[this.bagStart + index], 1)));
        this.offerRows = Array.from({ length: 5 }, (_, index) => hud.Button('', () => this.Add(this.offered[index], -1)));
        this.gold = [...GoldSteps, ...GoldSteps.map(step => -step)].map(step => hud.Button(GoldLabel(step), () => this.Gold(step)));
        this.buttons = {
            lock: hud.Button('LOCK', () => this.remote?.Social('trade.lock')),
            confirm: hud.Button('CONFIRM', () => this.remote?.Social('trade.confirm')),
            cancel: hud.Button('CANCEL', () => this.remote?.Social('trade.cancel')),
        };
        this.bag = [];
        this.offered = [];
    }

    get remote() { return this.hud.level.remote; }

    Carried(name) {
        return this.hud.level.campaign.inventory?.[name] ?? 0;
    }

    Add(entry, count) {
        const remote = this.remote;
        if (!entry || !remote?.social.trade) return;
        remote.Offer(remote.social.OfferWith(entry.name, count, this.Carried(entry.name)));
    }

    Gold(step) {
        const remote = this.remote;
        if (!remote?.social.trade) return;
        remote.Offer(remote.social.OfferGold(step, this.hud.level.campaign.gold));
    }

    Height(width) {
        return TradeLayout(0, 0, width).height;
    }

    Draw(x, y, width) {
        const hud = this.hud, f = hud.frame, remote = this.remote, trade = remote?.social.trade;
        const layout = TradeLayout(x, y, width);
        if (!trade) {
            f.Text('No trade is open. Pick a hero under Social [G] → NEARBY to ask for one.', x + 14, y + 60, { size: 10, color: f.theme.muted, maxWidth: width - 28 });
            return;
        }
        f.Text(`with ${trade.partner?.name ?? '?'}`, x + width - 50, y + 23, { size: 11, align: 'right', weight: 700 });
        const side = (rect, title, offer, mine) => {
            f.Panel(rect);
            const status = offer.confirmed ? 'CONFIRMED' : offer.locked ? 'LOCKED' : 'OPEN';
            f.Text(`${title} · ${status}`, rect.x + 8, rect.y + 15, { size: 10, weight: 700, color: offer.locked ? '#7cddc5' : f.theme.gold, maxWidth: rect.width - 16 });
            const items = offer.items ?? [];
            if (mine) this.offered = items.map(([name, count]) => ({ name, count }));
            items.slice(0, 5).forEach(([name, count], index) => {
                const row = layout.offerRows[index], rowRect = { ...row, x: rect.x + 4 };
                if (mine) hud.Place(this.offerRows[index], rowRect.x, rowRect.y, rowRect.width, rowRect.height, true);
                DrawItemRow(hud, rowRect, name, count);
            });
            if (!items.length) f.Text(mine ? 'Click a bag item to add it.' : 'Nothing yet.', rect.x + 8, rect.y + 40, { size: 9, color: f.theme.muted });
            f.Text(`${offer.gold ?? 0}G`, rect.x + rect.width - 8, rect.y + rect.height - 8, { size: 11, align: 'right', weight: 700, color: f.theme.gold });
        };
        side(layout.mine, 'YOUR OFFER', trade.mine, true);
        side(layout.theirs, `${String(trade.partner?.name ?? 'THEIR').toUpperCase()}'S OFFER`, trade.theirs, false);

        this.bag = hud.level.campaign.BagItems().filter(item => (hud.level.campaign.inventory?.[item.name] ?? 0) > 0);
        f.Text(`YOUR BAG · ${hud.level.campaign.gold}G carried · click adds one, click an offered item to take one back`, layout.bagTitle.x, layout.bagTitle.y, { size: 9, color: f.theme.muted, maxWidth: width - 28 });
        this.bagStart = Math.max(0, Math.min(this.bagStart, Math.max(0, this.bag.length - TradeRows)));
        this.bag.slice(this.bagStart, this.bagStart + TradeRows).forEach((item, index) => {
            const rect = layout.bag[index];
            hud.Place(this.bagRows[index], rect.x, rect.y, rect.width, rect.height, true);
            DrawItemRow(hud, rect, item.name, this.Carried(item.name) - (remote.social.offer.items[item.name] ?? 0));
        });
        this.gold.forEach((item, index) => {
            const rect = layout.gold[index];
            hud.Place(item, rect.x, rect.y, rect.width, rect.height, true);
        });
        const mine = trade.mine ?? {};
        this.buttons.lock.label = mine.locked ? 'LOCKED' : 'LOCK';
        this.buttons.confirm.label = mine.confirmed ? 'WAITING…' : 'CONFIRM';
        for (const rect of layout.buttons) {
            const enabled = rect.name === 'lock' ? !mine.locked : rect.name === 'confirm' ? Boolean(trade.ready && !mine.confirmed) : true;
            hud.Place(this.buttons[rect.name], rect.x, rect.y, rect.width, rect.height, enabled, rect.name === 'confirm' && enabled);
            if (!enabled) f.Text(this.buttons[rect.name].label, rect.x + rect.width / 2, rect.y + 20, { size: 10, align: 'center', color: f.theme.muted });
        }
        const note = trade.ready ? 'Both sides locked · confirm to complete the trade.' : 'Any change unlocks both sides. Lock when both offers look right.';
        f.Text(note, layout.message.x, layout.message.y, { size: 9, color: f.theme.gold, maxWidth: width - 28 });
    }
}

/** The Banker's vault: three tabs of 24 slots, the bag beside it, and gold in and out. */
export class BankPanel {
    constructor(hud) {
        this.hud = hud;
        this.tab = 0;
        this.bagStart = 0;
        this.tabs = [0, 1, 2].map(tab => hud.Button(`VAULT ${tab + 1}`, () => { this.tab = tab; }));
        this.slots = Array.from({ length: 24 }, (_, index) => hud.Button('', () => this.Withdraw(index)));
        this.bagRows = Array.from({ length: BankBagRows }, (_, index) => hud.Button('', () => this.Deposit(this.bag[this.bagStart + index])));
        this.gold = [...GoldSteps, ...GoldSteps.map(step => -step)].map(step => hud.Button(GoldLabel(step).replace('+', 'IN ').replace('−', 'OUT '), () => this.remote?.Social('bank.gold', { amount: step })));
        this.bag = [];
    }

    get remote() { return this.hud.level.remote; }

    Withdraw(slot) {
        const entry = this.remote?.social.BankTab(this.tab)[slot];
        if (entry) this.remote.Social('bank.withdraw', { tab: this.tab, slot, count: entry.count });
    }

    /** Deposits the whole stack the hero carries (into this tab when it has room). */
    Deposit(item) {
        const count = item ? this.hud.level.campaign.inventory?.[item.name] ?? 0 : 0;
        if (count > 0) this.remote?.Social('bank.deposit', { item: item.name, count, tab: this.tab });
    }

    Height(width) {
        return BankLayout(0, 0, width).height;
    }

    Draw(x, y, width) {
        const hud = this.hud, f = hud.frame, c = hud.screen.Context, remote = this.remote, bank = remote?.social.bank;
        if (!bank) {
            f.Text('Talk to Orrin the Banker in Hearthvale to open your vault.', x + 14, y + 60, { size: 10, color: f.theme.muted, maxWidth: width - 28 });
            return;
        }
        const layout = BankLayout(x, y, width, bank.tabs, bank.slotsPerTab);
        const used = bank.slots.length, total = bank.tabs * bank.slotsPerTab;
        f.Text(`Vault ${bank.gold}G · ${used}/${total} slots · carried ${hud.level.campaign.gold}G`, x + 14, y + 46, { size: 10, weight: 700, color: f.theme.gold, maxWidth: width - 28 });
        this.tabs.forEach((item, index) => {
            const rect = layout.tabs[index];
            if (rect) hud.Place(item, rect.x, rect.y, rect.width, rect.height, true, this.tab === index);
        });
        remote.social.BankTab(this.tab).forEach((entry, index) => {
            const rect = layout.slots[index];
            if (!rect) return;
            // Filled slots are buttons (a click withdraws the stack); empty ones are drawn only.
            if (entry) hud.Place(this.slots[index], rect.x, rect.y, rect.width, rect.height, true);
            c.save();
            c.fillStyle = 'rgba(6, 12, 16, 0.9)';
            c.fillRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2);
            c.strokeStyle = entry ? RarityColor(entry.item) : '#3c4a50';
            c.lineWidth = entry ? 2 : 1;
            c.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
            c.restore();
            if (!entry) return;
            DrawItemIcon(c, entry.item, { x: rect.x + 5, y: rect.y + 5, width: rect.width - 10, height: rect.height - 10 }, { frame: false });
            f.Text(String(entry.count), rect.x + rect.width - 4, rect.y + rect.height - 4, { size: 9, align: 'right', weight: 700 });
        });
        this.bag = hud.level.campaign.BagItems().filter(item => (hud.level.campaign.inventory?.[item.name] ?? 0) > 0);
        f.Text(this.bag.length ? 'YOUR BAG' : 'YOUR BAG · empty', layout.bagTitle.x, layout.bagTitle.y, { size: 9, weight: 700, color: f.theme.muted, maxWidth: width - (layout.bagTitle.x - x) - 12 });
        this.bagStart = Math.max(0, Math.min(this.bagStart, Math.max(0, this.bag.length - BankBagRows)));
        this.bag.slice(this.bagStart, this.bagStart + BankBagRows).forEach((item, index) => {
            const rect = layout.bag[index];
            hud.Place(this.bagRows[index], rect.x, rect.y, rect.width, rect.height, true);
            DrawItemRow(hud, rect, item.name, hud.level.campaign.inventory?.[item.name] ?? 0);
        });
        this.gold.forEach((item, index) => {
            const rect = layout.gold[index];
            hud.Place(item, rect.x, rect.y, rect.width, rect.height, true);
        });
        f.Text(BankHint, layout.hint.x, layout.hint.y, { size: 9, color: f.theme.muted, maxWidth: width - 28 });
        f.Text(hud.level.turn.message, layout.message.x, layout.message.y, { size: 9, color: f.theme.gold, maxWidth: width - 28 });
    }
}

/** The party frame (no panel open): one line per member, leader starred, offline members dimmed. */
export function DrawPartyFrame(hud, x, y) {
    const party = hud.level.remote?.social.party;
    if (!party) return null;
    const f = hud.frame, rect = PartyFrameLayout(x, y, party.members.length);
    f.Panel(rect);
    f.Text(`PARTY ${party.members.length}/${party.size}`, rect.x + 10, rect.y + 16, { size: 9, weight: 700, color: f.theme.gold });
    party.members.forEach((member, index) => {
        const rowY = rect.y + 34 + index * 22;
        f.Text(`${member.leader ? '★ ' : ''}${member.hero}`, rect.x + 10, rowY, { size: 10, weight: 700, color: member.online ? '#7cddc5' : f.theme.muted, maxWidth: 110 });
        f.Text(member.online ? `Lv ${member.level ?? '?'} · ${Zone(member.zone)}` : 'offline', rect.x + rect.width - 8, rowY, { size: 8, align: 'right', color: f.theme.muted, maxWidth: 80 });
    });
    return rect;
}

/** The oldest invitation with Accept / Decline, centred under the header. */
export class InvitePrompt {
    constructor(hud) {
        this.hud = hud;
        this.invite = null;
        this.accept = hud.Button('ACCEPT', () => this.Answer(true));
        this.decline = hud.Button('DECLINE', () => this.Answer(false));
    }

    Answer(accept) {
        if (this.invite) this.hud.level.remote?.Answer(this.invite, accept);
        this.invite = null;
    }

    Draw(y) {
        const hud = this.hud, f = hud.frame, s = hud.screen, social = hud.level.remote?.social;
        this.invite = social?.invites[0] ?? null;
        if (!this.invite) return;
        const width = Math.min(380, s.Width - 20), x = (s.Width - width) / 2, invite = this.invite;
        f.Panel({ x, y, width, height: 64 });
        const text = invite.kind === 'party' ? `${invite.from} invites you to their party.`
            : invite.kind === 'guild' ? `${invite.from} invites you to ${invite.guild}.` : `${invite.from} wants to trade.`;
        const more = social.invites.length > 1 ? ` (+${social.invites.length - 1})` : '';
        f.Text(`${text}${more} · ${Math.ceil(invite.left)} s`, x + 12, y + 20, { size: 10, weight: 700, color: f.theme.gold, maxWidth: width - 24 });
        const half = (width - 32) / 2;
        hud.Place(this.accept, x + 12, y + 28, half, 28, true, true);
        hud.Place(this.decline, x + 20 + half, y + 28, half, 28, true);
    }
}

/** Chat tabs over the world log (online): ALL shows the log, the others their channel. */
export class ChatTabsBar {
    constructor(hud) {
        this.hud = hud;
        this.tabs = ChatTabs.map(tab => ({ ...hud.Button(tab.toUpperCase(), () => { this.Social().tab = tab; }), tab }));
    }

    Social() {
        return this.hud.level.remote.social;
    }

    Draw(x, y) {
        const social = this.hud.level.remote?.social;
        if (!social) return;
        this.tabs.forEach((item, index) => this.hud.Place(item, x + index * 66, y, 62, 20, true, social.tab === item.tab));
    }
}
