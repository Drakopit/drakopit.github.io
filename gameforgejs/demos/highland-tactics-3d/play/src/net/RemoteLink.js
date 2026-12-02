import { Archetypes, HighlandCampaign } from '../data/HighlandCampaign.js';
import { NoticeLine } from './ChatLine.js';
import { SocialState } from './SocialState.js';

/**
 * Online/LAN play for one level. The browser keeps running the same rules it runs offline, so
 * the game stays responsive; every change is also sent to the server, and the server's answer
 * wins: campaign changes are replaced by the returned save, and battles are corrected from the
 * server's snapshot whenever the hero's next command phase comes up. No engine imports.
 */

/** Visual-only or identity fields that a battle snapshot never overwrites. */
const SnapshotSkip = new Set(['owner', 'definition', 'enabled', 'flash', 'action', 'actionTime', 'id', 'team', 'name', 'model', 'color', 'visualStyle']);

/** How long a held battle snapshot waits for the local animation before it is applied anyway. */
export const SnapshotPatience = 45;

/** One log line for a vault: its gold and how many slots are in use. */
export function BankSummary(bank) {
    const used = bank?.slots?.length ?? 0, total = (bank?.tabs ?? 0) * (bank?.slotsPerTab ?? 0);
    return `Vault: ${bank?.gold ?? 0} gold · ${used}/${total} slots in use.`;
}

/** One log line for what a finished trade brought in. */
export function TradeSummary(received) {
    const parts = (received?.items ?? []).map(([item, count]) => `${count}× ${item}`);
    if (received?.gold) parts.push(`${received.gold} gold`);
    return parts.length ? `Trade complete · you received ${parts.join(', ')}.` : 'Trade complete.';
}

/** The pawn definition for another player seen in the zone. */
export function GhostDefinition(player) {
    const archetype = Archetypes[player.archetype] ? player.archetype : 'vanguard';
    return {
        id: `player-${player.id}`,
        playerId: player.id,
        name: String(player.name ?? 'Adventurer').slice(0, 20),
        archetype,
        level: player.level ?? 1,
        team: 'ally',
        col: player.col,
        row: player.row,
        facing: [0, 1, 2, 3].includes(player.facing) ? player.facing : 1,
        hp: 1, maxHp: 1, speed: 1, attack: 0, defense: 0,
        color: Archetypes[archetype].color,
        model: Archetypes[archetype].model,
        heroWeapon: Boolean(player.weapon),
        visualWeapon: player.weapon ?? null,
        visualOffhand: player.offhand ?? null,
        remote: true,
        inBattle: Boolean(player.inBattle),
    };
}

/**
 * Copies a server battle snapshot onto the local pawns (matched by id). Pawns whose tile changed
 * (or still walking) are snapped there. Returns true when anything changed tile.
 */
export function ApplyBattleSnapshot(pawns, snapshot) {
    let moved = false;
    for (const stats of snapshot?.pawns ?? []) {
        const pawn = pawns.find(entry => entry.stats.id === stats.id);
        if (!pawn) continue;
        const relocated = pawn.stats.col !== stats.col || pawn.stats.row !== stats.row;
        for (const [key, value] of Object.entries(stats))
            if (!SnapshotSkip.has(key) && typeof value !== 'function') pawn.stats[key] = value;
        // A walk still animating would finish later and change the phase; the server already finished it.
        if (relocated || pawn.travel?.path?.length) {
            pawn.travel?.Snap();
            moved ||= relocated;
        }
    }
    return moved;
}

export class RemoteLink {
    /**
     * @param {Object} level - The HighlandLevel (or a stand-in) this link serves.
     * @param {{ client: import('./MmoClient.js').MmoClient, account: Object }} session
     */
    constructor(level, session) {
        this.level = level;
        this.session = session;
        this.client = session.client;
        this.ghosts = new Map();
        this.unsubscribe = [];
        this.snapshot = null;
        this.snapshotAge = 0;
        this.settled = null;
        this.queue = Promise.resolve();
        this.status = session.reconnecting ? 'reconnecting' : 'online';
        /** Party, guild, trade, vault, invitations and chat tabs (the online panels read it). */
        this.social = session.social ??= new SocialState();
    }

