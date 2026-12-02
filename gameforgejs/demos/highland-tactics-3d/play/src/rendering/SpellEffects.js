import { MapScale } from '../data/BattleRules.js';

/**
 * Battle spell effects, drawn over the 3D battlefield in screen space. The turn system only
 * records what happened (`turn.effects`: a `cast` when an ability starts, an `impact` when it
 * lands); this module turns those events into projectiles, slash arcs, healing pillars, auras
 * and area rings, plus the camera shake and hit-stop of a heavy blow. Nothing here changes the
 * battle, so offline, server-checked and replayed battles look the same.
 */

/** Seconds between `Attack` and `ResolveAttack` (the turn system's resolve delay): the flight time. */
export const CastTime = 0.35;

/** Effect palettes: core, glow and spark colours per style. */
export const EffectColors = Object.freeze({
    slash: { core: '#ffffff', glow: '#ffd9a0', spark: '#ffe7b8' },
    bash: { core: '#fff4dc', glow: '#ff9a5c', spark: '#ffc98a' },
    arrow: { core: '#fff6d6', glow: '#d9c48a', spark: '#f3e3b0' },
    venom: { core: '#e6ffd0', glow: '#7fd85a', spark: '#b6f08e' },
    arcane: { core: '#f1e6ff', glow: '#a77bff', spark: '#d2b8ff' },
    fire: { core: '#fff1c4', glow: '#ff7a2e', spark: '#ffbe5c' },
    frost: { core: '#effbff', glow: '#7cc8ff', spark: '#c4ecff' },
    holy: { core: '#fffbe8', glow: '#ffd76a', spark: '#fff2b8' },
    heal: { core: '#fbfff0', glow: '#7ee8b0', spark: '#e9f7a8' },
    ward: { core: '#eaf6ff', glow: '#84caff', spark: '#c9e7ff' },
    haste: { core: '#fffbe6', glow: '#f5dc82', spark: '#fff0b0' },
    poison: { core: '#e6ffd0', glow: '#7fd85a', spark: '#b6f08e' },
    burn: { core: '#fff1c4', glow: '#ff7a2e', spark: '#ffbe5c' },
    miss: { core: '#e4e8ea', glow: '#9aa6ab', spark: '#c8d0d3' },
});

/**
 * The look of an ability, from its profile (and the caster's calling): supports (heal, ward,
 * haste), spells (fire, frost, holy for a cleric, arcane), shots (venom, arrow) and melee (bash
 * when it stuns or pushes, slash otherwise).
 */
export function EffectStyle(profile = {}, archetype = null) {
    if (profile.heal) return 'heal';
    if (profile.shield) return 'ward';
    if (profile.haste) return 'haste';
    if (profile.magic) return profile.burn ? 'fire' : profile.slow ? 'frost' : profile.poison ? 'venom' : archetype === 'cleric' ? 'holy' : 'arcane';
    if ((profile.range ?? 1) > 1) return profile.poison ? 'venom' : 'arrow';
    return profile.stun || profile.knockback ? 'bash' : 'slash';
}

/** How a style travels: a projectile flies from caster to target; the rest happen in place. */
export const Projectiles = new Set(['arrow', 'venom', 'arcane', 'fire', 'frost', 'holy']);

/** Floating combat text: colour, size and whether it pops, from the feedback line. */
export function FloatingTextStyle(feedback) {
    const text = String(feedback.text ?? '');
    if (text === 'MISS') return { color: '#c9d1d4', size: 13, pop: false };
    if (text.startsWith('+')) return { color: '#8ff0b8', size: 15, pop: true };
    if (feedback.heavy) return { color: '#ffd166', size: 20, pop: true };
    if (feedback.effect === 'poison') return { color: '#a8e67f', size: 14, pop: true };
    if (/BURN/.test(text)) return { color: '#ffa24c', size: 14, pop: true };
    if (feedback.effect === 'magic') return { color: '#d4b8ff', size: 15, pop: true };
    if (text.startsWith('-')) return { color: '#ffffff', size: 15, pop: true };
    if (feedback.effect === 'shield') return { color: '#9fd6ff', size: 13, pop: false };
    return { color: '#f5dc82', size: 13, pop: false };
}

