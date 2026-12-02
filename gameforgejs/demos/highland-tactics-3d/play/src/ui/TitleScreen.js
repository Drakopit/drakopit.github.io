import { Input } from 'gameforgejs/core';
import { Rectangle, TextBox, Touch } from 'gameforgejs/2d';
import { Archetypes } from '../data/HighlandCampaign.js';
import { News, NewsSite, PatchNotes } from '../data/News.js';
import { Zones } from '../data/WorldMaps.js';
import { NativeKeyboard } from './NetworkPanel.js';

export const PoweredBy = 'Powered by GameForgeJS & LostDreams';

/**
 * Where the title screen puts its pieces. Wide screens: the logo and news on the left, the
 * sign-in / character panel on the right. Narrow ones: the logo on top and the panel centred
 * (no news column).
 */
export function TitleLayout(width, height, panelHeight) {
    const wide = width >= 900 && height >= 560;
    if (wide) {
        const panelWidth = 470, panelX = width - panelWidth - 48;
        const logo = { x: 56, y: 96, size: Math.min(64, Math.round(width / 18)) };
        const newsY = logo.y + logo.size + 78;
        return {
            wide, logo,
            panel: { x: panelX, y: Math.max(40, (height - panelHeight) / 2 - 10), width: panelWidth },
            news: { x: 48, y: newsY, width: Math.min(440, panelX - 96), height: Math.min(340, Math.max(0, height - newsY - 64)) },
        };
    }
    const panelWidth = Math.min(500, width - 28);
    const logo = { x: width / 2, y: 52, size: width < 420 ? 30 : 38, centred: true };
    return {
        wide, logo,
        panel: { x: (width - panelWidth) / 2, y: Math.max(logo.y + 44, (height - panelHeight - 30) / 2 + 22), width: panelWidth },
        news: null,
    };
}

/** A tiny deterministic random sequence (the backdrop looks the same every frame and run). */
function Seeded(seed) {
    let value = seed >>> 0;
    return () => {
        value = (value * 1664525 + 1013904223) >>> 0;
        return value / 4294967296;
    };
}

const Stars = (() => {
    const random = Seeded(7);
    return Array.from({ length: 90 }, () => ({ x: random(), y: random() * 0.5, size: 0.5 + random() * 1.3, phase: random() * Math.PI * 2 }));
})();

/** Ridge heights (0-1 across the width) for one mountain layer. */
function Ridge(seed, count, roughness) {
    const random = Seeded(seed);
    return Array.from({ length: count + 1 }, (_, index) => {
        const wave = Math.sin(index / count * Math.PI * (2 + seed % 3)) * 0.35;
        return 0.5 + wave * roughness + (random() - 0.5) * roughness;
    });
}

const Ridges = [
    { points: Ridge(11, 18, 0.9), base: 0.56, height: 0.2, color: '#26384a' },
    { points: Ridge(23, 26, 0.7), base: 0.66, height: 0.16, color: '#1b2a39' },
    { points: Ridge(37, 34, 0.55), base: 0.78, height: 0.12, color: '#111c27' },
];

function DrawRidge(context, width, height, ridge) {
    const { points, base, height: rise, color } = ridge;
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(0, height);
    points.forEach((value, index) => context.lineTo(index / (points.length - 1) * width, height * (base - value * rise)));
    context.lineTo(width, height);
    context.closePath();
    context.fill();
}

