import { ActionManager, Input, Touch } from 'gameforgejs/core';
import { Commands, Facings } from '../data/BattleRules.js';
import { ActiveSkills } from '../data/ClassSkills.js';
import { DefaultTarget } from './ControlModes.js';
import { CommandAvailable, FaceNearestEnemy, HotbarSlots } from '../data/HighlandActions.js';

/** How far (screen pixels) a tap or click may miss a valid tile and still land on it. */
const SnapRadius = { touch: 22, mouse: 8 };

/** Phases in which the PC dock's hotbar keys apply. */
const HotbarPhases = new Set(['command', 'move', 'target', 'skill-select', 'item']);

/**
 * Shared command routing for keyboard, gamepad, native buttons, and world picking. With the dock
 * (PC, Tablet) keys 1-0 trigger hotbar slots, Space passes the turn, clicking a reachable tile
 * walks there and clicking a foe aims the basic attack (a second click confirms).
 */
export class TacticalControls {
    constructor(level) {
        this.level = level;
        this.repeat = 0;
        this.previous = '';
        this.suppressWorldClick = false;
        this.facingPointer = null;
    }

    SuppressNextWorldClick() {
        this.suppressWorldClick = true;
    }

    /** Keys for the open game menu: up/down choose, Enter picks, Esc (or Backspace) resumes. */
    UpdateMenu() {
        const menu = this.level.hud.menu;
        if (ActionManager.IsActionDown('MENU') || ActionManager.IsActionDown('CANCEL')) return menu.Close();
        if (ActionManager.IsActionDown('UP')) return menu.Move(-1);
        if (ActionManager.IsActionDown('DOWN')) return menu.Move(1);
        if (ActionManager.IsActionDown('CONFIRM')) return menu.Activate();
    }

    /** Character select's keys (the sign-in form and name field type for themselves). */
    UpdateTitle() {
        const l = this.level, select = l.hud.characterSelect;
        if (!l.signedIn || !l.lobby || l.creatingHero || l.hud.network?.ActiveField?.() || select?.confirming) return;
        if (ActionManager.IsActionDown('LEFT') || ActionManager.IsActionDown('UP')) return select.Move(-1);
        if (ActionManager.IsActionDown('RIGHT') || ActionManager.IsActionDown('DOWN')) return select.Move(1);
        if (ActionManager.IsActionDown('CONFIRM')) return select.Activate();
    }

