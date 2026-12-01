import { Input } from 'gameforgejs/core';
import { Touch } from 'gameforgejs/2d';
import { BattleRules, GetAbilityProfile } from '../data/BattleRules.js';
import { BasicAbilities, SkillTrees } from '../data/ClassSkills.js';
import { HeroUnit } from '../data/BattleRoster.js';
import { Inside } from './ItemCard.js';

/** Cells across the range grid; the caster stands in the middle. */
export const PatternSize = 9;
/** The foe every live preview is measured against (the battlefield's Ash Guard). */
export const TrainingFoe = Object.freeze({ name: 'Ash Guard', team: 'enemy', hp: 46, maxHp: 46, defense: 2 });
const PatternColors = Object.freeze({ caster: '#72d4b0', range: '#3f7fae', dead: '#2a3236', target: '#f9cb5b', area: '#e38a78', empty: '#1b2428' });
const Sides = Object.freeze([['FRONT', 2], ['SIDE', 1], ['BACK', 0]]);
const Flat = Object.freeze({ Get: () => ({ h: 0 }), CanSee: () => true });
/** Stats a passive skill may raise (its own top-level fields, e.g. `defense: 2`). */
const PassiveStats = Object.freeze([['attack', 'ATK'], ['magic', 'MAG'], ['defense', 'DEF'], ['speed', 'SPD'], ['maxHp', 'HP'], ['ap', 'AP'], ['mp', 'MP']]);

/** A passive skill's bonuses, e.g. `+2 DEF`. */
export function PassiveBonuses(skill) {
    return PassiveStats.filter(([key]) => typeof skill[key] === 'number' && skill[key]).map(([key, label]) => `+${skill[key]} ${label}`);
}

/**
 * The Grimoire's entries for a hero: the class's basic ability, then its skill tree, each with
 * its state (`known`, `learned`, `ready` to learn, `locked`).
 * @param {{ hero: Object, unlockedSkills: string[], skillPoints: number }} campaign
 */
export function GrimoireEntries(campaign) {
    const archetype = campaign.hero.archetype;
    const learned = new Set(campaign.unlockedSkills);
    const basicId = BasicAbilities[archetype] ?? 'strike';
    const basic = { id: basicId, name: GetAbilityProfile({}, basicId).name, kind: 'basic', description: 'Your calling\'s basic attack, always known.', requires: [], state: 'known' };
    return [basic, ...(SkillTrees[archetype] ?? []).map(skill => ({
        ...skill,
        state: learned.has(skill.id) ? 'learned'
            : skill.requires.every(id => learned.has(id)) ? (campaign.skillPoints > 0 ? 'ready' : 'locked-sp') : 'locked',
    }))];
}

/** Whether an ability targets allies (heal, shield, haste) rather than foes. */
export function SupportAbility(profile) {
    return Boolean(profile.heal || profile.shield || profile.haste);
}

/** Where the range grid's sample target stands: as close as `minRange` allows, at most 2 tiles. */
export function SampleDistance(profile) {
    return Math.max(profile.minRange ?? (SupportAbility(profile) && !profile.range ? 0 : 1), Math.min(profile.range ?? 1, 2));
}

/**
 * The range and area pattern of an ability on a 9x9 grid around its caster (the centre):
 * each cell is `caster`, `range` (targetable), `dead` (inside `minRange`), `target` (the sample
 * target, north of the caster), `area` (also hit around that target) or `empty`.
 * @returns {string[][]} Rows of cell kinds.
 */
export function AbilityPattern(profile, size = PatternSize) {
    const middle = Math.floor(size / 2), caster = { col: middle, row: middle };
    const target = { col: middle, row: middle - SampleDistance(profile) };
    const support = SupportAbility(profile);
    const cells = [];
    for (let row = 0; row < size; row++) {
        const line = [];
        for (let col = 0; col < size; col++) {
            const distance = Math.abs(col - middle) + Math.abs(row - middle);
            const straight = profile.shape !== 'line' || col === middle || row === middle;
            const reach = distance <= (profile.range ?? 1) && straight;
            const cell = { col, row };
            let kind = 'empty';
            if (reach && distance >= (profile.minRange ?? (support ? 0 : 1))) kind = 'range';
            else if (reach && distance > 0) kind = 'dead';
            if (profile.splash && (col !== target.col || row !== target.row) && BattleRules.InSplash(Flat, caster, target, cell, profile)) kind = 'area';
            if (profile.healSplash && distance > 0 && Math.abs(col - target.col) + Math.abs(row - target.row) === 1) kind = 'area';
            if (col === target.col && row === target.row) kind = 'target';
            if (col === middle && row === middle) kind = target.row === middle ? 'target' : 'caster';
            line.push(kind);
        }
        cells.push(line);
    }
    return cells;
}

