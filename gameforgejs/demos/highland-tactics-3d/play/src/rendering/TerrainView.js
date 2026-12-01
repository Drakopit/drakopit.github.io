import { GameObject } from 'gameforgejs/2d';
import { Vector3D } from 'gameforgejs/core';
import { Geometry3D, InstancedMesh, Mesh, PrimitiveMesh, Transform3D, UnlitMaterial } from 'gameforgejs/3d';
import { BattleRules, Facings, GetAbilityProfile, MapScale } from '../data/BattleRules.js';
import { ActiveSkills } from '../data/ClassSkills.js';
const highlight = PrimitiveMesh.Plane(MapScale.tile * 0.92, MapScale.tile * 0.92);
/** Unit hit box: half its footprint and its height above the tile top (world units). */
export const UnitHitBox = Object.freeze({ half: 0.34, height: 1.25 });
/** Tile columns reach down to here (below the lowest terrace), so their side walls are clickable. */
const ColumnFloor = -2;

/**
 * Distance along a ray to an axis-aligned box (slab test), or null when it misses. A ray that
 * starts inside the box hits at 0.
 */
export function RayBox(ray, min, max) {
    let near = -Infinity, far = Infinity;
    for (const axis of ['x', 'y', 'z']) {
        const origin = ray.origin[axis], direction = ray.direction[axis];
        if (Math.abs(direction) < 1e-9) {
            if (origin < min[axis] || origin > max[axis]) return null;
            continue;
        }
        let t1 = (min[axis] - origin) / direction, t2 = (max[axis] - origin) / direction;
        if (t1 > t2) [t1, t2] = [t2, t1];
        near = Math.max(near, t1);
        far = Math.min(far, t2);
        if (near > far) return null;
    }
    return far < 0 ? null : Math.max(near, 0);
}

const facingArrow = new Geometry3D({
    positions: [-0.2, 0, 0.11, 0.2, 0, 0.11, 0, 0, -0.25],
    normals: [0, 1, 0, 0, 1, 0, 0, 1, 0],
    uvs: [0, 0, 1, 0, 0.5, 1], indices: [0, 1, 2],
});

/**
 * Tactical overlays on terrain authored in the active .gfscene.json. Each tile has an overlay
 * state (`visible`, `material.albedoColor`, `transform`); the visible ones are drawn together
 * as one InstancedMesh (one draw call for the whole grid).
 */
