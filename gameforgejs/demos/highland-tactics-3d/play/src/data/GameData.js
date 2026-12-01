import { AbilityProfiles, BasicAbilities, SkillTrees } from './ClassSkills.js';
import { Equipment, ItemInfo, VendorStock } from './HighlandCampaign.js';
import { BattleArenas, Zones } from './WorldMaps.js';

/**
 * Highland's game data as table rows: `skills`, `items`, `shop_inventories`, `maps` and
 * `battle_arenas`. The MMO server keeps these tables in SQLite (seeded from the registries below
 * on first run) and `npm run export:data` writes them to `data/snapshot.json`, which offline and
 * static (GitHub Pages) builds load instead of a database.
 *
 * The registries (`AbilityProfiles`, `SkillTrees`, `Equipment`, `ItemInfo`, `VendorStock`,
 * `Zones`, `BattleArenas`) hold the bundled defaults until `ApplyGameData` replaces them; every
 * rule reads them, so the browser and the server play by the same data.
 */
export const GameDataFormat = 'highland.gamedata';
export const GameDataVersion = 1;
export const GameDataTables = Object.freeze(['skills', 'items', 'shop_inventories', 'maps', 'battle_arenas']);

/** Ability profile keys that have their own column; every other key goes to `effects`. */
const ProfileColumns = Object.freeze({ ap: 'ap_cost', perTurn: 'max_casts_per_turn', cooldown: 'cooldown', range: 'range',
    minRange: 'min_range', height: 'height', requiresLos: 'requires_los', shape: 'shape', power: 'power' });
/** Gear stat keys (everything in an Equipment entry but `slot` and `price`). */
const GearMeta = new Set(['slot', 'price']);

/** The current registries as table rows (the snapshot the server seeds and exports). */
export function GameDataRows() {
    const basics = new Map(Object.entries(BasicAbilities).map(([archetype, id]) => [id, archetype]));
    const tree = new Map();
    for (const [archetype, skills] of Object.entries(SkillTrees))
        skills.forEach((skill, index) => tree.set(skill.id, { archetype, index, skill }));
    const ids = [...new Set([...Object.keys(AbilityProfiles), ...tree.keys()])];
    const skills = ids.map(id => {
        const profile = AbilityProfiles[id] ?? null, entry = tree.get(id);
        const { id: _id, name, kind, description, requires, ...bonuses } = entry?.skill ?? {};
        const effects = {};
        const row = {
            id, archetype: entry?.archetype ?? basics.get(id) ?? null,
            kind: entry ? kind : 'ability',
            name: name ?? profile?.name ?? id,
            description: description ?? '',
            requires: [...(requires ?? [])],
            tree_order: entry ? entry.index : null,
            ap_cost: null, max_casts_per_turn: null, cooldown: null, range: null, min_range: null,
            height: null, requires_los: null, shape: null, power: null,
            effects: null,
            bonuses: Object.keys(bonuses).length ? { ...bonuses } : null,
        };
        if (profile) {
            for (const [key, value] of Object.entries(profile)) {
                if (key === 'name') continue;
                if (ProfileColumns[key]) row[ProfileColumns[key]] = value;
                else effects[key] = value;
            }
            row.effects = effects;
        }
        return row;
    });

    const gearGroup = name => Equipment.weapons[name] ? 'weapons' : Equipment.armor[name] ? 'armor' : null;
    const names = [...new Set([...Object.keys(ItemInfo), ...Object.keys(Equipment.weapons), ...Object.keys(Equipment.armor)])];
    const items = names.map(id => {
        const info = ItemInfo[id] ?? {}, group = gearGroup(id), gear = group ? Equipment[group][id] : null;
        const stats = gear ? Object.fromEntries(Object.entries(gear).filter(([key]) => !GearMeta.has(key))) : null;
        return {
            id, category: info.category ?? null, rarity: info.rarity ?? null, description: info.description ?? '',
            icon: info.icon ?? null, gear_group: group,
            slot: gear ? gear.slot ?? (group === 'weapons' ? 'weapon' : 'armor') : null,
            price: gear ? gear.price ?? null : info.price ?? null,
            sell: info.sell ?? null,
            stats, use: info.use ?? null, permanent: info.permanent ?? null,
        };
    });

    const shop_inventories = Object.entries(VendorStock).flatMap(([vendor, stock]) =>
        stock.map((item, position) => ({ vendor, item, position })));

    const maps = Object.values(Zones).map((zone, sort_order) => ({
        id: zone.id, name: zone.name, subtitle: zone.subtitle, cols: zone.cols, rows: zone.rows,
        exits: [...zone.exits], return_to: zone.returnTo ?? null, unlock: zone.unlock ? { ...zone.unlock } : null,
        map_x: zone.map.x, map_y: zone.map.y,
        encounters: zone.encounters.map(encounter => ({ ...encounter })),
        other_encounters: zone.otherEncounters ? zone.otherEncounters.map(encounter => ({ ...encounter })) : null,
        sort_order,
    }));

    const battle_arenas = Object.entries(BattleArenas).map(([zone_id, scene]) => ({ zone_id, scene }));
    return { skills, items, shop_inventories, maps, battle_arenas };
}