/** Effect labels of a profile (stun, burn, slow…), in a fixed order. */
export function AbilityEffects(profile) {
    const effects = [];
    if (profile.stun) effects.push('Stun');
    if (profile.knockback) effects.push('Knockback');
    if (profile.burn) effects.push(`Burn ${profile.burn}`);
    if (profile.poison) effects.push(`Poison ${profile.poison}`);
    if (profile.slow) effects.push(`Slow ${profile.slow}`);
    if (profile.expose) effects.push('Expose');
    if (profile.pierce) effects.push(`Pierce ${Math.round(profile.pierce * 100)}%`);
    if (profile.backBonus) effects.push(`Back +${Math.round(profile.backBonus * 100)}%`);
    if (profile.cleanse) effects.push('Cleanse');
    if (profile.healSplash) effects.push('Heals adjacent allies');
    return effects;
}

/**
 * The stat chips of an ability: AP, casts per turn, cooldown, range, height, line of sight and
 * area. `[label, value]` pairs.
 */
export function GrimoireStats(profile) {
    const shape = profile.shape === 'circle' ? `Circle r${profile.radius ?? 1}` : profile.shape === 'line' ? 'Line' : profile.shape === 'cone' ? 'Cone'
        : profile.splash ? 'Adjacent' : profile.healSplash ? 'Adjacent allies' : 'Single';
    const min = profile.minRange ?? (SupportAbility(profile) && !profile.range ? 0 : 1);
    return [
        ['AP', `${profile.ap ?? 0}`],
        ['CASTS / TURN', profile.perTurn ? `${profile.perTurn}` : 'While AP lasts'],
        ['COOLDOWN', profile.cooldown ? `${profile.cooldown} turn${profile.cooldown > 1 ? 's' : ''}` : 'None'],
        ['RANGE', (profile.range ?? 0) === 0 ? 'Self' : min === profile.range ? `${profile.range}` : `${min}–${profile.range}`],
        ['HEIGHT', `±${profile.height ?? 0}`],
        ['SIGHT', profile.requiresLos === false ? 'Arcs over cover' : 'Clear line'],
        ['AREA', profile.splash ? `${shape} · ${Math.round(profile.splash * 100)}%` : shape],
        ['POWER', profile.power ? `${profile.power}× ${profile.magic ? 'MAG' : 'ATK'}` : SupportAbility(profile) ? 'Support' : '—'],
    ];
}

/**
 * Live preview of an ability cast by `hero` (battle stats) at `foe`, with the exact battle rules
 * (`BattleRules.Preview`) on flat ground at the sample distance: damage and hit chance from the
 * front, side and back, the splash each nearby foe takes, or the heal / shield / haste given.
 */
export function GrimoirePreview(hero, ability, foe = TrainingFoe) {
    const profile = GetAbilityProfile(hero, ability);
    const distance = Math.max(1, SampleDistance(profile));
    const caster = { ...hero, col: 4, row: 4, team: 'ally' };
    if (SupportAbility(profile)) {
        const ally = { ...hero, col: 4, row: 4 - distance, hp: 1, maxHp: 999, team: 'ally' };
        const result = BattleRules.Preview(Flat, caster, ally, ability);
        return { support: true, heal: profile.heal ? BattleRules.HealAmount(caster, profile) : 0, shield: result.shield ?? 0, haste: result.haste ?? 0 };
    }
    const sides = Sides.map(([side, facing]) => {
        const preview = BattleRules.Preview(Flat, caster, { ...foe, col: 4, row: 4 - distance, facing }, ability);
        return { side, damage: preview.damage, chance: preview.chance, raw: preview.rawDamage ?? preview.damage };
    });
    return {
        support: false, sides,
        splash: profile.splash ? Math.max(1, Math.floor(sides[0].raw * profile.splash)) : 0,
        dot: (profile.burn ? profile.burn * 4 : 0) + (profile.poison ? profile.poison * 3 : 0),
    };
}

/**
 * Grimoire rectangles: the skill list (left on wide panels, on top on narrow ones), the detail
 * column, its stat chips, the 9x9 range grid and the learn button.
 */