/** A keep on the far ridge, with lit windows. */
function DrawKeep(context, width, height, time) {
    const scale = Math.min(width, height * 1.6) / 1000;
    const x = width * 0.55, ground = height * (Ridges[0].base - 0.62 * Ridges[0].height);
    context.save();
    context.translate(x, ground);
    context.scale(scale, scale);
    context.fillStyle = '#1f3142';
    const blocks = [[-70, -60, 140, 60], [-95, -105, 38, 105], [57, -120, 40, 120], [-22, -150, 44, 90]];
    for (const [bx, by, bw, bh] of blocks) {
        context.fillRect(bx, by, bw, bh);
        for (let cx = bx; cx < bx + bw - 4; cx += 10) context.fillRect(cx, by - 8, 6, 8);
    }
    context.beginPath();
    context.moveTo(-26, -150); context.lineTo(0, -196); context.lineTo(26, -150);
    context.fill();
    const flicker = 0.75 + Math.sin(time * 3.1) * 0.12 + Math.sin(time * 7.3) * 0.06;
    context.fillStyle = `rgba(255, 196, 110, ${flicker})`;
    for (const [wx, wy] of [[-84, -80], [68, -92], [-6, -122], [-40, -34], [30, -34]]) context.fillRect(wx, wy, 5, 9);
    context.restore();
}

/**
 * The title screen's backdrop: a dusk sky, stars, three mountain ridges, a keep and drifting mist.
 * It covers the whole screen, so no game world or HUD shows behind the title.
 */
export function DrawTitleBackdrop(context, width, height, time = 0) {
    context.save();
    const sky = context.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#070e17');
    sky.addColorStop(0.42, '#16263a');
    sky.addColorStop(0.62, '#4a3a3d');
    sky.addColorStop(0.75, '#8a5a3c');
    sky.addColorStop(1, '#0c141c');
    context.fillStyle = sky;
    context.fillRect(0, 0, width, height);
    for (const star of Stars) {
        const alpha = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(time * 1.3 + star.phase));
        context.fillStyle = `rgba(232, 238, 255, ${alpha})`;
        context.fillRect(star.x * width, star.y * height, star.size, star.size);
    }
    const moon = context.createRadialGradient(width * 0.82, height * 0.2, 4, width * 0.82, height * 0.2, height * 0.22);
    moon.addColorStop(0, 'rgba(255, 236, 196, .95)');
    moon.addColorStop(0.08, 'rgba(255, 226, 170, .55)');
    moon.addColorStop(1, 'rgba(255, 200, 140, 0)');
    context.fillStyle = moon;
    context.fillRect(0, 0, width, height);
    DrawRidge(context, width, height, Ridges[0]);
    DrawKeep(context, width, height, time);
    for (const [index, ridge] of Ridges.slice(1).entries()) {
        const mist = context.createLinearGradient(0, height * (ridge.base - ridge.height - 0.04), 0, height * ridge.base);
        mist.addColorStop(0, 'rgba(160, 176, 196, 0)');
        mist.addColorStop(1, `rgba(150, 170, 192, ${0.14 - index * 0.04})`);
        context.fillStyle = mist;
        context.fillRect(0, 0, width, height);
        DrawRidge(context, width, height, ridge);
    }
    // Mist banks drift slowly across the valley.
    for (let index = 0; index < 5; index++) {
        const span = width * 1.6, x = ((time * (8 + index * 3) + index * span / 5) % span) - width * 0.3;
        const y = height * (0.7 + index * 0.05);
        const bank = context.createRadialGradient(x, y, 10, x, y, width * 0.28);
        bank.addColorStop(0, 'rgba(190, 205, 220, .09)');
        bank.addColorStop(1, 'rgba(190, 205, 220, 0)');
        context.fillStyle = bank;
        context.fillRect(0, 0, width, height);
    }
    const vignette = context.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.3, width / 2, height / 2, Math.max(width, height) * 0.75);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,.55)');
    context.fillStyle = vignette;
    context.fillRect(0, 0, width, height);
    context.restore();
}