    /** Subscribes to pushes and announces the hero: `enter` in a zone, `battle.start` on the battlefield. */
    Attach() {
        const on = (type, listener) => this.unsubscribe.push(this.client.On(type, listener));
        on('presence', message => this.Presence(message.player));
        on('presence.leave', message => this.RemoveGhost(message.id));
        on('chat', message => {
            this.social.Chat(message);
            this.level.hud?.RecordChat?.(message.from, message.text, message);
        });
        on('notice', message => this.Log(NoticeLine(message)));
        // Parties, guilds and trades (see SocialState).
        for (const type of ['party', 'guild', 'trade', 'trade.done', 'trade.cancelled']) on(type, message => this.Apply(message));
        on('party.invite', message => this.Log(`${this.social.Invite('party', message).from} invites you to their party.`));
        on('guild.invite', message => this.Log(`${this.social.Invite('guild', message).from} invites you to ${message.guild}.`));
        on('trade.invite', message => this.Log(`${this.social.Invite('trade', message).from} wants to trade.`));
        // Staff commands: a game master moved the hero (maybe to another zone) or gave them something.
        on('teleported', message => {
            if (message.by) this.Log(`${message.by} moved you.`);
            if (message.save && this.level.exploring === 'explore') this.level.EnterServerZone?.(message.save);
        });
        on('granted', message => {
            if (message.text) this.Log(message.text);
            if (message.save) this.level.ApplyServerSave?.(message.save);
        });
        for (const type of ['spawn.add', 'spawn.move', 'spawn.gone']) on(type, message => this.level.ApplyServerSpawns?.([message]));
        // A kick (signed in elsewhere, staff) closes with KickedCode and ends the session; a restarting
        // server also says why first, then the session reconnects to the next one.
        on('kicked', message => { this.kickReason = message.reason ?? 'Signed in from another window.'; });
        on('close', message => { if (message.final) this.Lost(this.kickReason ?? message.reason); });
        on('reconnecting', message => {
            this.status = 'reconnecting';
            this.Message(`Connection lost · Reconnecting… (${message.attempt})`);
            if (message.attempt === 1) this.Log('Connection lost · reconnecting.');
        });
        on('resumed', () => {
            this.status = 'online';
            this.kickReason = null;
            this.Log('Reconnected.');
            this.Message('Reconnected.');
            for (const id of [...this.ghosts.keys()]) this.RemoveGhost(id);
            this.Announce();
        });
        on('lost', message => this.Lost(this.kickReason ?? message.reason ?? 'The connection to the server closed.'));
        return this.Announce();
    }

    /** Tells the server where the hero is: `enter` in a zone, `battle.start` (which also resumes) on the battlefield. */
    Announce() {
        if (this.level.exploring === 'battle')
            return this.Send('battle.start', this.BattleStart()).then(reply => this.Hold(reply)).catch(error => this.Fail(error));
        if (this.level.exploring === 'explore')
            return this.Send('enter').then(reply => {
                for (const player of reply.players ?? []) this.Presence(player);
                // A server that runs the zone's packs lists them; an older one does not, and the packs stay local.
                if (Array.isArray(reply.spawns)) this.level.UseServerSpawns?.(reply.spawns);
                return this.Refresh();
            }).catch(error => this.Fail(error));
        return Promise.resolve();
    }

    /** `battle.start`: the encounter, and the pack when the server runs the packs. */
    BattleStart() {
        const pack = this.level.pack;
        return pack?.authoritative ? { encounter: this.level.encounterId, pack: pack.id } : { encounter: this.level.encounterId };
    }

    Detach() {
        for (const off of this.unsubscribe) off();
        this.unsubscribe = [];
        for (const id of [...this.ghosts.keys()]) this.RemoveGhost(id);
    }

    /** Requests run one after another, in the order the player made them. */
    Send(type, payload = {}) {
        const run = this.queue.then(() => this.client.Request(type, payload));
        this.queue = run.catch(() => {});
        return run;
    }

    /** A line in the HUD's world log. */
    Log(text) {
        if (text) this.level.hud?.RecordLog?.(text);
    }

    Message(text) {
        if (this.level.turn) this.level.turn.message = text;
    }

    Fail(error) {
        // While reconnecting every request fails; the status line already says so.
        if (this.status === 'reconnecting') return;
        this.Message(`Server: ${error.message}`);
    }

    /**
     * The connection is gone. In development the level keeps working offline from here, without
     * saving; a player build goes back to the sign-in screen (see HighlandLevel.OnRemoteLost).
     */
    Lost(reason) {
        if (this.status === 'lost') return;
        this.status = 'lost';
        if (this.level.localPlay !== false) this.Message(`${reason} · Playing offline now.`);
        this.level.OnRemoteLost?.(reason);
    }

    // ---------- presence ----------