export function GrimoireLayout(x, y, width, count) {
    const wide = width >= 600;
    const listWidth = wide ? 250 : width - 24, rowHeight = wide ? 30 : 26;
    const rows = Array.from({ length: count }, (_, index) => ({ x: x + 12, y: y + 44 + index * (rowHeight + 2), width: listWidth, height: rowHeight }));
    const listBottom = y + 44 + count * (rowHeight + 2);
    const detail = wide ? { x: x + listWidth + 26, y: y + 40, width: width - listWidth - 38 } : { x: x + 12, y: listBottom + 10, width: width - 24 };
    const chipWidth = (detail.width - 6) / 2;
    const chips = Array.from({ length: 8 }, (_, index) => ({ x: detail.x + (index % 2) * (chipWidth + 6), y: detail.y + 50 + Math.floor(index / 2) * 24, width: chipWidth, height: 21 }));
    const cell = Math.max(10, Math.min(15, Math.floor((detail.width * (wide ? 0.42 : 0.5)) / PatternSize)));
    const grid = { x: detail.x, y: detail.y + 152, cell, size: cell * PatternSize };
    const preview = { x: grid.x + grid.size + 12, y: grid.y, width: detail.x + detail.width - (grid.x + grid.size + 12) };
    const learn = { x: detail.x, y: grid.y + grid.size + 30, width: detail.width, height: 28 };
    return { wide, rows, detail, chips, grid, preview, learn, height: Math.max(listBottom, learn.y + learn.height) + 12 - y };
}

/**
 * Grimoire [K]: every ability of the hero's calling with its range and area grid, AP cost, casts
 * per turn, cooldown and a live damage preview from the hero's current stats (gear and
 * attributes included). Arrows pick an entry; Enter (or LEARN) unlocks it with a skill point.
 */
export class GrimoirePanel {
    constructor(hud) {
        this.hud = hud;
        this.layout = null;
        this.learn = hud.Button('LEARN', () => hud.ActivateSkillTreeSelection());
    }

    Entries() { return GrimoireEntries(this.hud.level.campaign); }

    Height(width) { return GrimoireLayout(0, 0, width, this.Entries().length).height; }

    Draw(x, y, width) {
        const hud = this.hud, { level: l, frame: f, screen: s } = hud, c = s.Context, campaign = l.campaign;
        const entries = this.Entries();
        const layout = this.layout = GrimoireLayout(x, y, width, entries.length);
        hud.skillTreeSelection = Math.max(0, Math.min(hud.skillTreeSelection ?? 0, entries.length - 1));
        this.HandlePointer(layout);
        f.Text(`${campaign.hero.className} · ${campaign.skillPoints} SP`, x + width - 52, y + 23, { size: 11, align: 'right', color: f.theme.gold });

        entries.forEach((entry, index) => {
            const rect = layout.rows[index], selected = index === hud.skillTreeSelection;
            const profile = entry.kind === 'passive' ? null : GetAbilityProfile({}, entry.id);
            c.save();
            c.fillStyle = selected ? 'rgba(249, 203, 91, 0.16)' : 'rgba(18, 26, 30, 0.6)';
            c.fillRect(rect.x, rect.y, rect.width, rect.height);
            c.strokeStyle = selected ? '#f9cb5b' : entry.state === 'learned' || entry.state === 'known' ? '#80c6a0' : '#4a5559';
            c.lineWidth = selected ? 2 : 1;
            c.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
            c.restore();
            const status = { known: 'BASIC', learned: 'LEARNED', ready: 'UNLOCK', 'locked-sp': 'NEED 1 SP', locked: 'LOCKED' }[entry.state];
            f.Text(entry.name, rect.x + 8, rect.y + rect.height * 0.62, { size: 10, weight: 700, maxWidth: rect.width - 110 });
            f.Text(`${profile ? `${profile.ap} AP` : 'PASSIVE'} · ${status}`, rect.x + rect.width - 8, rect.y + rect.height * 0.62, {
                size: 8, align: 'right', color: entry.state === 'ready' ? f.theme.gold : f.theme.muted,
            });
        });
        const entry = entries[hud.skillTreeSelection];
        if (entry) this.DrawDetail(entry, layout);
    }

    /** A click or tap on a row selects that entry. */
    HandlePointer(layout) {
        const input = Input.instance, mouse = input?.mouse;
        if (!mouse) return;
        const touch = input.touch?.GetStartedTouches?.()?.[0];
        if (!mouse.buttonsDown?.[0] && !touch) return;
        const point = touch ? Touch.ToScreen(touch.startPosition, this.hud.screen) : Touch.ToScreen(mouse.position, this.hud.screen);
        const index = layout.rows.findIndex(rect => Inside(point, rect));
        if (index >= 0) this.hud.skillTreeSelection = index;
    }