/** HIGHLAND / TACTICS, in gold, with the tagline. */
export function DrawLogo(context, logo) {
    const { x, y, size, centred } = logo;
    context.save();
    context.textAlign = centred ? 'center' : 'left';
    context.textBaseline = 'alphabetic';
    context.font = `800 ${size}px Georgia, 'Times New Roman', serif`;
    context.shadowColor = 'rgba(0,0,0,.65)';
    context.shadowBlur = 18;
    const gold = context.createLinearGradient(0, y - size, 0, y);
    gold.addColorStop(0, '#fff1c4');
    gold.addColorStop(0.55, '#e6b85c');
    gold.addColorStop(1, '#a8742e');
    context.fillStyle = gold;
    context.fillText('HIGHLAND', x, y);
    context.shadowBlur = 0;
    context.font = `600 ${Math.round(size * 0.36)}px Georgia, serif`;
    context.fillStyle = '#d9c9a0';
    const tactics = 'T A C T I C S';
    context.fillText(tactics, centred ? x : x + 4, y + size * 0.5);
    if (size >= 40) {
        context.font = `italic 400 ${Math.round(size * 0.24)}px Georgia, serif`;
        context.fillStyle = 'rgba(232, 222, 196, .82)';
        context.fillText('A turn-based tale of the shared Highlands', centred ? x : x + 4, y + size * 0.92);
    }
    context.restore();
}

/** The footer: version on the left, the engine line in the middle, the site on the right. */
export function DrawFooter(hud, version) {
    const { screen: s, frame: f } = hud;
    f.Text(PoweredBy, s.Width / 2, s.Height - 16, { size: 10, align: 'center', color: 'rgba(232, 222, 196, .78)', maxWidth: s.Width - 24 });
    if (s.Width >= 640) {
        f.Text(version, 16, s.Height - 16, { size: 9, color: 'rgba(232, 222, 196, .55)' });
        f.Text(NewsSite, s.Width - 16, s.Height - 16, { size: 9, align: 'right', color: 'rgba(232, 222, 196, .55)' });
    }
}

/** Splits `text` into lines no wider than `width` at `font`. */
export function WrapText(context, text, width, font) {
    context.save();
    context.font = font;
    const lines = [];
    let line = '';
    for (const word of String(text).split(/\s+/)) {
        const next = line ? `${line} ${word}` : word;
        if (line && context.measureText(next).width > width) { lines.push(line); line = word; }
        else line = next;
    }
    if (line) lines.push(line);
    context.restore();
    return lines;
}

/** The News / Patch notes column on a wide title screen. */
export class NewsPanel {
    constructor(hud) {
        this.hud = hud;
        this.tab = 'news';
        this.tabs = [
            hud.Button('NEWS', () => { this.tab = 'news'; }),
            hud.Button('PATCH NOTES', () => { this.tab = 'patch'; }),
        ];
    }

    Draw(rect) {
        if (!rect || rect.height < 160 || rect.width < 260) return;
        const { frame: f, screen: s } = this.hud, context = s.Context;
        f.Panel(rect);
        const tabWidth = 110;
        this.tabs.forEach((item, index) => this.hud.Place(item, rect.x + 12 + index * (tabWidth + 6), rect.y + 10, tabWidth, 26, true, (index === 0) === (this.tab === 'news')));
        let y = rect.y + 58;
        const bottom = rect.y + rect.height - 12, width = rect.width - 28;
        const entries = this.tab === 'news'
            ? News.map(entry => ({ heading: entry.title, meta: entry.date, lines: WrapText(context, entry.body, width, '400 11px sans-serif') }))
            : PatchNotes.map(entry => ({ heading: entry.version, meta: entry.date, lines: entry.lines.flatMap(line => WrapText(context, `• ${line}`, width, '400 11px sans-serif')) }));
        for (const entry of entries) {
            if (y + 30 > bottom) break;
            f.Text(entry.heading, rect.x + 14, y, { size: 13, weight: 700, color: f.theme.gold, maxWidth: width - 80 });
            f.Text(entry.meta, rect.x + rect.width - 14, y, { size: 9, align: 'right', color: f.theme.muted });
            y += 18;
            for (const line of entry.lines) {
                if (y + 14 > bottom) break;
                f.Text(line, rect.x + 14, y, { size: 11, maxWidth: width });
                y += 15;
            }
            y += 12;
        }
        if (y + 16 <= bottom) f.Text(`More news and the newsletter: ${NewsSite}`, rect.x + 14, bottom - 2, { size: 10, color: f.theme.muted, maxWidth: width });
    }
}