export class TerrainView extends GameObject {
    constructor(scene, grid) {
        super();
        this.scene = scene;
        this.grid = grid;
        this.meshes = [];
        this.tiles = [];
        this.facingArrows = [];
        for (let row = 0; row < grid.rows; row++)
            for (let col = 0; col < grid.cols; col++) {
                const tile = grid.Get(col, row);
                if (!tile)
                    continue;
                const p = this.World(tile);
                const transform = new Transform3D({ position: [p.x, p.y + 0.01, p.z] });
                const overlay = { visible: false, material: { albedoColor: [0.1, 0.7, 1, 0.4] }, transform, matrix: transform.GetMatrix() };
                this.tiles.push({ tile, overlay });
            }
        this.overlays = new InstancedMesh({
            name: 'Tile overlays', geometry: highlight, castShadow: false, capacity: Math.max(1, this.tiles.length),
            // White: each overlay's colour is its instance tint.
            material: new UnlitMaterial({ color: [1, 1, 1, 1], transparent: true }),
        });
        scene.Add(this.overlays);
        this.meshes.push(this.overlays);
    }
    /** Copies the visible overlays into the instanced mesh. */
    SyncOverlays() {
        const mesh = this.overlays;
        let count = 0;
        for (const { overlay } of this.tiles) {
            if (!overlay.visible) continue;
            mesh.matrices.set(overlay.matrix, count * 16);
            mesh.colors.set(overlay.material.albedoColor, count * 4);
            count++;
        }
        mesh.count = count;
        mesh.MarkUpdated();
    }
    World(tile) { return new Vector3D((tile.col - (this.grid.cols - 1) / 2) * MapScale.tile, MapScale.base + tile.h * MapScale.elevation, (tile.row - (this.grid.rows - 1) / 2) * MapScale.tile); }
    /**
     * Paints the overlays. `preview` (PC dock, command phase) adds the move range (`area`), the
     * path to the hovered tile (`path`) and the range/AoE of a hovered hotbar ability
     * (`ability`, aimed at `tile` when one is hovered).
     */
    Highlights(turn, exploreRoute = null, preview = null) {
        const active = turn.active?.stats;
        const previewSkill = active && preview?.ability ? { id: preview.ability }
            : turn.phase === 'skill-select' && active ? ActiveSkills(active.archetype, active.unlockedSkills)[turn.skillCursor ?? 0] : null;
        const ability = previewSkill?.id ?? turn.ability;
        const aiming = turn.phase === 'target' || Boolean(preview?.ability);
        const profile = (aiming || previewSkill) && active ? GetAbilityProfile(active, ability) : null;
        const hoverTarget = preview?.tile && previewSkill
            ? turn.Alive().find(pawn => pawn.stats.col === preview.tile.col && pawn.stats.row === preview.tile.row
                && BattleRules.CanAttack(this.grid, active, pawn.stats, ability))?.stats : null;
        const previewTarget = hoverTarget ?? (previewSkill ? turn.Alive()
            .filter(pawn => BattleRules.CanAttack(this.grid, active, pawn.stats, ability))
            .sort((a, b) => {
                const distance = pawn => Math.abs(pawn.stats.col - active.col) + Math.abs(pawn.stats.row - active.row);
                return distance(a) - distance(b) || String(a.stats.id).localeCompare(String(b.stats.id));
            })[0]?.stats : null);
        const targetTile = previewTarget
            ? this.grid.Get(previewTarget.col, previewTarget.row)
            : turn.phase === 'target' && turn.cursor ? this.grid.Get(turn.cursor.col, turn.cursor.row) : null;
        const occupant = targetTile && turn.Alive().find(p => p.stats.col === targetTile.col && p.stats.row === targetTile.row)?.stats;
        const validTarget = targetTile && BattleRules.CanAttack(this.grid, active, occupant ?? { ...targetTile, hp: 1, team: 'target' }, ability);
        const routeKeys = new Set(exploreRoute?.path.map(point => this.grid.Key(point)) ?? []);
        const originKey = exploreRoute ? this.grid.Key(exploreRoute.origin) : null;
        const destinationKey = exploreRoute ? this.grid.Key(exploreRoute.destination) : null;
        const pathKeys = new Set(preview?.path?.map(point => this.grid.Key(point)) ?? []);
        for (const entry of this.tiles) {
            const { tile, overlay } = entry;
            overlay.visible = false;
            if (turn.phase === 'placement' && turn.placement?.some(point => point.col === tile.col && point.row === tile.row)) {
                overlay.visible = true;
                overlay.material.albedoColor = [0.15, 0.45, 1, 0.55];
            }
            if (turn.phase === 'move' && turn.area.get(this.grid.Key(tile))?.path.length) {
                overlay.visible = true;
                overlay.material.albedoColor = [0.1, 0.65, 1, 0.45];
            }
            if (preview?.area && !preview.ability && preview.area.get(this.grid.Key(tile))?.path.length) {
                overlay.visible = true;
                overlay.material.albedoColor = pathKeys.has(this.grid.Key(tile)) ? [0.35, 0.85, 1, 0.7] : [0.1, 0.65, 1, 0.24];
            }
            const healing = profile && (profile.heal || profile.shield || profile.haste);
            const target = healing && turn.Alive().find(p => p.stats.col === tile.col && p.stats.row === tile.row)?.stats;
            if (aiming && BattleRules.CanAttack(this.grid, active, healing ? target ?? { ...tile, hp: 0 } : { ...tile, hp: 1, team: 'target' }, ability)) {
                overlay.visible = true;
                overlay.material.albedoColor = healing ? [0.2, 0.9, 0.65, 0.65] : [1, 0.35, 0.12, 0.4];
                if (turn.Alive().some(p => p.stats.team !== active.team && p.stats.col === tile.col && p.stats.row === tile.row))
                    overlay.material.albedoColor = [1, 0.75, 0.2, 0.65];
            }
            if (previewSkill && validTarget && tile.col === targetTile.col && tile.row === targetTile.row) {
                overlay.visible = true;
                overlay.material.albedoColor = [1, 0.8, 0.22, 0.8];
            }
            if (validTarget && (profile.splash || profile.healSplash)
                && !(tile.col === targetTile.col && tile.row === targetTile.row)
                && (profile.healSplash || !turn.Alive().some(p => p.stats.team === active.team && p.stats.col === tile.col && p.stats.row === tile.row))
                && BattleRules.InSplash(this.grid, active, targetTile, tile, profile)) {
                overlay.visible = true;
                overlay.material.albedoColor = profile.healSplash ? [0.2, 0.9, 0.65, 0.6] : [1, 0.48, 0.13, 0.6];
            }
            if (turn.phase !== 'skill-select' && !(turn.phase === 'command' && preview) && turn.cursor?.col === tile.col && turn.cursor?.row === tile.row) {
                overlay.visible = true;
                overlay.material.albedoColor = turn.phase === 'explore' ? [0.42, 1, 0.61, 0.65] : [1, 0.91, 0.45, 0.65];
            }
            if (turn.phase === 'explore' && exploreRoute) {
                const key = this.grid.Key(tile);
                if (routeKeys.has(key) || key === originKey) {
                    overlay.visible = true;
                    overlay.material.albedoColor = key === originKey
                        ? [0.24, 0.85, 0.82, 0.7]
                        : key === destinationKey ? [1, 0.72, 0.22, 0.75] : [0.95, 0.72, 0.24, 0.42];
                }
            }
        }
        this.SyncOverlays();
        this.ShowFacing(turn);
    }
    FacingPositions(turn) {
        const tile = turn.active && this.grid.Get(turn.active.stats.col, turn.active.stats.row);
        if (!tile) return [];
        const center = this.World(tile);
        return Facings.map(direction => new Vector3D(
            center.x + direction.col * 0.55, center.y + 0.08, center.z + direction.row * 0.55,
        ));
    }
    ShowFacing(turn) {
        const visible = turn.phase === 'face' && turn.active?.stats.team === 'ally';
        if (visible && !this.facingArrows.length) {
            for (let index = 0; index < Facings.length; index++) {
                const mesh = new Mesh({
                    geometry: facingArrow,
                    material: new UnlitMaterial({ color: [0.65, 0.81, 0.84, 1] }),
                    castShadow: false,
                });
                mesh.transform.rotation.y = -index * Math.PI / 2;
                this.scene.Add(mesh);
                this.meshes.push(mesh);
                this.facingArrows.push(mesh);
            }
        }
        const positions = visible ? this.FacingPositions(turn) : [];
        this.facingArrows.forEach((mesh, index) => {
            mesh.visible = Boolean(visible && positions[index]);
            if (!mesh.visible) return;
            const point = positions[index];
            mesh.transform.SetPosition(point.x, point.y, point.z);
            mesh.material.albedoColor = turn.active.stats.facing === index
                ? [1, 0.78, 0.25, 1] : [0.65, 0.81, 0.84, 1];
        });
    }
    FacingAtPoint(point, turn, camera, screen) {
        if (turn.phase !== 'face') return -1;
        const candidates = this.FacingPositions(turn).map((position, index) => {
            const projected = camera.Project(position, screen.Width, screen.Height);
            return { index, distance: projected.visible ? Math.hypot(projected.x - point.x, projected.y - point.y) : Infinity };
        }).filter(candidate => candidate.distance <= 14).sort((a, b) => a.distance - b.distance);
        return candidates[0]?.index ?? -1;
    }
    /** The tile under a screen point (its top or a visible side wall), or null. */
    Pick(point, camera, screen) {
        return this.PickAt(point, camera, screen)?.tile ?? null;
    }

