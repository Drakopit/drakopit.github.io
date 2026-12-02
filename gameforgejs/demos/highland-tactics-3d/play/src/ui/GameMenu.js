import { Rectangle } from 'gameforgejs/2d';

/**
 * The game menu (Esc, or Menu on the bottom bar): resume, settings, help, and the ways out of the
 * world (character select, log out, change server). Online, leaving goes through the server so
 * the hero is saved and signed out at once; offline, the adventure is saved first.
 */
export class GameMenu {
    constructor(hud) {
        this.hud = hud;
        this.open = false;
        this.selection = 0;
        this.buttons = new Map();
        for (const id of ['resume', 'settings', 'help', 'select', 'logout', 'server'])
            this.buttons.set(id, hud.Button('', () => this.Choose(id)));
    }

    /** The menu's entries for where the player is: `{ id, label, enabled, reason }`. */
    Items() {
        const level = this.hud.level, online = Boolean(level.remote || level.signedIn), battle = level.exploring === 'battle';
        const busy = level.networkBusy;
        const inBattle = 'Finish the battle first.';
        return [
            { id: 'resume', label: 'RESUME', enabled: true },
            { id: 'settings', label: 'SETTINGS [B]', enabled: !battle, reason: 'Settings open outside battle.' },
            { id: 'help', label: 'CONTROLS & HELP [H]', enabled: true },
            ...(online ? [{ id: 'select', label: 'CHARACTER SELECT', enabled: !battle && !busy, reason: inBattle }] : []),
            { id: 'logout', label: online ? 'LOG OUT' : 'SAVE & EXIT TO TITLE', enabled: !battle && !busy, reason: inBattle },
            { id: 'server', label: 'CHANGE SERVER', enabled: !battle && !busy, reason: inBattle },
        ];
    }

    Open() {
        if (this.open) return;
        this.open = true;
        this.selection = 0;
        this.hud.CloseChat?.();
        this.hud.level.sound?.Play?.('select');
    }

    Close() {
        this.open = false;
    }

    Toggle() {
        if (this.open) this.Close();
        else this.Open();
    }

    Move(step) {
        const items = this.Items();
        this.selection = (this.selection + step + items.length) % items.length;
    }

    Activate() {
        const item = this.Items()[this.selection];
        if (item) this.Choose(item.id);
    }

    Choose(id) {
        const item = this.Items().find(entry => entry.id === id);
        const level = this.hud.level;
        if (!item) return false;
        if (!item.enabled) {
            level.turn.message = item.reason ?? 'Not now.';
            level.sound?.Play?.('warning');
            return false;
        }
        this.Close();
        if (id === 'settings') this.hud.panel = 'settings';
        else if (id === 'help') this.hud.help.Toggle();
        else if (id === 'select') level.LeaveToCharacterSelect();
        else if (id === 'logout') level.LogOut();
        else if (id === 'server') level.ChangeServer();
        return true;
    }

    Draw() {
        if (!this.open) return;
        const { hud } = this, { frame: f, screen: s } = hud, level = hud.level;
        const context = s.Context;
        context.save();
        context.fillStyle = 'rgba(3, 8, 12, .62)';
        context.fillRect(0, 0, s.Width, s.Height);
        context.restore();
        const items = this.Items();
        const width = Math.min(340, s.Width - 28), rowHeight = 40, x = (s.Width - width) / 2;
        const height = 92 + items.length * (rowHeight + 6) + 22;
        const y = Math.max(12, (s.Height - height) / 2);
        // The whole screen belongs to the menu: clicks outside it do nothing in the world.
        f.regions?.push({ x: 0, y: 0, width: s.Width, height: s.Height });
        f.Panel({ x, y, width, height });
        f.Text('GAME MENU', s.Width / 2, y + 30, { size: 16, align: 'center', weight: 700, color: f.theme.gold });
        const hero = level.campaign?.hero;
        if (hero) f.Text(`${hero.name} · Lv ${hero.level} ${hero.className} · ${level.zone?.name ?? ''}`, s.Width / 2, y + 50, { size: 10, align: 'center', color: f.theme.muted, maxWidth: width - 24 });
        items.forEach((item, index) => {
            const rowY = y + 66 + index * (rowHeight + 6);
            const button = this.buttons.get(item.id);
            button.label = item.label;
            const selected = index === this.selection;
            if (item.enabled) hud.Place(button, x + 16, rowY, width - 32, rowHeight, true, selected);
            else {
                // Shown but not clickable: the reason appears when it is chosen.
                button.button.enabled = true;
                button.button.SetButton(new Rectangle(x + 16, rowY, width - 32, rowHeight));
                f.Panel({ x: x + 16, y: rowY, width: width - 32, height: rowHeight });
                f.Text(item.label, s.Width / 2, rowY + rowHeight * 0.64, { size: 11, align: 'center', color: '#6f7d84', maxWidth: width - 40 });
            }
            if (selected) {
                context.save();
                context.strokeStyle = f.theme.gold;
                context.lineWidth = 1.5;
                context.strokeRect(x + 14, rowY - 2, width - 28, rowHeight + 4);
                context.restore();
            }
        });
        const selected = items[this.selection];
        const hint = selected && !selected.enabled ? selected.reason : 'Esc resumes · ↑↓ and Enter choose';
        f.Text(hint, s.Width / 2, y + height - 12, { size: 9, align: 'center', color: f.theme.muted, maxWidth: width - 24 });
    }
}