/** A calling's emblem: a ringed disc with its glyph (shield, bow, star or sun). */
export function DrawClassEmblem(context, x, y, radius, archetype, { dim = false } = {}) {
    const info = Archetypes[archetype] ?? { color: '#9aa7b0' };
    context.save();
    context.globalAlpha = dim ? 0.45 : 1;
    const fill = context.createRadialGradient(x, y - radius * 0.3, radius * 0.2, x, y, radius);
    fill.addColorStop(0, '#22303d');
    fill.addColorStop(1, '#0a1219');
    context.fillStyle = fill;
    context.strokeStyle = info.color;
    context.lineWidth = Math.max(2, radius / 10);
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
    context.stroke();
    const r = radius * 0.55;
    context.strokeStyle = info.color;
    context.fillStyle = info.color;
    context.lineWidth = Math.max(1.5, radius / 14);
    context.lineJoin = 'round';
    context.beginPath();
    if (archetype === 'vanguard') {
        context.moveTo(x - r * 0.8, y - r * 0.8); context.lineTo(x + r * 0.8, y - r * 0.8);
        context.lineTo(x + r * 0.8, y); context.quadraticCurveTo(x + r * 0.6, y + r * 0.8, x, y + r);
        context.quadraticCurveTo(x - r * 0.6, y + r * 0.8, x - r * 0.8, y); context.closePath();
        context.moveTo(x, y - r * 0.55); context.lineTo(x, y + r * 0.6);
        context.moveTo(x - r * 0.4, y - r * 0.1); context.lineTo(x + r * 0.4, y - r * 0.1);
    }
    else if (archetype === 'ranger') {
        context.arc(x - r * 0.35, y, r, -Math.PI / 2.6, Math.PI / 2.6);
        context.moveTo(x - r * 0.35 + r * Math.cos(Math.PI / 2.6), y - r * Math.sin(Math.PI / 2.6));
        context.lineTo(x - r * 0.35 + r * Math.cos(Math.PI / 2.6), y + r * Math.sin(Math.PI / 2.6));
        context.moveTo(x - r * 0.9, y); context.lineTo(x + r, y);
        context.moveTo(x + r, y); context.lineTo(x + r * 0.7, y - r * 0.25);
        context.moveTo(x + r, y); context.lineTo(x + r * 0.7, y + r * 0.25);
    }
    else if (archetype === 'arcanist') {
        for (let index = 0; index < 10; index++) {
            const angle = -Math.PI / 2 + index * Math.PI / 5, length = index % 2 ? r * 0.42 : r;
            const px = x + Math.cos(angle) * length, py = y + Math.sin(angle) * length;
            if (index === 0) context.moveTo(px, py); else context.lineTo(px, py);
        }
        context.closePath();
    }
    else {
        context.arc(x, y, r * 0.38, 0, Math.PI * 2);
        for (let index = 0; index < 8; index++) {
            const angle = index * Math.PI / 4;
            context.moveTo(x + Math.cos(angle) * r * 0.58, y + Math.sin(angle) * r * 0.58);
            context.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r);
        }
    }
    context.stroke();
    context.restore();
}

/** Character select's cards: three in a row, or stacked rows on a narrow panel. */
export function CharacterCardLayout(x, y, width, count) {
    const gap = 8;
    if (width < 420) {
        const height = 56;
        return Array.from({ length: count }, (_, index) => ({ x: x + 16, y: y + index * (height + gap), width: width - 32, height, row: true }));
    }
    const cardWidth = (width - 32 - gap * (count - 1)) / count;
    return Array.from({ length: count }, (_, index) => ({ x: x + 16 + index * (cardWidth + gap), y, width: cardWidth, height: 168, row: false }));
}

/** When a hero was last played, in words ("today", "3 days ago"). */
export function LastPlayed(updatedAt, now = Date.now()) {
    if (!Number.isFinite(updatedAt) || updatedAt <= 0) return '';
    const days = Math.floor((now - updatedAt) / 86_400_000);
    return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}