    Presence(player) {
        if (!player || player.id === this.session.account?.id) return;
        if (player.zone && player.zone !== this.level.zone?.id) {
            this.RemoveGhost(player.id);
            return;
        }
        const ghost = this.ghosts.get(player.id);
        if (!ghost) {
            const pawn = this.level.CreateGhost?.(GhostDefinition(player));
            if (pawn) this.ghosts.set(player.id, pawn);
            return;
        }
        ghost.stats.inBattle = Boolean(player.inBattle);
        ghost.stats.level = player.level ?? ghost.stats.level;
        if (ghost.stats.col === player.col && ghost.stats.row === player.row) {
            if ([0, 1, 2, 3].includes(player.facing)) ghost.stats.facing = player.facing;
            return;
        }
        const path = this.level.GhostPath?.(ghost, player);
        if (path?.length) ghost.travel.Follow(path, () => { if ([0, 1, 2, 3].includes(player.facing)) ghost.stats.facing = player.facing; });
        else {
            ghost.stats.col = player.col;
            ghost.stats.row = player.row;
            ghost.travel.Snap();
        }
    }

    RemoveGhost(id) {
        const ghost = this.ghosts.get(id);
        if (!ghost) return;
        this.ghosts.delete(id);
        this.level.RemoveGhost?.(ghost);
    }

    Ghosts() {
        return [...this.ghosts.values()];
    }

    // ---------- exploration ----------

    /** Sends a campaign change; the reply's save replaces the local campaign (or the server's copy is fetched on refusal). */
    Change(type, payload = {}) {
        if (this.status !== 'online') return Promise.resolve(null);
        return this.Send(type, payload).then(reply => {
            if (reply.save) this.level.ApplyServerSave(reply.save);
            return reply;
        }).catch(error => {
            this.Fail(error);
            return this.Send('character.get').then(reply => { if (reply.save) this.level.ApplyServerSave(reply.save); }).catch(() => null);
        });
    }

    /** Reports where the hero stopped walking. A refusal snaps the hero back to the server's tile. */
    Moved(stats) {
        if (this.status !== 'online') return Promise.resolve(null);
        return this.Send('move', { col: stats.col, row: stats.row, facing: stats.facing }).catch(error => {
            this.Fail(error);
            return this.Send('character.get').then(reply => { if (reply.save) this.level.ApplyServerSave(reply.save, { position: true }); }).catch(() => null);
        });
    }

    /** Walks onto a portal on the server too, then travels; resolves with the new save. */
    Travel(stats) {
        return this.Send('move', { col: stats.col, row: stats.row, facing: stats.facing })
            .then(() => this.Send('travel'))
            .then(reply => reply.save);
    }

    Chat(text, channel = null) {
        const clean = String(text ?? '').trim();
        if (!clean || this.status !== 'online') return Promise.resolve(false);
        // A `/command` answers with a notice (help, "Muted X", ...) or a party/guild view; refusals show like any other.
        return this.Send('chat', channel && channel !== 'zone' ? { text: clean, channel } : { text: clean }).then(reply => {
            this.Apply(reply);
            return true;
        }).catch(error => { this.Fail(error); return false; });
    }

    /** Opens the hero's vault at the Banker: keeps the server's view (`level.bank`), logs a summary and shows the vault. */
    OpenBank() {
        if (this.status !== 'online') return Promise.resolve(null);
        return this.Send('bank.open').then(reply => {
            this.Apply(reply);
            this.Log(BankSummary(reply.bank));
            this.level.hud?.ShowPanel?.('bank');
            return reply.bank;
        }).catch(error => { this.Fail(error); return null; });
    }

    // ---------- parties, guilds, trades and the vault ----------

    /** Asks for the party and guild after entering a zone (panels start from the server's view). */
    Refresh() {
        return Promise.all(['party.info', 'guild.info'].map(type => this.Send(type).then(reply => this.Apply(reply)).catch(() => null)));
    }

    /**
     * Sends a party, guild, trade or bank request and applies its reply; refusals show as the
     * server's message. Resolves with the reply, or null when refused or offline.
     */
    Social(type, payload = {}) {
        if (this.status !== 'online') return Promise.resolve(null);
        return this.Send(type, payload).then(reply => {
            this.Apply(reply);
            return reply;
        }).catch(error => { this.Fail(error); return null; });
    }