    /**
     * What a screen point hits first along the camera ray: a unit in `pawns` (its body, not just
     * its feet) or a tile column (top or side wall). Returns `{ tile, pawn, distance }`, where a
     * unit hit gives the unit's tile, or null. This is what clicks and hovers use, so a click on a
     * tall unit or on the face of a raised terrace lands on what the player sees there.
     * @param {{x:number,y:number}} point Logical screen point.
     * @param {Object[]} [pawns] Units that can be clicked (alive, visible).
     */
    PickAt(point, camera, screen, pawns = []) {
        return this.PickAll(point, camera, screen, pawns)[0] ?? null;
    }

    /**
     * Everything a screen point's camera ray passes through, nearest first: units in `pawns` and
     * tile columns, each as `{ tile, pawn, distance }` (`pawn` is null for a bare tile).
     */
    PickAll(point, camera, screen, pawns = []) {
        const ray = camera.ScreenRay?.(point.x, point.y, screen.Width, screen.Height);
        if (!ray) {
            const tile = this.PickTop(point, camera, screen);
            const pawn = tile ? pawns.find(unit => unit.stats.col === tile.col && unit.stats.row === tile.row) ?? null : null;
            return tile ? [{ tile, pawn, distance: 0 }] : [];
        }
        const hits = [];
        const half = MapScale.tile / 2;
        for (const { tile } of this.tiles) {
            const top = this.World(tile);
            const distance = RayBox(ray, { x: top.x - half, y: ColumnFloor, z: top.z - half }, { x: top.x + half, y: top.y, z: top.z + half });
            if (distance !== null) hits.push({ tile, pawn: null, distance });
        }
        for (const pawn of pawns) {
            const tile = this.grid.Get(pawn.stats.col, pawn.stats.row);
            if (!tile) continue;
            const foot = this.World(tile), { half: r, height } = UnitHitBox;
            const distance = RayBox(ray, { x: foot.x - r, y: foot.y, z: foot.z - r }, { x: foot.x + r, y: foot.y + height, z: foot.z + r });
            // Ties go to the unit: standing on its tile, it is in front of that tile's top.
            if (distance !== null) hits.push({ tile, pawn, distance: distance - 1e-6 });
        }
        return hits.sort((a, b) => a.distance - b.distance);
    }