    Update(dt) {
        const l = this.level, t = l.turn;
        if (l.exploring === 'creation' && l.hud.nameField?.isActive) return;
        if (l.exploring === 'creation') return this.UpdateTitle();
        // The game menu (Esc) takes every key while it is open.
        if (l.hud.menu?.open) return this.UpdateMenu();
        // Typing in the inventory search box (and the key that ends it) never reaches the game.
        if (l.hud.search?.active || l.hud.chat?.active || l.hud.ConsumeSearchRelease?.()) return;
        if (ActionManager.IsActionDown('HELP'))
            l.hud.help.Toggle();
        if (l.hud.help.visible) return;
        if (l.exploring === 'battle' && t.phase === 'command' && ActionManager.IsActionDown('RADIAL_MENU')) {
            l.hud.ToggleRing();
            return;
        }
        if (this.DockTurn() && HotbarPhases.has(t.phase)) {
            for (let index = 0; index < 10; index++) {
                if (!ActionManager.IsActionDown(`RADIAL_${index + 1}`)) continue;
                this.ActivateSlot(index);
                return;
            }
            if (t.phase === 'command' && ActionManager.IsActionDown('PASS_TURN')) {
                l.actions.EndTurn();
                return;
            }
        }
        if (l.exploring === 'battle' && t.phase === 'command' && !l.controlSettings.dock
            && ['PC', 'Personalizado'].includes(l.controlSettings.mode)) {
            for (let index = 0; index < 9; index++) {
                if (!ActionManager.IsActionDown(`RADIAL_${index + 1}`)) continue;
                this.SelectHotkey(index + 1);
                return;
            }
        }
        if (l.exploring === 'explore') {
            const panelActions = [
                ['INVENTORY', 'bag'],
                ['EQUIPMENT', 'gear'],
                ['CHARACTER', 'hero'],
                ['PARTY', 'party'],
                ['SOCIAL', 'social'],
                ['SETTINGS', 'settings'],
            ];
            for (const [action, panel] of panelActions) {
                if (ActionManager.IsActionDown(action)) {
                    l.hud.TogglePanel(panel);
                    return;
                }
            }
        }
        if (l.exploring === 'explore' && ActionManager.IsActionDown('SKILLS')) {
            l.hud.TogglePanel('skills');
            return;
        }
        if (l.exploring === 'explore' && ActionManager.IsActionDown('WORLD_MAP')) {
            l.hud.TogglePanel('map');
            return;
        }
        if (l.exploring === 'explore' && l.hud.panel === 'bag') {
            if (ActionManager.IsActionDown('PANEL_PREV')) { l.hud.CycleBagCategory(-1); return; }
            if (ActionManager.IsActionDown('PANEL_NEXT')) { l.hud.CycleBagCategory(1); return; }
        }
        if (l.exploring === 'explore' && l.hud.panel === 'shop') {
            if (ActionManager.IsActionDown('PANEL_PREV')) { l.hud.CycleMerchantTab(-1); return; }
            if (ActionManager.IsActionDown('PANEL_NEXT')) { l.hud.CycleMerchantTab(1); return; }
        }
        if (l.exploring === 'battle' && t.phase === 'command' && l.hud.ringOpen) {
            for (let index = 0; index < l.hud.ringItems.length; index++) {
                if (ActionManager.IsActionDown(`RADIAL_${index + 1}`)) {
                    l.hud.ActivateRing(index);
                    return;
                }
            }
            if (ActionManager.IsActionDown('CANCEL')) {
                l.hud.CloseRing();
                return;
            }
            if (ActionManager.IsActionDown('CONFIRM')) {
                l.hud.ActivateRing();
                return;
            }
            const direction = ['UP', 'RIGHT', 'DOWN', 'LEFT'].find(action => ActionManager.IsActionDown(action));
            if (direction) {
                const step = direction === 'RIGHT' || direction === 'DOWN' ? 1 : -1;
                l.hud.SelectRing(l.hud.ringSelected + step);
                return;
            }
            if (Input.instance.mouse.buttonsDown[0]) {
                const point = Touch.ToScreen(Input.instance.mouse.position, l.ui.Screen);
                if (l.hud.RingItemAt(point) < 0 && !l.hud.RingTriggerAt(point)) l.hud.CloseRing();
            }
            return;
        }
        if (l.exploring === 'battle' && !l.remote && ActionManager.IsActionDown('RESET'))
            l.ResetBattle();
        if (ActionManager.IsActionDown('ORBIT_LEFT'))
            l.cameraStep--;
        if (ActionManager.IsActionDown('ORBIT_RIGHT'))
            l.cameraStep++;
        if (ActionManager.IsActionDown('WEATHER'))
            l.environment?.ToggleRain();
        if (t.result || ['creation', 'result'].includes(l.exploring))
            return;
        if (this.suppressWorldClick) {
            const pointerDown = Input.instance.mouse.buttonsDown[0] || Input.instance.touch.GetStartedTouches().length > 0;
            this.suppressWorldClick = false;
            if (pointerDown) return;
        }
        this.UpdateEncounterHover();

        const direction = ['UP', 'RIGHT', 'DOWN', 'LEFT'].find(action =>
            ActionManager.IsActionDown(action) || ActionManager.IsAction(action));
        this.repeat -= dt;
        if (direction && (ActionManager.IsActionDown(direction) || direction !== this.previous || this.repeat <= 0)) {
            this.repeat = direction === this.previous ? 0.17 : 0.3;
            const index = ['UP', 'RIGHT', 'DOWN', 'LEFT'].indexOf(direction);
            if (l.exploring === 'explore' && !l.hud.panel)
                l.StepExplore(index);
            else if (l.exploring === 'explore' && l.hud.panel === 'bag')
                l.hud.MoveBagSelection(direction);
            else if (l.exploring === 'explore' && l.hud.panel === 'gear')
                l.hud.MoveGearSelection(direction);
            else if (l.exploring === 'explore' && l.hud.panel === 'shop') {
                if (direction === 'UP' || direction === 'DOWN')
                    l.hud.MoveShopSelection(direction === 'UP' ? -1 : 1);
                else
                    l.hud.SelectShopTab(direction === 'LEFT' ? 'buy' : 'sell');
            }
            else if (l.exploring === 'explore' && l.hud.panel === 'settings')
                l.hud.MoveSettingsSelection(index === 0 || index === 3 ? -1 : 1);
            else if (l.exploring === 'explore' && l.hud.panel === 'map')
                l.hud.MoveMapSelection(index === 0 || index === 3 ? -1 : 1);
            else if (l.exploring === 'explore' && l.hud.panel === 'skills')
                l.hud.MoveSkillTreeSelection(index === 0 || index === 3 ? -1 : 1);
            else if (l.exploring === 'explore' && l.hud.panel === 'hero')
                l.hud.MoveAttributeSelection(index === 0 || index === 3 ? -1 : 1);
            else if (t.phase === 'command')
                t.command = (t.command + (index === 0 || index === 3 ? -1 : 1) + Commands.length) % Commands.length;
            else if (t.phase === 'face')
                t.active.stats.facing = index;
            else if (t.phase === 'skill-select') {
                const skills = ActiveSkills(t.active.stats.archetype, t.active.stats.unlockedSkills);
                t.skillCursor = (t.skillCursor + (index === 0 || index === 3 ? -1 : 1) + skills.length) % Math.max(1, skills.length);
            }
            else if (['move', 'target'].includes(t.phase)) {
                const facing = Facings[index], tile = l.grid.Get(t.cursor.col + facing.col, t.cursor.row + facing.row);
                if (tile)
                    t.cursor = { col: tile.col, row: tile.row };
            }
            l.sound.Play('select');
        }
        this.previous = direction ?? '';
        if (l.exploring === 'explore') {
            if (ActionManager.IsActionDown('CANCEL') || ActionManager.IsActionDown('MENU')) {
                // Esc closes what is open first: a panel, then a walk; with nothing open it opens the menu.
                if (l.hud.panel)
                    l.hud.panel = null;
                else if (l.player?.travel?.path?.length)
                    l.CancelExploreMove();
                else if (ActionManager.IsActionDown('MENU'))
                    l.hud.menu?.Open();
                else
                    l.CancelExploreMove();
                return;
            }
            if (l.hud.panel === 'party' && ActionManager.IsActionDown('CONFIRM')) {
                l.ToggleCompanion();
                return;
            }
            if (l.hud.panel === 'settings' && ActionManager.IsActionDown('CONFIRM')) {
                l.hud.ActivateSettingsSelection();
                return;
            }
            if (l.hud.panel === 'hero' && ActionManager.IsActionDown('CONFIRM')) {
                l.hud.ActivateAttributeSelection();
                return;
            }
            if (l.hud.panel === 'skills' && ActionManager.IsActionDown('CONFIRM')) {
                l.hud.ActivateSkillTreeSelection();
                return;
            }
            if (l.hud.panel === 'bag' && ActionManager.IsActionDown('CONFIRM')) {
                l.hud.ActivateBagItem();
                return;
            }
            if (l.hud.panel === 'gear' && ActionManager.IsActionDown('CONFIRM')) {
                l.hud.ActivateGearSelection();
                return;
            }
            if (l.hud.panel === 'shop' && ActionManager.IsActionDown('CONFIRM')) {
                l.hud.ActivateShopOffer();
                return;
            }
            if (!l.hud.panel && (ActionManager.IsActionDown('INTERACT') || ActionManager.IsActionDown('CONFIRM'))) {
                l.InteractShopkeeper();
                return;
            }
            this.PickExploreTile();
            return;
        }
        if (t.phase === 'placement') {
            this.PickPlacementTile();
            if (ActionManager.IsActionDown('CONFIRM')) l.actions.StartBattle();
            return;
        }
        if (t.phase === 'command' && ActionManager.IsActionDown('MENU')) {
            l.hud.menu?.Open();
            return;
        }
        if (ActionManager.IsActionDown('CANCEL') || (this.DockTurn() && Input.instance.mouse.buttonsDown[2])) {
            t.Cancel();
            return;
        }
        this.UpdateBattleHover();
        if (this.DockTurn() && t.phase === 'command') {
            this.PickCommandTile();
            if (t.phase !== 'command') return;
        }
        if (t.phase === 'face') {
            const point = Touch.ToScreen(Input.instance.mouse.position, l.ui.Screen);
            if (this.facingPointer && (point.x !== this.facingPointer.x || point.y !== this.facingPointer.y)) {
                const facing = l.terrain.FacingAtPoint(point, t, l.camera, l.ui.Screen);
                if (facing >= 0) t.active.stats.facing = facing;
            }
            this.facingPointer = { x: point.x, y: point.y };
            for (const raw of this.Points()) {
                const facing = l.terrain.FacingAtPoint(Touch.ToScreen(raw.position, l.ui.Screen), t, l.camera, l.ui.Screen);
                if (facing >= 0) {
                    t.active.stats.facing = facing;
                    l.actions.EndTurn();
                    return;
                }
            }
        }
        else this.facingPointer = null;
        if (t.phase === 'move' || t.phase === 'target')
            this.PickTile();
        if (ActionManager.IsActionDown('CONFIRM'))
            this.Confirm();
    }