    DrawDetail(entry, layout) {
        const hud = this.hud, { level: l, frame: f, screen: s } = hud, c = s.Context, campaign = l.campaign, d = layout.detail;
        f.Text(entry.name.toUpperCase(), d.x, d.y + 14, { size: 13, weight: 700, color: f.theme.gold, maxWidth: d.width });
        f.Text(entry.description || '', d.x, d.y + 32, { size: 9, maxWidth: d.width });
        const requirement = entry.requires.map(id => SkillTrees[campaign.hero.archetype]?.find(node => node.id === id)?.name ?? id).join(', ');
        if (requirement) f.Text(`Requires: ${requirement}`, d.x, d.y + 44, { size: 8, color: f.theme.muted, maxWidth: d.width });

        if (entry.kind === 'passive') {
            const bonuses = PassiveBonuses(entry).join(' · ');
            f.Text(bonuses ? `Passive bonus: ${bonuses}` : 'Passive: always active once learned.', d.x, d.y + 66, { size: 10, maxWidth: d.width });
        }
        else {
            const profile = GetAbilityProfile({}, entry.id);
            GrimoireStats(profile).forEach(([label, value], index) => {
                const chip = layout.chips[index];
                c.save();
                c.fillStyle = 'rgba(18, 26, 30, 0.75)';
                c.fillRect(chip.x, chip.y, chip.width, chip.height);
                c.restore();
                f.Text(label, chip.x + 6, chip.y + 14, { size: 8, color: f.theme.muted });
                f.Text(value, chip.x + chip.width - 6, chip.y + 14, { size: 9, weight: 700, align: 'right', maxWidth: chip.width - 70 });
            });
            this.DrawPattern(profile, layout.grid);
            this.DrawPreview(entry, profile, layout.preview);
        }
        const item = this.learn;
        item.label = entry.state === 'ready' ? `LEARN ${entry.name.toUpperCase()} · 1 SP` : entry.state === 'learned' || entry.state === 'known' ? 'KNOWN' : entry.state === 'locked-sp' ? 'NEED 1 SP' : 'LOCKED';
        hud.Place(item, layout.learn.x, layout.learn.y, layout.learn.width, layout.learn.height, entry.state === 'ready', true);
        if (entry.state !== 'ready')
            f.Text(item.label, layout.learn.x + layout.learn.width / 2, layout.learn.y + 18, { size: 10, align: 'center', color: f.theme.muted });
    }

    DrawPattern(profile, grid) {
        const { frame: f, screen: s } = this.hud, c = s.Context;
        const cells = AbilityPattern(profile);
        c.save();
        cells.forEach((line, row) => line.forEach((kind, col) => {
            c.fillStyle = PatternColors[kind];
            c.fillRect(grid.x + col * grid.cell + 1, grid.y + row * grid.cell + 1, grid.cell - 2, grid.cell - 2);
        }));
        c.restore();
        const legend = [['caster', 'You'], ['range', 'Range'], ['target', 'Target'], ['area', 'Area'], ['dead', 'Too close']];
        legend.forEach(([kind, label], index) => {
            const lx = grid.x + index * (grid.size / legend.length), ly = grid.y + grid.size + 6;
            c.save();
            c.fillStyle = PatternColors[kind];
            c.fillRect(lx, ly, 7, 7);
            c.restore();
            f.Text(label, lx + 9, ly + 7, { size: 7, color: f.theme.muted, maxWidth: grid.size / legend.length - 10 });
        });
    }

    DrawPreview(entry, profile, rect) {
        const { level: l, frame: f } = this.hud;
        const hero = HeroUnit(l.campaign);
        const result = GrimoirePreview(hero, entry.id);
        f.Text('LIVE PREVIEW', rect.x, rect.y + 10, { size: 9, weight: 700, color: f.theme.gold });
        f.Text(SupportAbility(profile) ? 'Your current MAG' : `vs ${TrainingFoe.name} · DEF ${TrainingFoe.defense}`, rect.x, rect.y + 24, { size: 8, color: f.theme.muted, maxWidth: rect.width });
        const lines = result.support
            ? [result.heal ? `Heals ${result.heal} HP` : null, result.shield ? `Shield ${result.shield}` : null, result.haste ? `Haste ${result.haste} turns` : null]
            : [
                ...result.sides.map(side => `${side.side}: ${side.damage} dmg · ${side.chance}%`),
                result.splash ? `Area: ${result.splash} each` : null,
                result.dot ? `Over time: +${result.dot}` : null,
            ];
        const effects = AbilityEffects(profile);
        if (effects.length) lines.push(effects.join(' · '));
        lines.filter(Boolean).forEach((line, index) => f.Text(line, rect.x, rect.y + 42 + index * 15, { size: 9, maxWidth: rect.width }));
    }
}
