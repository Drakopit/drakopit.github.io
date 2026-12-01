/**
 * Monster packs that live in a zone, tactics-MMO style: every authored encounter is a template
 * with a territory around it, packs of varied size roam inside it, a pack leaves when a battle
 * starts and a new one appears later on a fresh tile, and packs left alone gain stars (bonus XP,
 * gold and loot). The server runs one per zone (authoritative); offline play runs the same code.
 *
 * No engine imports: the zone's height grid is passed in (anything with `Get(col, row)` returning
 * `{ col, row, h }` or null, and `Key(tile)`). Time is passed in (`now` ms), and randomness comes
 * from a seed, so a run is repeatable.
 */

export const SpawnDefaults = Object.freeze({
    /** How far (tiles, Manhattan) a territory reaches from its authored tile. */
    radius: 4,
    /** Packs per territory: [min, max]. */
    packs: [1, 2],
    /** A pack's next one appears this long after it left (ms): [min, max]. */
    respawnMs: [60_000, 150_000],
    /** A pack takes a step every [min, max] ms. */
    roamMs: [5_000, 10_000],
    /** A pack holds still while a hero is this close (tiles, Manhattan), so it can be clicked and engaged. */
    calm: 3,
    /** A pack earns a star every `starMs`, up to `maxStars`. */
    starMs: 10 * 60_000,
    maxStars: 5,
    /** Packs keep this many tiles (Manhattan) away from heroes when they appear or step. */
    heroGap: 1,
    /** Tiles this close to a portal, vendor or entry tile are never in a territory. */
    clearance: 1,
});

/** XP and gold multiplier for a pack with `stars` (each star +20%). */
export const StarBonus = stars => 1 + 0.2 * Math.max(0, Math.min(SpawnDefaults.maxStars, Math.floor(stars || 0)));