/**
 * Character select: the account's slots (up to `max`), each with its calling's emblem, level and
 * zone. Click (or arrows) picks a hero and PLAY (Enter, or a second click: quick play) enters the
 * world; an empty slot creates one; DELETE asks for the hero's name first.
 */
export class CharacterSelect {
    constructor(hud) {
        this.hud = hud;
        this.selected = 0;
        this.confirming = null;
        this.cards = [0, 1, 2].map(index => hud.Button('', () => this.Click(index)));
        this.play = hud.Button('PLAY [ENTER]', () => this.Play());
        this.remove = hud.Button('DELETE', () => this.AskDelete());
        this.logout = hud.Button('LOG OUT', () => hud.level.LogOut());
        this.server = hud.Button('CHANGE SERVER', () => hud.level.ChangeServer());
        this.confirmDelete = hud.Button('DELETE FOREVER', () => this.Delete());
        this.cancelDelete = hud.Button('CANCEL', () => this.CancelDelete());
        this.confirmField = new TextBox(hud.screen, { nativeInput: NativeKeyboard({ autocapitalize: 'words', spellcheck: false, enterKeyHint: 'done' }) });
        this.confirmField.SetMaxLength(20);
        this.confirmField.SetPlaceholder('Hero name');
        this.confirmField.onSubmit = () => this.Delete();
    }

    get lobby() { return this.hud.level.lobby; }

    /** The slots: the account's heroes, then empty ones up to `max`. */
    Slots() {
        const { characters = [], max = 3 } = this.lobby ?? {};
        return Array.from({ length: Math.max(max, characters.length) }, (_, index) => characters[index] ?? null);
    }

    /** Selects the active hero (the last one played) when the list arrives. */
    Reset() {
        const slots = this.Slots();
        const active = slots.findIndex(slot => slot?.active);
        this.selected = active >= 0 ? active : Math.max(0, slots.findIndex(Boolean));
        this.CancelDelete();
    }

    Selected() {
        return this.Slots()[this.selected] ?? null;
    }

    Click(index) {
        if (this.confirming) return;
        const slot = this.Slots()[index];
        if (!slot) return this.hud.level.NewCharacter();
        if (this.selected === index) return this.Play();
        this.selected = index;
        this.hud.level.sound?.Play?.('select');
    }

    Move(step) {
        if (this.confirming) return;
        const count = this.Slots().length;
        this.selected = (this.selected + step + count) % count;
        this.hud.level.sound?.Play?.('select');
    }

    Activate() {
        if (this.confirming) return this.Delete();
        return this.Selected() ? this.Play() : this.hud.level.NewCharacter();
    }

    Play() {
        const slot = this.Selected();
        if (slot && !this.hud.level.networkBusy) return this.hud.level.PlayCharacter(slot.id);
        return Promise.resolve(false);
    }

    AskDelete() {
        const slot = this.Selected();
        if (!slot) return;
        this.confirming = slot;
        this.confirmField.SetText('');
        // Focused on the next draw, once the field has its box: the DELETE click's own pointerdown
        // would otherwise count as a click outside it and take the focus away again.
        this.focusPending = true;
        this.skipClick = true;
    }

    CancelDelete() {
        this.focusPending = false;
        this.confirming = null;
        this.confirmField.SetActive(false);
        this.confirmField.SetText('');
    }

    /** The typed name matches the hero being deleted (any case). */
    get Confirmed() {
        return Boolean(this.confirming) && this.confirmField.GetText().trim().toLowerCase() === this.confirming.name.toLowerCase();
    }

    Delete() {
        if (!this.Confirmed) return Promise.resolve(false);
        const { id, name } = this.confirming;
        const typed = this.confirmField.GetText().trim();
        this.CancelDelete();
        return this.hud.level.DeleteCharacter(id, typed || name, name);
    }