    /** Placement phase: a click or tap on a blue tile deploys the hero there. */
    PickPlacementTile() {
        const l = this.level, t = l.turn;
        for (const raw of this.Points()) {
            const point = Touch.ToScreen(raw.position, l.ui.Screen);
            if (!this.InWorld(point)) continue;
            const tile = this.PickBattle(point, ({ tile }) => t.CanPlace(l.player, tile), raw.touch);
            if (tile && l.actions.Place(tile)) return true;
        }
        return false;
    }

    /** This frame's new taps and left clicks, as `{ position, touch }` in client space. */
    Points() {
        const points = Input.instance.touch.GetStartedTouches().map(contact => ({ position: contact.startPosition, touch: true }));
        if (Input.instance.mouse.buttonsDown[0])
            points.push({ position: Input.instance.mouse.position, touch: false });
        return points;
    }

    UpdateEncounterHover() {
        const l = this.level;
        l.hoveredEncounter = null;
        if (l.exploring !== 'explore' || !l.GroupLeaders().length || l.hud.panel) return;
        const point = Touch.ToScreen(Input.instance.mouse.position, l.ui.Screen);
        if (!this.InWorld(point)) return;
        const tile = this.PickWorld(point);
        l.hoveredEncounter = l.GroupAt(tile);
    }