const Ease = t => 1 - (1 - t) ** 3;

export class SpellEffects {
    constructor() {
        this.items = [];
        this.shake = 0;
        this.hitStop = 0;
        this.time = 0;
        this.seed = 1;
    }

    Random() {
        this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
        return this.seed / 4294967296;
    }

    /** Takes the turn system's new events (it keeps none after this). */
    Take(turn) {
        const events = turn?.effects;
        if (!events?.length) return;
        for (const event of events.splice(0)) {
            const style = event.status ?? EffectStyle(event.profile, event.source?.stats?.archetype);
            if (event.kind === 'cast') this.Cast({ ...event, style });
            else if (event.kind === 'impact') this.Impact({
                ...event, style,
                // The splash's ground ring (circles; a line splash shows on each pawn it hits).
                area: event.splash && event.profile?.shape === 'circle' ? { radius: event.profile.radius ?? 1 } : null,
            });
        }
    }

    Cast({ source, target, style }) {
        if (!source?.travel) return;
        if (Projectiles.has(style) && target?.travel && target !== source)
            this.items.push({ type: 'projectile', style, from: source, to: target, age: 0, life: CastTime, trail: [] });
        else
            this.items.push({ type: 'charge', style, at: source, age: 0, life: CastTime });
    }

    Impact({ pawn, style, heavy = false, miss = false, area = null }) {
        if (!pawn?.travel) return;
        const kind = miss ? 'miss' : style;
        if (kind === 'heal') this.items.push({ type: 'pillar', style: kind, at: pawn, age: 0, life: 1.1 });
        else if (kind === 'ward' || kind === 'haste') this.items.push({ type: 'aura', style: kind, at: pawn, age: 0, life: 1.2 });
        else if (kind === 'slash' || kind === 'bash') this.items.push({ type: 'slash', style: kind, at: pawn, age: 0, life: 0.32, angle: this.Random() * Math.PI });
        else this.items.push({ type: 'burst', style: kind, at: pawn, age: 0, life: kind === 'miss' ? 0.35 : 0.5 });
        if (area) this.items.push({ type: 'ring', style: kind, at: pawn, radius: area.radius ?? 1, age: 0, life: 0.7 });
        if (kind !== 'miss') this.Sparks(pawn, kind, kind === 'heal' ? 10 : heavy ? 16 : 9, kind === 'heal' || kind === 'haste');
        if (heavy) {
            this.shake = Math.max(this.shake, 0.28);
            this.hitStop = Math.max(this.hitStop, 0.08);
        }
    }

    /** Sparks: screen-space bits flying out of (or rising from) a pawn. */
    Sparks(pawn, style, count, rising) {
        for (let index = 0; index < count; index++) {
            const angle = this.Random() * Math.PI * 2, speed = 40 + this.Random() * 90;
            this.items.push({
                type: 'spark', style, at: pawn, age: 0, life: 0.45 + this.Random() * 0.4,
                x: rising ? (this.Random() - 0.5) * 30 : 0, y: rising ? this.Random() * 8 : 0,
                vx: rising ? (this.Random() - 0.5) * 14 : Math.cos(angle) * speed,
                vy: rising ? -(30 + this.Random() * 50) : Math.sin(angle) * speed - 30,
                gravity: rising ? -10 : 160, size: 1.5 + this.Random() * 2,
            });
        }
    }

    /** Advances effects; returns the time scale for the battle (hit-stop freezes it briefly). */
    Update(dt) {
        this.time += dt;
        this.shake = Math.max(0, this.shake - dt);
        const frozen = this.hitStop > 0;
        this.hitStop = Math.max(0, this.hitStop - dt);
        for (const item of this.items) {
            item.age += dt;
            if (item.type === 'spark') {
                item.vy += item.gravity * dt;
                item.x += item.vx * dt;
                item.y += item.vy * dt;
            }
        }
        this.items = this.items.filter(item => item.age < item.life);
        return frozen ? 0.1 : 1;
    }