    /** Keys while the delete confirmation has the keyboard. */
    HandleInput(event) {
        if (!this.confirming || !this.confirmField.isActive) return false;
        if (event.key === 'Escape') this.CancelDelete();
        else if (event.key === 'Enter') this.Delete();
        else if (event.key === 'Backspace' || (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey)) this.confirmField.HandleInput(event);
        else return false;
        event.preventDefault?.();
        return true;
    }

    /** Clicks on the confirmation field (it only has a real box while shown). */
    ClickField() {
        if (!this.confirming) return false;
        if (this.skipClick && Input.instance.mouse.buttonsDown?.[0]) {
            this.skipClick = false;
            return true;
        }
        return this.confirmField.Click();
    }

    Height(width) {
        return width < 420 ? 64 + 3 * 64 + 112 : 64 + 168 + 120;
    }

    Draw(x, y, width) {
        const { hud } = this, { frame: f, screen: s } = hud, context = s.Context, level = hud.level;
        this.confirmField.SetBox(new Rectangle(-1000, -1000, 0, 0));
        const slots = this.Slots();
        const account = level.lobby?.account ?? '';
        f.Text('CHOOSE YOUR HERO', x + 16, y + 30, { size: 17, weight: 700, color: f.theme.gold, maxWidth: width - 32 });
        f.Text(`${account ? `${account} · ` : ''}${slots.filter(Boolean).length}/${slots.length} heroes`, x + width - 16, y + 30, { size: 10, align: 'right', color: f.theme.muted, maxWidth: width / 2 });
        const message = level.turn.message;
        if (message && message !== 'Choose a calling to begin your journey.') f.Text(message, x + 16, y + 50, { size: 10, maxWidth: width - 32, color: f.theme.text });
        const layout = CharacterCardLayout(x, y + 62, width, slots.length);
        const pointer = Touch.ToScreen(Input.instance.mouse.position, s);
        layout.forEach((rect, index) => {
            const slot = slots[index], selected = index === this.selected;
            const over = pointer.x >= rect.x && pointer.x <= rect.x + rect.width && pointer.y >= rect.y && pointer.y <= rect.y + rect.height;
            const item = this.cards[index];
            if (item) {
                item.button.enabled = !this.confirming;
                item.button.SetButton(new Rectangle(rect.x, rect.y, rect.width, rect.height));
            }
            context.save();
            context.fillStyle = selected ? 'rgba(230, 184, 92, .14)' : over ? 'rgba(255,255,255,.06)' : 'rgba(6, 12, 18, .55)';
            context.strokeStyle = selected ? f.theme.gold : 'rgba(200, 190, 160, .35)';
            context.lineWidth = selected ? 2 : 1;
            if (!slot) context.setLineDash([5, 4]);
            context.beginPath();
            if (context.roundRect) context.roundRect(rect.x, rect.y, rect.width, rect.height, 8);
            else context.rect(rect.x, rect.y, rect.width, rect.height);
            context.fill();
            context.stroke();
            context.restore();
            if (!slot) {
                const cx = rect.row ? rect.x + 34 : rect.x + rect.width / 2, cy = rect.row ? rect.y + rect.height / 2 : rect.y + 62;
                context.save();
                context.strokeStyle = 'rgba(230, 184, 92, .7)';
                context.lineWidth = 2;
                context.beginPath(); context.moveTo(cx - 9, cy); context.lineTo(cx + 9, cy); context.moveTo(cx, cy - 9); context.lineTo(cx, cy + 9); context.stroke();
                context.restore();
                if (rect.row) f.Text('NEW HERO', rect.x + 64, rect.y + 33, { size: 12, weight: 700, color: f.theme.gold });
                else {
                    f.Text('NEW HERO', rect.x + rect.width / 2, rect.y + 112, { size: 12, align: 'center', weight: 700, color: f.theme.gold });
                    f.Text(`Slot ${index + 1}`, rect.x + rect.width / 2, rect.y + 130, { size: 10, align: 'center', color: f.theme.muted });
                }
                return;
            }
            const info = Archetypes[slot.archetype] ?? { name: slot.archetype };
            const zone = Zones[slot.zone]?.name ?? slot.zone;
            if (rect.row) {
                DrawClassEmblem(context, rect.x + 30, rect.y + rect.height / 2, 20, slot.archetype);
                f.Text(slot.name, rect.x + 60, rect.y + 24, { size: 13, weight: 700, color: selected ? f.theme.gold : f.theme.text, maxWidth: rect.width - 70 });
                f.Text(`Lv ${slot.level} ${info.name} · ${zone}`, rect.x + 60, rect.y + 42, { size: 10, color: f.theme.muted, maxWidth: rect.width - 70 });
                return;
            }
            DrawClassEmblem(context, rect.x + rect.width / 2, rect.y + 52, 32, slot.archetype);
            f.Text(slot.name, rect.x + rect.width / 2, rect.y + 108, { size: 13, align: 'center', weight: 700, color: selected ? f.theme.gold : f.theme.text, maxWidth: rect.width - 12 });
            f.Text(`Lv ${slot.level} · ${info.name}`, rect.x + rect.width / 2, rect.y + 126, { size: 11, align: 'center', maxWidth: rect.width - 12 });
            f.Text(zone, rect.x + rect.width / 2, rect.y + 143, { size: 10, align: 'center', color: f.theme.muted, maxWidth: rect.width - 12 });
            const last = slot.active ? 'last played' : LastPlayed(slot.updatedAt);
            if (last) f.Text(last, rect.x + rect.width / 2, rect.y + 159, { size: 9, align: 'center', color: 'rgba(159, 224, 168, .85)', maxWidth: rect.width - 12 });
        });
        const cardsBottom = layout.at(-1).y + layout.at(-1).height;
        const busy = level.networkBusy, slot = this.Selected();
        const rowY = cardsBottom + 12, half = (width - 38) / 2;
        if (this.confirming) {
            f.Text(`Delete ${this.confirming.name}? This cannot be undone. Type the name to confirm:`, x + 16, rowY + 12, { size: 10, color: '#f0a8a0', maxWidth: width - 32 });
            this.confirmField.SetBox(new Rectangle(x + 16, rowY + 20, width - 32, 30));
            if (this.focusPending) {
                this.focusPending = false;
                this.confirmField.SetActive(true);
            }
            this.confirmField.DrawCursor();
            this.hud.Place(this.confirmDelete, x + 16, rowY + 56, half, 34, this.Confirmed && !busy);
            if (!this.Confirmed) {
                f.Panel({ x: x + 16, y: rowY + 56, width: half, height: 34 });
                f.Text('DELETE FOREVER', x + 16 + half / 2, rowY + 78, { size: 11, align: 'center', color: '#718087', maxWidth: half - 8 });
            }
            this.hud.Place(this.cancelDelete, x + 22 + half, rowY + 56, half, 34, true);
            return;
        }
        this.hud.Place(this.play, x + 16, rowY, half, 42, Boolean(slot) && !busy, true);
        if (!slot) {
            f.Panel({ x: x + 16, y: rowY, width: half, height: 42 });
            f.Text('PLAY [ENTER]', x + 16 + half / 2, rowY + 27, { size: 11, align: 'center', color: '#718087' });
        }
        this.hud.Place(this.remove, x + 22 + half, rowY, half, 42, Boolean(slot) && !busy);
        if (!slot) {
            f.Panel({ x: x + 22 + half, y: rowY, width: half, height: 42 });
            f.Text('DELETE', x + 22 + half + half / 2, rowY + 27, { size: 11, align: 'center', color: '#718087' });
        }
        this.hud.Place(this.logout, x + 16, rowY + 50, half, 32, !busy);
        this.hud.Place(this.server, x + 22 + half, rowY + 50, half, 32, !busy);
    }

    Dispose() {
        this.confirmField.Dispose();
    }
}