    UpdateBattleHover() {
        const l = this.level;
        const point = Touch.ToScreen(Input.instance.mouse.position, l.ui.Screen);
        const hit = this.InWorld(point) ? l.terrain.PickAt(point, l.camera, l.ui.Screen, l.turn.Alive()) : null;
        l.hoveredTile = hit?.tile ?? null;
        l.hoveredPawn = hit?.tile ? hit.pawn ?? l.turn.Alive().find(pawn =>
            pawn.stats.col === hit.tile.col && pawn.stats.row === hit.tile.row) ?? null : null;
    }

    /**
     * The battle tile under a screen point: a clicked unit gives its own tile. With `accept`,
     * the first hit along the ray that it takes wins (a unit does not hide a valid tile behind
     * it), and a near miss snaps to the closest valid tile.
     */
    PickBattle(point, accept = null, touch = false) {
        const l = this.level, pawns = l.turn.Alive?.() ?? [];
        if (!accept) return l.terrain.PickAt(point, l.camera, l.ui.Screen, pawns)?.tile ?? null;
        const radius = touch ? SnapRadius.touch : SnapRadius.mouse;
        return l.terrain.PickFor(point, l.camera, l.ui.Screen, pawns, accept, radius)?.tile ?? null;
    }

    /** What a battle click may land on in the current phase (see PickBattle). */
    BattleAccept() {
        const t = this.level.turn, active = t.active;
        if (!active) return null;
        const reach = ['command', 'move'].includes(t.phase) ? t.Range() : null;
        const reachable = tile => Boolean(reach?.get(t.grid.Key(tile))?.path?.length);
        if (t.phase === 'target') return ({ pawn }) => Boolean(pawn) && t.CanTarget(pawn);
        if (t.phase === 'move') return ({ tile, pawn }) => !pawn && reachable(tile);
        if (t.phase === 'command')
            return ({ tile, pawn }) => (pawn ? pawn !== active && pawn.stats.team !== active.stats.team : reachable(tile));
        return null;
    }