/** The registries as bundled with the code, captured before any `ApplyGameData`. */
const Bundled = JSON.stringify(GameDataRows());

/**
 * The bundled registries as table rows (a fresh copy): what the server seeds its empty tables
 * with, whatever data was applied since.
 */
export function BundledGameDataRows() {
    return JSON.parse(Bundled);
}

/** The current registries as a snapshot document (`data/snapshot.json`). */
export function GameDataSnapshot() {
    return { format: GameDataFormat, version: GameDataVersion, ...GameDataRows() };
}

/**
 * Checks a snapshot (or a bare `{ skills, items, ... }` row set): every table present, ids unique
 * and every reference (skill requirements, shop items, exits, arenas) resolving. Throws a
 * TypeError naming the first problem.
 * @param {Object} data
 * @returns {Object} The same data.
 */
export function ValidateGameData(data) {
    if (!data || typeof data !== 'object') throw new TypeError('Game data must be an object.');
    if (data.format !== undefined && data.format !== GameDataFormat) throw new TypeError(`Game data format must be "${GameDataFormat}".`);
    if (data.version !== undefined && data.version !== GameDataVersion) throw new TypeError(`Game data version ${data.version} is not supported (expected ${GameDataVersion}).`);
    for (const table of GameDataTables)
        if (!Array.isArray(data[table])) throw new TypeError(`Game data is missing the "${table}" table.`);
    const unique = (table, key) => {
        const seen = new Set();
        for (const row of data[table]) {
            const id = row?.[key];
            if (typeof id !== 'string' || !id) throw new TypeError(`A ${table} row has no ${key}.`);
            if (seen.has(id)) throw new TypeError(`Duplicate ${table} ${key} "${id}".`);
            seen.add(id);
        }
        return seen;
    };
    const skills = unique('skills', 'id'), items = unique('items', 'id'), maps = unique('maps', 'id');
    for (const skill of data.skills) {
        if (!['ability', 'active', 'passive'].includes(skill.kind)) throw new TypeError(`Skill "${skill.id}" has an unknown kind.`);
        if (skill.kind !== 'passive' && !(typeof skill.ap_cost === 'number' && skill.ap_cost >= 0)) throw new TypeError(`Skill "${skill.id}" needs an ap_cost.`);
        for (const required of skill.requires ?? [])
            if (!skills.has(required)) throw new TypeError(`Skill "${skill.id}" requires unknown skill "${required}".`);
    }
    for (const item of data.items)
        if (item.gear_group && !['weapons', 'armor'].includes(item.gear_group)) throw new TypeError(`Item "${item.id}" has an unknown gear group.`);
    for (const offer of data.shop_inventories)
        if (!items.has(offer.item)) throw new TypeError(`Shop "${offer.vendor}" stocks unknown item "${offer.item}".`);
    for (const map of data.maps) {
        for (const exit of map.exits ?? []) if (!maps.has(exit)) throw new TypeError(`Map "${map.id}" exits to unknown map "${exit}".`);
        if (map.return_to && !maps.has(map.return_to)) throw new TypeError(`Map "${map.id}" returns to unknown map "${map.return_to}".`);
    }
    for (const arena of data.battle_arenas) {
        if (!maps.has(arena.zone_id)) throw new TypeError(`Battle arena for unknown map "${arena.zone_id}".`);
        if (typeof arena.scene !== 'string' || !arena.scene) throw new TypeError(`Battle arena "${arena.zone_id}" names no scene.`);
    }
    return data;
}