    /** Applies a reply or push to the panels' state (and the campaign, when it carries a save). */
    Apply(message) {
        const social = this.social;
        switch (message?.t) {
            case 'notice': this.Log(NoticeLine(message)); break;
            case 'party':
                social.SetParty(message.party);
                if (message.reason) this.Log(message.reason);
                break;
            case 'guild':
                social.SetGuild(message.guild);
                if (message.reason) this.Log(message.reason);
                break;
            case 'party.invited': this.Log(`You invited ${message.to} to your party.`); break;
            case 'guild.invited': this.Log(`You invited ${message.to} to ${message.guild}.`); break;
            case 'trade.requested': this.Log(`You asked ${message.to?.name ?? 'them'} to trade.`); break;
            case 'trade':
                social.SetTrade(message.trade);
                this.level.hud?.ShowPanel?.('trade');
                break;
            case 'trade.done':
                social.SetTrade(null);
                if (message.save) this.level.ApplyServerSave?.(message.save);
                this.Log(TradeSummary(message.received));
                this.level.hud?.HidePanel?.('trade');
                break;
            case 'trade.cancelled': case 'trade.declined':
                social.SetTrade(null);
                if (message.reason) this.Log(message.reason);
                this.level.hud?.HidePanel?.('trade');
                break;
            case 'bank':
                social.SetBank(message.bank);
                this.level.bank = message.bank;
                if (message.save) this.level.ApplyServerSave?.(message.save);
                break;
        }
    }

    /** Accepts or declines an invitation from `social.invites`. */
    Answer(invite, accept) {
        this.social.Dismiss(invite);
        if (invite.kind === 'guild') return this.Social(accept ? 'guild.accept' : 'guild.decline', { guild: invite.guild });
        return this.Social(`${invite.kind}.${accept ? 'accept' : 'decline'}`, { player: invite.player });
    }

    /** Asks the player behind a ghost pawn to trade (trades name players by account id). */
    RequestTrade(ghost) {
        return this.Social('trade.request', { player: ghost.stats.playerId });
    }

    /** Replaces this side's trade offer: `{ items: { name: count }, gold }`. */
    Offer(offer) {
        return this.Social('trade.offer', offer);
    }

    // ---------- battles ----------

    /** Mirrors one hero command; the reply's snapshot is held until the local battle catches up. */
    Command(command) {
        if (this.status !== 'online') return Promise.resolve(null);
        return this.Send('battle.command', { command }).then(reply => {
            this.Hold(reply);
            if (!reply.ok) {
                this.Message(`Server: ${reply.error ?? 'command refused'} · battle resynced.`);
                this.ApplySnapshot();
            }
            return reply;
        }).catch(error => this.Fail(error));
    }

    Hold(reply) {
        if (!reply?.battle) return;
        this.snapshot = reply.battle;
        this.snapshotAge = 0;
        if (reply.settled) this.settled = { ...reply.settled, save: reply.save };
    }

    /**
     * Applies the held snapshot now: every pawn, and the turn itself. When the server is waiting
     * for the hero, the local turn is put there too (whatever it was animating), so both sides
     * continue from the same state.
     */
    ApplySnapshot() {
        const snapshot = this.snapshot, turn = this.level.turn, hero = this.level.player;
        if (!snapshot) return false;
        this.snapshot = null;
        ApplyBattleSnapshot(this.level.pawns, snapshot);
        if (snapshot.result) {
            if (!turn.result) turn.result = snapshot.result;
            turn.phase = 'result';
            return true;
        }
        if (hero && snapshot.active === hero.stats.id && snapshot.phase === 'command') {
            turn.active = hero;
            turn.phase = 'command';
            if (typeof snapshot.moved === 'boolean') turn.moved = snapshot.moved;
            if (typeof snapshot.acted === 'boolean') turn.acted = snapshot.acted;
            turn.target = null;
            turn.preview = null;
            turn.ability = null;
            turn.area = null;
            turn.delay = 0;
            turn.cursor = { col: hero.stats.col, row: hero.stats.row };
        }
        return true;
    }

    /**
     * Per frame in battle: once the local battle reaches the hero's command phase (or a result),
     * or the snapshot has waited `SnapshotPatience` seconds, the server's state replaces the local one.
     */
    Update(dt) {
        if (!this.snapshot || this.level.exploring !== 'battle') return;
        this.snapshotAge += dt;
        const turn = this.level.turn;
        const heroCommand = turn.phase === 'command' && turn.active === this.level.player;
        if (heroCommand || turn.result || this.snapshotAge >= SnapshotPatience) this.ApplySnapshot();
    }

    /** The settled battle (rewards and the new save), once the server has decided it. */
    Settled() {
        return this.settled;
    }
}

/** Builds a campaign from a server save, keeping `position` (col/row/facing) when given. */
export function CampaignFromServer(save, position = null) {
    const campaign = HighlandCampaign.FromSave(save);
    if (position && campaign.hero) {
        campaign.hero.col = position.col;
        campaign.hero.row = position.row;
        if (position.facing !== undefined) campaign.hero.facing = position.facing;
    }
    return campaign;
}