    /** The exploration tile under a screen point: clicking an NPC or a patrol leader gives its tile. */
    PickWorld(point) {
        const l = this.level;
        return l.terrain.PickAt(point, l.camera, l.ui.Screen, [...(l.vendors ?? []), ...l.GroupLeaders()])?.tile ?? null;
    }

    PickTile() {
        const l = this.level, t = l.turn;
        for (const raw of this.Points()) {
            const point = Touch.ToScreen(raw.position, l.ui.Screen);
            if (!this.InWorld(point))
                continue;
            const tile = this.PickBattle(point, this.BattleAccept(), raw.touch);
            if (tile) {
                t.cursor = { col: tile.col, row: tile.row };
                this.Confirm();
                break;
            }
        }
    }

    /** Whether a screen point is on the screen and not over a HUD panel, button or menu. */
    InWorld(point) {
        const l = this.level, s = l.ui.Screen;
        return point.x >= 0 && point.y >= 0 && point.x <= s.Width && point.y <= s.Height
            && !l.hud.PointOverHud?.(point);
    }

    /** The dock is up and an ally is acting: hotbar keys, Space and direct clicks apply. */
    DockTurn() {
        const l = this.level, t = l.turn;
        return l.exploring === 'battle' && Boolean(l.controlSettings.dock) && !l.hud.ringOpen
            && t.active?.stats.team === 'ally' && !t.result;
    }

    /** PC command phase: click a reachable tile to walk, or a foe to aim the basic attack at it. */
    PickCommandTile() {
        const l = this.level, t = l.turn;
        for (const raw of this.Points()) {
            const point = Touch.ToScreen(raw.position, l.ui.Screen);
            if (!this.InWorld(point)) continue;
            const tile = this.PickBattle(point, this.BattleAccept(), raw.touch);
            if (!tile) continue;
            t.cursor = { col: tile.col, row: tile.row };
            const occupant = t.Alive().find(pawn => pawn.stats.col === tile.col && pawn.stats.row === tile.row);
            if (occupant && occupant !== t.active) {
                const basic = t.active.stats.basicAbility ?? 'strike';
                if (t.SelectAbility(basic)) t.cursor = { col: tile.col, row: tile.row };
                return;
            }
            if (!occupant && !l.actions.Move(tile))
                t.message = t.active.stats.mp > 0 ? 'That tile is out of reach' : 'No movement points left';
            return;
        }
    }

