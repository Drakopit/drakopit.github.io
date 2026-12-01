import { ZoneSpawner } from './Spawner.js';

/**
 * The packs of every zone walked offline (or online against a server that does not send its own),
 * one spawner per zone for the whole page session: the level reloads its scene on every zone change
 * and battle, and the packs keep roaming, aging and respawning across those reloads.
 */
const spawners = new Map();
let clock = () => Date.now();

/** The spawners' clock in milliseconds (tests set their own). */
export const PackClock = () => clock();

export function SetPackClock(now = null) {
    clock = now ?? (() => Date.now());
}

/**
 * The zone's spawner, created on the first visit. Encounters marked `respawn: false` that the
 * campaign has cleared never appear again.
 */
export function LocalSpawner(zone, grid, cleared = new Set()) {
    let spawner = spawners.get(zone.id);
    if (!spawner) {
        const encounters = (zone.encounters ?? []).filter(encounter => !(encounter.respawn === false && cleared.has(encounter.id)));
        spawner = new ZoneSpawner({ ...zone, encounters }, grid, { now: PackClock() });
        spawners.set(zone.id, spawner);
    }
    // Each scene load builds a new grid for the same heights.
    spawner.grid = grid;
    return spawner;
}

/** The zone's spawner if it was ever created (a battle releases its pack there). */
export const ExistingSpawner = zoneId => spawners.get(zoneId) ?? null;

export function ResetLocalSpawners() {
    spawners.clear();
}