    /** A small camera offset (world units) while a heavy blow shakes the screen. */
    ShakeOffset() {
        if (!this.shake) return { x: 0, z: 0 };
        const strength = this.shake * 0.35;
        return { x: Math.sin(this.time * 91) * strength, z: Math.cos(this.time * 77) * strength };
    }

    get Active() { return this.items.length > 0; }

    /**
     * Draws every effect. `project(x, y, z)` maps a world point to `{ x, y, visible }` on screen.
     */
    Draw(context, project) {
        if (!this.items.length) return;
        const at = (pawn, lift = 0.7) => {
            const p = pawn.travel.position;
            return project(p.x, p.y + lift, p.z);
        };
        context.save();
        // Rings and pillars first (under the sparks), all with additive light.
        context.globalCompositeOperation = 'lighter';
        for (const item of this.items) {
            const colors = EffectColors[item.style] ?? EffectColors.slash, t = item.age / item.life;
            if (item.type === 'ring') this.DrawRing(context, project, item, colors, t);
            else if (item.type === 'pillar') this.DrawPillar(context, at(item.at, 0), at(item.at, 2.4), colors, t);
            else if (item.type === 'aura') this.DrawAura(context, project, item, colors, t);
        }
        for (const item of this.items) {
            const colors = EffectColors[item.style] ?? EffectColors.slash, t = item.age / item.life;
            if (item.type === 'projectile') this.DrawProjectile(context, item, at(item.from), at(item.to), colors, t);
            else if (item.type === 'charge') this.DrawCharge(context, at(item.at, 0.9), colors, t);
            else if (item.type === 'slash') this.DrawSlash(context, at(item.at), item, colors, t);
            else if (item.type === 'burst') this.DrawBurst(context, at(item.at), item, colors, t);
            else if (item.type === 'spark') {
                const p = at(item.at);
                if (!p.visible) continue;
                context.globalAlpha = Math.max(0, 1 - t);
                context.fillStyle = colors.spark;
                context.beginPath();
                context.arc(p.x + item.x, p.y + item.y, item.size * (1 - t * 0.5), 0, Math.PI * 2);
                context.fill();
            }
        }
        context.restore();
    }

    Glow(context, x, y, radius, color, alpha = 1) {
        const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
        gradient.addColorStop(0, color);
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        context.globalAlpha = alpha;
        context.fillStyle = gradient;
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fill();
    }

    DrawProjectile(context, item, from, to, colors, t) {
        if (!from.visible && !to.visible) return;
        const k = Ease(t), arc = item.style === 'arrow' || item.style === 'venom' ? 26 : 12;
        const x = from.x + (to.x - from.x) * k, y = from.y + (to.y - from.y) * k - Math.sin(Math.PI * k) * arc;
        item.trail.push({ x, y });
        if (item.trail.length > 9) item.trail.shift();
        // Trail: a fading streak behind the head.
        context.lineCap = 'round';
        for (let index = 1; index < item.trail.length; index++) {
            const a = item.trail[index - 1], b = item.trail[index], f = index / item.trail.length;
            context.globalAlpha = f * 0.8;
            context.strokeStyle = colors.glow;
            context.lineWidth = (item.style === 'arrow' || item.style === 'venom' ? 2 : 6) * f;
            context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
        }
        if (item.style === 'arrow' || item.style === 'venom') {
            const last = item.trail.at(-2) ?? from, angle = Math.atan2(y - last.y, x - last.x);
            context.globalAlpha = 1;
            context.strokeStyle = colors.core;
            context.lineWidth = 2;
            context.beginPath(); context.moveTo(x - Math.cos(angle) * 12, y - Math.sin(angle) * 12); context.lineTo(x, y); context.stroke();
            this.Glow(context, x, y, 7, colors.glow, 0.8);
        }
        else {
            this.Glow(context, x, y, 16, colors.glow, 0.9);
            this.Glow(context, x, y, 6, colors.core, 1);
        }
    }

    DrawCharge(context, p, colors, t) {
        if (!p.visible) return;
        // Gathering light at the caster's hands.
        const radius = 6 + Math.sin(t * Math.PI) * 14;
        this.Glow(context, p.x, p.y, radius, colors.glow, 0.85 * Math.sin(t * Math.PI));
    }