    /**
     * The pick a click means in the current mode: the nearest hit along the ray that `accept`
     * takes (so a unit standing in front of a reachable tile does not hide it), else the
     * accepted tile whose top centre is within `radius` screen pixels (a near miss on a small
     * tile still lands), else the plain nearest hit. `accept` gets `{ tile, pawn }`, where
     * `pawn` is the unit standing on that tile when there is one.
     */
    PickFor(point, camera, screen, pawns, accept, radius = 0) {
        const on = tile => pawns.find(unit => unit.stats.col === tile.col && unit.stats.row === tile.row) ?? null;
        const hits = this.PickAll(point, camera, screen, pawns).map(hit => ({ ...hit, pawn: hit.pawn ?? on(hit.tile) }));
        const direct = hits.find(hit => accept(hit));
        if (direct || radius <= 0) return direct ?? hits[0] ?? null;
        let best = null;
        for (const { tile } of this.tiles) {
            const candidate = { tile, pawn: on(tile), distance: Infinity };
            if (!accept(candidate)) continue;
            const world = this.World(tile);
            const centre = camera.Project(new Vector3D(world.x, world.y, world.z), screen.Width, screen.Height);
            if (centre.visible === false) continue;
            const gap = Math.hypot(centre.x - point.x, centre.y - point.y);
            if (gap <= radius && (!best || gap < best.gap)) best = { ...candidate, gap };
        }
        return best ?? hits[0] ?? null;
    }

    /** Top-face pick by projected corners (for cameras without `ScreenRay`). */
    PickTop(point, camera, screen) {
        const candidates = [];
        for (const { tile } of this.tiles) {
            const world = this.World(tile), half = (MapScale.tile - 0.045) / 2;
            const corners = [[-half, -half], [half, -half], [half, half], [-half, half]].map(([x, z]) => camera.Project(new Vector3D(world.x + x, world.y, world.z + z), screen.Width, screen.Height));
            let sign = 0, inside = true;
            for (let i = 0; i < 4; i++) {
                const a = corners[i], b = corners[(i + 1) % 4], cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
                if (cross !== 0) {
                    if (sign && Math.sign(cross) !== sign)
                        inside = false;
                    sign = Math.sign(cross);
                }
            }
            if (inside) {
                // Orthographic depth varies across the tile, including where tiles overlap.
                const [a, b, , d] = corners;
                const bx = b.x - a.x, by = b.y - a.y;
                const dx = d.x - a.x, dy = d.y - a.y;
                const determinant = bx * dy - by * dx;
                if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-6) continue;
                const x = point.x - a.x, y = point.y - a.y;
                const u = (x * dy - y * dx) / determinant;
                const v = (bx * y - by * x) / determinant;
                const depth = a.depth + u * (b.depth - a.depth) + v * (d.depth - a.depth);
                if (Math.abs(depth) <= 1) candidates.push({ tile, depth });
            }
        }
        return candidates.sort((a, b) => a.depth - b.depth)[0]?.tile ?? null;
    }
    OnDestroy() { for (const mesh of this.meshes)
        this.scene.Remove(mesh); super.OnDestroy(); }
}