let source = null;

/** Where the registries' data came from: 'snapshot', 'server', another label, or null (bundled defaults). */
export function GameDataSource() {
    return source;
}

/** Forgets the applied source, so the next level load applies the snapshot again (sign-out). */
export function ResetGameDataSource() {
    source = null;
}

const Replace = (target, entries) => {
    for (const key of Object.keys(target)) delete target[key];
    Object.assign(target, entries);
};
const Present = value => value !== null && value !== undefined;

/**
 * Replaces the registries with a snapshot's rows (validated first, nothing changes on error).
 * @param {Object} data - A snapshot document or row set.
 * @param {string} [from='snapshot'] - Label reported by `GameDataSource()` ('server' for live data).
 */
export function ApplyGameData(data, from = 'snapshot') {
    ValidateGameData(data);
    const profiles = {}, trees = {}, basics = {};
    for (const row of data.skills) {
        if (row.kind !== 'passive' && Present(row.ap_cost)) {
            const profile = { name: row.name };
            for (const [key, column] of Object.entries(ProfileColumns)) if (Present(row[column])) profile[key] = row[column];
            Object.assign(profile, row.effects ?? {});
            profiles[row.id] = profile;
        }
        if (row.kind === 'ability' && row.archetype) basics[row.archetype] = row.id;
        if (row.kind !== 'ability' && row.archetype) {
            (trees[row.archetype] ??= []).push({ order: row.tree_order ?? 0, skill: { id: row.id, name: row.name, kind: row.kind,
                description: row.description, requires: [...(row.requires ?? [])], ...(row.bonuses ?? {}) } });
        }
    }
    for (const archetype of Object.keys(trees))
        trees[archetype] = trees[archetype].sort((a, b) => a.order - b.order).map(entry => entry.skill);

    const info = {}, gear = { weapons: {}, armor: {} };
    for (const row of data.items) {
        if (row.category) {
            info[row.id] = { category: row.category, rarity: row.rarity, description: row.description, icon: row.icon };
            if (!row.gear_group && Present(row.price)) info[row.id].price = row.price;
            if (Present(row.sell)) info[row.id].sell = row.sell;
            if (Present(row.use)) info[row.id].use = row.use;
            if (Present(row.permanent)) info[row.id].permanent = row.permanent;
        }
        if (row.gear_group) {
            const entry = row.gear_group === 'armor' && row.slot && row.slot !== 'armor' ? { slot: row.slot } : {};
            gear[row.gear_group][row.id] = { ...entry, ...(row.stats ?? {}), ...(Present(row.price) ? { price: row.price } : {}) };
        }
    }

    const stock = {};
    for (const offer of [...data.shop_inventories].sort((a, b) => a.position - b.position))
        (stock[offer.vendor] ??= []).push(offer.item);

    const zones = {};
    for (const row of [...data.maps].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))) {
        zones[row.id] = {
            id: row.id, name: row.name, subtitle: row.subtitle, cols: row.cols, rows: row.rows,
            encounters: (row.encounters ?? []).map(encounter => ({ ...encounter })),
            ...(row.other_encounters ? { otherEncounters: row.other_encounters.map(encounter => ({ ...encounter })) } : {}),
            exits: [...(row.exits ?? [])],
            ...(row.return_to ? { returnTo: row.return_to } : {}),
            ...(row.unlock ? { unlock: { ...row.unlock } } : {}),
            map: { x: row.map_x, y: row.map_y },
        };
    }

    Replace(AbilityProfiles, profiles);
    Replace(SkillTrees, trees);
    Replace(BasicAbilities, basics);
    Replace(ItemInfo, info);
    Replace(Equipment.weapons, gear.weapons);
    Replace(Equipment.armor, gear.armor);
    Replace(VendorStock, stock);
    Replace(Zones, zones);
    Replace(BattleArenas, Object.fromEntries(data.battle_arenas.map(arena => [arena.zone_id, arena.scene])));
    source = from;
}