    /** Uses hotbar slot `index` (0-9): aims an ability, or uses a consumable right away. */
    ActivateSlot(index) {
        const l = this.level, t = l.turn;
        if (!this.DockTurn()) return false;
        l.hud.CloseRing?.();
        const slot = HotbarSlots(t, l.player, l.campaign)[index];
        if (!slot || slot.kind === 'empty') {
            t.message = 'That hotbar slot is empty.';
            return false;
        }
        if (slot.kind === 'item') {
            if (t.phase !== 'command') t.Cancel();
            return l.actions.UseItem(slot.id);
        }
        if (slot.locked) {
            t.message = 'Learn that skill in the skill tree [K] first.';
            return false;
        }
        // Pressing the slot being aimed again puts it away.
        if (t.phase === 'target' && t.ability === slot.id) {
            t.Cancel();
            return true;
        }
        if (t.phase === 'item' || t.phase === 'face') t.Cancel();
        if (!t.SelectAbility(slot.id)) return false;
        this.SelectDefaultTarget();
        return true;
    }

    PickExploreTile() {
        const l = this.level;
        if (l.hud.panel) return;
        for (const raw of this.Points()) {
            const point = Touch.ToScreen(raw.position, l.ui.Screen);
            if (!this.InWorld(point))
                continue;
            const tile = this.PickWorld(point);
            if (tile) {
                l.turn.cursor = { col: tile.col, row: tile.row };
                if (l.IsShopkeeperTile(tile))
                    l.ApproachShopkeeper();
                else
                    l.MoveExplore(tile);
                break;
            }
        }
    }

    Confirm() {
        const t = this.level.turn;
        if (t.phase === 'command') {
            this.SelectCommand(t.command);
        }
        else if (t.phase === 'move') {
            if (!this.level.actions.Move(t.cursor))
                t.message = 'Choose a blue reachable tile';
        }
        else if (t.phase === 'target') {
            const target = t.Alive().find(p => p.stats.col === t.cursor.col && p.stats.row === t.cursor.row);
            if (!this.level.actions.UseSkill(target))
                t.message = 'Choose a highlighted target in reach and line of sight';
        }
        else if (t.phase === 'face')
            this.level.actions.EndTurn();
        else if (t.phase === 'item')
            this.level.UseBattlePotion();
        else if (t.phase === 'skill-select') {
            const skills = ActiveSkills(t.active.stats.archetype, t.active.stats.unlockedSkills);
            const skill = skills[t.skillCursor ?? 0];
            if (skill) this.SelectSkill(skill.id);
        }
    }

    SelectCommand(index) {
        const l = this.level, t = l.turn;
        if (l.exploring !== 'battle' || !CommandAvailable(t, l.player, l.campaign, index)) {
            t.message = `${Commands[index] ?? 'Command'} is unavailable this turn.`;
            return false;
        }

        t.Choose(index);
        if (l.controlSettings.smartTarget && t.phase === 'face') FaceNearestEnemy(t);
        this.SelectDefaultTarget();
        return true;
    }

    SelectHotkey(number) {
        const l = this.level, t = l.turn;
        if (l.exploring !== 'battle' || t.phase !== 'command'
            || !['PC', 'Personalizado'].includes(l.controlSettings.mode) || number < 1 || number > 9) return false;
        l.hud.CloseRing();
        if (number <= 5) return this.SelectCommand(number - 1);
        const skill = ActiveSkills(t.active?.stats.archetype, t.active?.stats.unlockedSkills)[number - 6];
        if (!skill) {
            t.message = 'No unlocked skill in that slot.';
            return false;
        }
        return this.SelectCommand(2) && this.SelectSkill(skill.id);
    }

    SelectSkill(id) {
        if (!this.level.turn.SelectSkill(id)) return false;
        this.SelectDefaultTarget();
        return true;
    }

    SelectDefaultTarget() {
        if (!this.level.controlSettings.smartTarget) return;
        const turn = this.level.turn;
        const target = DefaultTarget(turn);
        if (target) turn.cursor = { col: target.stats.col, row: target.stats.row };
        else if (turn.phase === 'target') turn.message = 'No target in reach. Move closer first [1].';
    }
}