    DrawSlash(context, p, item, colors, t) {
        if (!p.visible) return;
        const sweep = Ease(Math.min(1, t * 1.6)), radius = item.style === 'bash' ? 26 : 30;
        const start = item.angle - 1.3, end = start + 2.6 * sweep;
        context.globalAlpha = 1 - t;
        context.lineCap = 'round';
        context.strokeStyle = colors.glow;
        context.lineWidth = item.style === 'bash' ? 10 : 7;
        context.beginPath(); context.arc(p.x, p.y, radius, start, end); context.stroke();
        context.strokeStyle = colors.core;
        context.lineWidth = 2.5;
        context.beginPath(); context.arc(p.x, p.y, radius, Math.max(start, end - 1.2), end); context.stroke();
        if (item.style === 'bash') this.Glow(context, p.x, p.y, 34 * (0.5 + t), colors.glow, 0.6 * (1 - t));
    }

    DrawBurst(context, p, item, colors, t) {
        if (!p.visible) return;
        const k = Ease(t);
        this.Glow(context, p.x, p.y, 10 + k * 26, colors.glow, 0.9 * (1 - t));
        context.globalAlpha = 1 - t;
        context.strokeStyle = colors.core;
        context.lineWidth = 2;
        context.beginPath(); context.arc(p.x, p.y, 6 + k * 24, 0, Math.PI * 2); context.stroke();
    }

    /** A ground circle (projected, so it lies flat on the battlefield) growing to the splash radius. */
    DrawRing(context, project, item, colors, t) {
        const p = item.at.travel.position, radius = (item.radius + 0.5) * MapScale.tile * Ease(Math.min(1, t * 1.8));
        const points = [];
        for (let index = 0; index <= 32; index++) {
            const angle = index / 32 * Math.PI * 2;
            const point = project(p.x + Math.cos(angle) * radius, p.y + 0.05, p.z + Math.sin(angle) * radius);
            if (!point.visible) return;
            points.push(point);
        }
        context.globalAlpha = 0.9 * (1 - t);
        context.strokeStyle = colors.glow;
        context.lineWidth = 4;
        context.beginPath();
        points.forEach((point, index) => index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y));
        context.stroke();
        context.globalAlpha = 0.18 * (1 - t);
        context.fillStyle = colors.glow;
        context.fill();
    }

    /** A column of light: bright core, soft edges, fading as it rises. */
    DrawPillar(context, base, top, colors, t) {
        if (!base.visible) return;
        const width = 22 * (t < 0.2 ? Ease(t / 0.2) : 1 - (t - 0.2) * 0.6), alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
        const gradient = context.createLinearGradient(base.x - width, 0, base.x + width, 0);
        gradient.addColorStop(0, 'rgba(0,0,0,0)');
        gradient.addColorStop(0.5, colors.glow);
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        context.globalAlpha = 0.75 * alpha;
        context.fillStyle = gradient;
        context.fillRect(base.x - width, top.y, width * 2, base.y - top.y);
        this.Glow(context, base.x, base.y, 30, colors.core, 0.6 * alpha);
    }

    /** Ward and haste: two rings circling the pawn, one rising. */
    DrawAura(context, project, item, colors, t) {
        const p = item.at.travel.position;
        for (let ring = 0; ring < 2; ring++) {
            const lift = 0.1 + (ring ? Ease(t) * 1.4 : 0.6 + Math.sin(t * Math.PI * 2) * 0.1);
            const radius = 0.55 * MapScale.tile * (ring ? 1 - t * 0.4 : 1);
            const points = [];
            for (let index = 0; index <= 24; index++) {
                const angle = index / 24 * Math.PI * 2 + t * (item.style === 'haste' ? 8 : 2);
                const point = project(p.x + Math.cos(angle) * radius, p.y + lift, p.z + Math.sin(angle) * radius);
                if (!point.visible) return;
                points.push(point);
            }
            context.globalAlpha = (ring ? 0.8 : 0.6) * (1 - t);
            context.strokeStyle = ring ? colors.core : colors.glow;
            context.lineWidth = ring ? 2 : 4;
            context.beginPath();
            points.forEach((point, index) => index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y));
            context.stroke();
        }
    }
}
