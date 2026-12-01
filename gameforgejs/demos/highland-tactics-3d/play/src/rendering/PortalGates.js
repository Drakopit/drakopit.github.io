import { RouteLock } from '../data/WorldMaps.js';

/** Gate tints: onward routes glow gold, the way back glows blue, locked routes smoulder red. */
export const PortalColors = Object.freeze({
    forward: Object.freeze([1, 0.74, 0.28]),
    back: Object.freeze([0.42, 0.8, 1]),
    locked: Object.freeze([0.7, 0.28, 0.24]),
});

/** Tiles (Manhattan) within which a gate brightens and the HUD names its destination. */
export const PortalNearTiles = 3;

/**
 * Animates the zone's `highland_portal` gates (prefab instances whose root carries
 * `Data.portal`): the veil breathes, the core floats and pulses, the floor ring and runes glow
 * in the route's colour, and a locked route dims to a slow red smoulder. `Near` reports the gate
 * the hero stands by, for the HUD label and lock hint.
 */
export class PortalGates {
    /**
     * @param {Object} content `SceneManifest3D.Create` result (its `nodes` and `transforms`).
     * @param {import('gameforgejs').SceneDocument} document The zone scene document.
     */
    constructor(content, document) {
        this.time = 0;
        this.gates = document.nodes
            .filter(node => node.prefab === 'highland_portal' && document.Components(node).Data?.portal)
            .map((node, index) => {
                const part = name => content.nodes?.get(`${node.id}/${name}`) ?? null;
                const transform = name => content.transforms?.get(`${node.id}/${name}`) ?? null;
                const orb = transform('orb'), glow = transform('glow');
                return {
                    id: node.id,
                    portal: document.Components(node).Data.portal,
                    back: node.id.startsWith('return_portal_'),
                    phase: index * 1.7,
                    veil: part('veil')?.materials?.[0] ?? null,
                    core: part('orb')?.materials?.[0] ?? null,
                    ring: part('glow')?.materials?.[0] ?? null,
                    runes: ['keystone', 'rune_left', 'rune_right'].map(name => part(name)?.materials?.[0]).filter(Boolean),
                    orb, glow,
                    orbRest: orb ? [...orb.position] : null,
                };
            });
    }

    /** The gate state for a route: 'locked' (with the lock message), 'back' or 'forward'. */
    static State(gate, clearedZones) {
        const lock = RouteLock(gate.portal.to, clearedZones);
        return lock ? { kind: 'locked', lock } : { kind: gate.back ? 'back' : 'forward', lock: null };
    }

    /** The gate within `PortalNearTiles` of a tile (nearest first), with its state, or null. */
    Near(tile, clearedZones) {
        if (!tile) return null;
        let best = null;
        for (const gate of this.gates) {
            const distance = Math.abs(gate.portal.col - tile.col) + Math.abs(gate.portal.row - tile.row);
            if (distance <= PortalNearTiles && (!best || distance < best.distance)) best = { gate, distance };
        }
        return best ? { ...best, ...PortalGates.State(best.gate, clearedZones) } : null;
    }

    /**
     * Advances the gate animation.
     * @param {number} dt Seconds.
     * @param {{col:number,row:number}|null} heroTile Where the hero stands (brightens the nearest gate).
     * @param {string[]} clearedZones The campaign's cleared zones (route locks).
     */
    Update(dt, heroTile, clearedZones) {
        this.time += dt;
        const near = this.Near(heroTile, clearedZones)?.gate ?? null;
        for (const gate of this.gates) {
            const { kind } = PortalGates.State(gate, clearedZones);
            const color = PortalColors[kind];
            const t = this.time + gate.phase, locked = kind === 'locked';
            const wave = Math.sin(t * (locked ? 0.9 : 2.2));
            const boost = gate === near ? 1.35 : 1;
            if (gate.veil) gate.veil.albedoColor = [...color, (locked ? 0.2 + 0.05 * wave : 0.34 + 0.12 * wave) * boost];
            if (gate.ring) gate.ring.albedoColor = [...color, (locked ? 0.25 : 0.42 + 0.18 * wave) * boost];
            if (gate.core) gate.core.albedoColor = locked
                ? [color[0] * 0.8, color[1] * 0.8, color[2] * 0.8, 1]
                : [0.6 + color[0] * 0.4, 0.6 + color[1] * 0.4, 0.6 + color[2] * 0.4, 1];
            const glow = (locked ? 0.3 + 0.1 * wave : 0.65 + 0.3 * wave) * boost;
            for (const rune of gate.runes) rune.emissiveColor = color.map(channel => channel * glow);
            if (gate.orb && gate.orbRest) {
                const [x, y, z] = gate.orbRest, pulse = locked ? 0.85 : 1 + 0.14 * Math.sin(t * 3.1);
                gate.orb.SetPosition(x, y + (locked ? 0 : 0.06 * Math.sin(t * 1.6)), z);
                gate.orb.SetScale(pulse);
            }
            gate.glow?.SetScale(locked ? 0.96 : 1 + 0.05 * wave * boost, 1, locked ? 0.96 : 1 + 0.05 * wave * boost);
        }
    }
}