/** Small, fast, seedable PRNG (mulberry32): returns floats in [0, 1). */
export function SeededRandom(seed = 1) {
    let state = (Math.floor(seed) >>> 0) || 1;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** A seed from a string (zone ids), so each zone rolls differently. */
export function SeedOf(text) {
    let hash = 2166136261;
    for (const char of String(text)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    return hash >>> 0;
}

const Directions = Object.freeze([[0, -1], [1, 0], [0, 1], [-1, 0]]);
const Manhattan = (a, b) => Math.abs(a.col - b.col) + Math.abs(a.row - b.row);
const KeyOf = tile => `${tile.col},${tile.row}`;

/** One explore step from `tile` (a neighbour, or a jump over a gap), as FindExplorePath allows. */
function* Steps(grid, tile) {
    for (const [dx, dy] of Directions) {
        const adjacent = grid.Get(tile.col + dx, tile.row + dy);
        const next = adjacent ?? grid.Get(tile.col + dx * 2, tile.row + dy * 2);
        if (!next) continue;
        const rise = next.h - tile.h;
        if (rise > (adjacent ? 1 : 2) || rise < -2) continue;
        yield next;
    }
}

/** Every tile a hero can walk to from `start` (same rules as FindExplorePath). */
export function ReachableTiles(grid, start, blocked = new Set()) {
    const origin = grid.Get(start.col, start.row);
    const seen = new Map();
    if (!origin) return seen;
    const queue = [origin];
    seen.set(KeyOf(origin), origin);
    while (queue.length) {
        const tile = queue.shift();
        for (const next of Steps(grid, tile)) {
            const key = KeyOf(next);
            if (seen.has(key) || blocked.has(key)) continue;
            seen.set(key, next);
            queue.push(next);
        }
    }
    return seen;
}

/**
 * The tiles each encounter's packs may stand on: within `radius` of the authored tile, walkable
 * and reachable from the zone's spawn, and never on (or next to) a portal, vendor, entry tile or
 * blocking structure.
 * @returns {Map<string, {col: number, row: number, h: number}[]>} encounter id -> tiles
 */
export function Territories(zone, grid, { radius = SpawnDefaults.radius, clearance = SpawnDefaults.clearance, entries = [] } = {}) {
    const blocked = new Set((zone.structures ?? []).filter(structure => structure.blocking !== false).map(KeyOf));
    const keepClear = [...(zone.portals ?? []), ...(zone.vendors ?? []), zone.spawn, ...entries].filter(Boolean);
    const reachable = ReachableTiles(grid, zone.spawn ?? zone.encounters?.[0] ?? { col: 0, row: 0 }, blocked);
    const territories = new Map();
    for (const encounter of zone.encounters ?? []) {
        const tiles = [...reachable.values()].filter(tile => Manhattan(tile, encounter) <= radius
            && !keepClear.some(point => Manhattan(point, tile) <= clearance));
        territories.set(encounter.id, tiles);
    }
    return territories;
}

/**
 * A pack's fighters: the template's composition with each count nudged by -1, 0 or +1, never
 * empty and at most one fighter more than the template.
 */
export function VaryComposition(composition = [], random = Math.random) {
    const total = composition.reduce((sum, entry) => sum + entry.count, 0);
    let varied = composition.map(entry => ({ name: entry.name, count: Math.max(0, entry.count + Math.floor(random() * 3) - 1) }));
    let size = varied.reduce((sum, entry) => sum + entry.count, 0);
    while (size > total + 1) {
        const entry = varied.filter(item => item.count > 0).sort((a, b) => b.count - a.count)[0];
        entry.count--;
        size--;
    }
    if (size === 0 && composition.length) {
        varied[Math.floor(random() * varied.length)].count = 1;
        size = 1;
    }
    varied = varied.filter(entry => entry.count > 0);
    return varied;
}

/**
 * @typedef {Object} Pack
 * @property {string} id - `<encounter>#<n>`, unique in the zone.
 * @property {string} encounterId - The template (rewards, route unlocks and first clears use it).
 * @property {number} col
 * @property {number} row
 * @property {{name: string, count: number}[]} composition
 * @property {number} level
 * @property {number} born - When it appeared (ms, the spawner's clock).
 */

export class ZoneSpawner {
    /**
     * @param {Object} zone - A GetZone result (encounters, structures, portals, vendors, spawn).
     * @param {Object} grid - The zone's height grid.
     * @param {Object} [options]
     * @param {number} [options.seed]
     * @param {number} [options.now] - The clock at creation (ms).
     * @param {{col: number, row: number}[]} [options.entries] - Tiles heroes arrive on from other zones.
     * @param {Partial<typeof SpawnDefaults>} [options.config]
     */
    constructor(zone, grid, { seed = SeedOf(zone.id), now = 0, entries = [], config = {} } = {}) {
        this.zone = zone;
        this.grid = grid;
        this.config = { ...SpawnDefaults, ...config };
        this.random = SeededRandom(seed);
        this.territories = Territories(zone, grid, { radius: this.config.radius, clearance: this.config.clearance, entries });
        this.templates = new Map((zone.encounters ?? []).map(encounter => [encounter.id, encounter]));
        /** @type {Map<string, Pack & { nextStep: number }>} */
        this.packs = new Map();
        /** Packs in a battle, by id: they come back if the heroes lose. */
        this.engaged = new Map();
        /** `{ encounterId, at }`: packs waiting to appear. */
        this.pending = [];
        this.next = 1;
        for (const encounter of this.templates.values()) {
            if (!this.territories.get(encounter.id)?.length) continue;
            const [min, max] = this.config.packs;
            const count = encounter.respawn === false ? 1 : min + Math.floor(this.random() * (max - min + 1));
            for (let index = 0; index < count; index++) this.pending.push({ encounterId: encounter.id, at: now });
        }
    }

    Between([min, max]) {
        return min + Math.floor(this.random() * (max - min + 1));
    }

    /** Stars a pack has earned by `now`. */
    Stars(pack, now) {
        return Math.max(0, Math.min(this.config.maxStars, Math.floor((now - pack.born) / this.config.starMs)));
    }

    /** What clients get for a pack (`stars` as of `now`). */
    View(pack, now) {
        return { id: pack.id, encounterId: pack.encounterId, col: pack.col, row: pack.row, composition: pack.composition.map(entry => ({ ...entry })), level: pack.level, stars: this.Stars(pack, now) };
    }

    /** Every pack in the zone as of `now`. */
    List(now) {
        return [...this.packs.values()].map(pack => this.View(pack, now));
    }

    Get(packId) {
        return this.packs.get(packId) ?? null;
    }

    /** Whether a tile is free for a pack: no other pack on it, no hero within `heroGap`. */
    Free(tile, heroes, except = null) {
        for (const pack of this.packs.values()) if (pack !== except && pack.col === tile.col && pack.row === tile.row) return false;
        return !heroes.some(hero => Manhattan(hero, tile) <= this.config.heroGap);
    }

    /** A random free tile of the encounter's territory, or null. */
    FreshTile(encounterId, heroes) {
        const tiles = (this.territories.get(encounterId) ?? []).filter(tile => this.Free(tile, heroes));
        return tiles.length ? tiles[Math.floor(this.random() * tiles.length)] : null;
    }

    /**
     * Moves the zone's clock to `now`: due packs appear, packs whose time has come take a step.
     * `heroes` are the zone's heroes (`{col, row}`), so packs never appear or step next to one.
     * @returns {({t: 'spawn.add', pack: Object} | {t: 'spawn.move', id: string, col: number, row: number, stars: number})[]}
     */
    Tick(now, heroes = []) {
        const events = [];
        const due = this.pending.filter(entry => entry.at <= now);
        this.pending = this.pending.filter(entry => entry.at > now);
        for (const entry of due) {
            const template = this.templates.get(entry.encounterId);
            const tile = this.FreshTile(entry.encounterId, heroes);
            // No room right now (heroes everywhere): try again shortly.
            if (!template || !tile) { this.pending.push({ ...entry, at: now + 5_000 }); continue; }
            const pack = {
                id: `${template.id}#${this.next++}`, encounterId: template.id, col: tile.col, row: tile.row,
                composition: VaryComposition(template.composition, this.random), level: template.level ?? 1,
                born: now, nextStep: now + this.Between(this.config.roamMs),
            };
            this.packs.set(pack.id, pack);
            events.push({ t: 'spawn.add', pack: this.View(pack, now) });
        }
        for (const pack of this.packs.values()) {
            if (pack.nextStep > now) continue;
            pack.nextStep = now + this.Between(this.config.roamMs);
            if (heroes.some(hero => Manhattan(hero, pack) <= this.config.calm)) continue;
            const territory = new Set((this.territories.get(pack.encounterId) ?? []).map(KeyOf));
            const options = [...Steps(this.grid, pack)].filter(tile => territory.has(KeyOf(tile)) && this.Free(tile, heroes, pack));
            if (!options.length) continue;
            const tile = options[Math.floor(this.random() * options.length)];
            pack.col = tile.col;
            pack.row = tile.row;
            events.push({ t: 'spawn.move', id: pack.id, col: tile.col, row: tile.row, stars: this.Stars(pack, now) });
        }
        return events;
    }

    /**
     * A battle starts with `packId`: it leaves the map (a `spawn.gone` event for the zone) and its
     * replacement is scheduled on a fresh tile. Returns the pack as it was (with its stars), or
     * null if it is gone already.
     */
    Engage(packId, now) {
        const pack = this.packs.get(packId);
        if (!pack) return null;
        this.packs.delete(packId);
        const template = this.templates.get(pack.encounterId);
        const view = this.View(pack, now);
        this.engaged.set(packId, { pack, view });
        if (template?.respawn !== false) this.pending.push({ encounterId: pack.encounterId, at: now + this.Between(this.config.respawnMs), replaces: packId });
        return view;
    }

    /** The battle is over. Lost (or abandoned): the pack is back where it stood, its stars kept. */
    Release(packId, { won }, now) {
        const engaged = this.engaged.get(packId);
        this.engaged.delete(packId);
        if (!engaged) return null;
        if (won) {
            // A one-off pack (respawn: false) stays gone; others were already rescheduled.
            return null;
        }
        // Lost: no second pack for this one, so its scheduled replacement is dropped.
        this.pending = this.pending.filter(entry => entry.replaces !== packId);
        const pack = engaged.pack;
        pack.nextStep = now + this.Between(this.config.roamMs);
        this.packs.set(pack.id, pack);
        return { t: 'spawn.add', pack: this.View(pack, now) };
    }

    /** The pack a hero standing on `tile` may fight: next to it (Manhattan 1), or null. */
    PackNear(tile, reach = 1) {
        let best = null;
        for (const pack of this.packs.values()) {
            const distance = Manhattan(pack, tile);
            if (distance <= reach && (!best || distance < Manhattan(best, tile))) best = pack;
        }
        return best;
    }
}

/** A `spawn.gone` event for the zone. */
export const GoneEvent = packId => ({ t: 'spawn.gone', id: packId });
