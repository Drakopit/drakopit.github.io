import { Input } from 'gameforgejs/core';
import { Touch } from 'gameforgejs/2d';
import { EquipmentStats, MerchantTabs, SlotFor } from '../data/HighlandCampaign.js';
import { DrawItemIcon, RarityColor } from './ItemIcons.js';
import { DrawItemCard, DrawItemTooltip, Inside } from './ItemCard.js';

/** Offer rows shown at once; the list scrolls with the selection. */
export const MerchantRows = 5;

/** Height of a rest-only vendor's sheet (the trainer): header, the REST button, one line and the message. */
export const RestSheetHeight = 186;

/**
 * Merchant panel rectangles: the vendor header, the five tabs, the Buy / Sell switch, the offer
 * rows, the action button and the message line. `card` is where the comparison card goes when
 * the screen has room beside the panel (null otherwise).
 */
export function MerchantLayout(x, y, width, screenWidth = Infinity) {
    const tabWidth = (width - 24 - 4 * (MerchantTabs.length - 1)) / MerchantTabs.length;
    const tabs = MerchantTabs.map((tab, index) => ({ tab, x: x + 12 + index * (tabWidth + 4), y: y + 92, width: tabWidth, height: 24 }));
    const modes = ['buy', 'sell'].map((mode, index) => ({ mode, x: x + 12 + index * 74, y: y + 122, width: 70, height: 22 }));
    const rows = Array.from({ length: MerchantRows }, (_, index) => ({ x: x + 12, y: y + 152 + index * 42, width: width - 24, height: 38 }));
    const action = { x: x + 12, y: y + 152 + MerchantRows * 42 + 4, width: width - 24, height: 30 };
    const cardWidth = 240;
    const card = x + width + 10 + cardWidth <= screenWidth - 10 ? { x: x + width + 10, y: y + 92, width: cardWidth } : null;
    return { tabs, modes, rows, action, card, message: { x: x + 14, y: action.y + action.height + 18 }, height: action.y + action.height + 30 - y };
}

/** The first row of the visible window so that `selection` stays on screen. */
export function MerchantWindow(selection, count, rows = MerchantRows) {
    return Math.max(0, Math.min(Math.max(0, count - rows), selection - rows + 1 > 0 ? selection - rows + 1 : 0));
}

/**
 * The merchant [F]: Weapons, Armor, Consumables, Relics and Buyback tabs (a tab the vendor has
 * nothing for is greyed out), a Buy / Sell switch, offer rows with rarity-coloured icon borders,
 * price and the change against equipped gear, and a comparison card for the selected or
 * hovered item. Enter (or the action button) buys, sells or buys back the selection.
 */
export class MerchantPanel {
    constructor(hud) {
        this.hud = hud;
        this.layout = null;
        this.tabs = MerchantTabs.map(tab => ({ ...hud.Button(tab.toUpperCase(), () => hud.SelectMerchantTab(tab)), tab }));
        this.action = hud.Button('', () => hud.ActivateShopOffer());
        this.hovered = null;
    }

    /** Sheet height: the full trading layout, or the short rest sheet for the trainer. */
    Height(width) {
        return this.hud.level?.activeVendor?.stats?.specialty === 'rest' ? RestSheetHeight : MerchantLayout(0, 0, width).height;
    }

    Draw(x, y, width) {
        const hud = this.hud, { level: l, frame: f, screen: s } = hud, c = s.Context, campaign = l.campaign;
        const vendor = l.activeVendor?.stats;
        const layout = this.layout = MerchantLayout(x, y, width, s.Width);
        c.save();
        hud.DrawVendorPortrait?.(c, x + 33, y + 63, vendor);
        c.restore();
        f.Text(vendor?.name ?? 'Hearthvale Vendor', x + 60, y + 52, { size: 11, weight: 700, maxWidth: width - 74 });
        f.Text(vendor?.greeting ?? 'Welcome, traveler.', x + 60, y + 68, { size: 9, maxWidth: width - 74 });
        f.Text(`${campaign.gold}G`, x + width - 12, y + 84, { size: 11, align: 'right', weight: 700, color: f.theme.gold });

        if (vendor?.specialty === 'rest') {
            hud.Place(hud.panelButtons.rest, x + 12, y + 96, width - 24, 30, true);
            f.Text('The trainer offers rest, not trade.', x + 14, y + 146, { size: 10 });
            f.Text(l.turn.message, layout.message.x, y + 170, { size: 9, color: f.theme.gold, maxWidth: width - 28 });
            return;
        }
        const states = hud.MerchantTabStates(vendor?.specialty);
        this.tabs.forEach((item, index) => {
            const rect = layout.tabs[index], state = states[index];
            hud.Place(item, rect.x, rect.y, rect.width, rect.height, state.enabled, hud.merchantTab === item.tab);
            if (!state.enabled) f.Text(item.label, rect.x + rect.width / 2, rect.y + 16, { size: 9, align: 'center', color: f.theme.muted, maxWidth: rect.width - 4 });
        });
        const buyback = hud.merchantTab === 'Buyback';
        if (!buyback)
            hud.shopTabs.forEach((item, index) => {
                const rect = layout.modes[index];
                hud.Place(item, rect.x, rect.y, rect.width, rect.height, true, hud.shopTab === rect.mode);
            });
        f.Text(buyback ? 'Recent sales come back for what they sold for.' : '[ ] tabs · ←/→ buy or sell · Enter trade',
            x + width - 14, y + 137, { size: 8, align: 'right', color: f.theme.muted, maxWidth: buyback ? width - 28 : width - 186 });

        const offers = hud.ShopOffers();
        hud.shopSelection = Math.max(0, Math.min(hud.shopSelection, offers.length - 1));
        const start = MerchantWindow(hud.shopSelection, offers.length);
        const pointer = Input.instance?.mouse ? Touch.ToScreen(Input.instance.mouse.position, s) : null;
        this.HandlePointer(layout, start, offers.length, pointer);
        this.hovered = null;
        if (!offers.length)
            f.Text(buyback ? 'Nothing sold here yet.' : hud.shopTab === 'sell' ? 'Nothing of yours this vendor buys here.' : 'Nothing in stock on this tab.',
                x + 14, layout.rows[0].y + 22, { size: 10, color: f.theme.muted });
        offers.slice(start, start + MerchantRows).forEach((offer, index) => {
            const rect = layout.rows[index], absolute = start + index, selected = absolute === hud.shopSelection;
            if (pointer && Inside(pointer, rect)) this.hovered = offer;
            this.DrawRow(offer, rect, selected);
        });
        if (offers.length > MerchantRows)
            f.Text(`${start + 1}–${Math.min(offers.length, start + MerchantRows)} of ${offers.length}`, x + width - 14, layout.action.y - 6, { size: 8, align: 'right', color: f.theme.muted });

        const selected = offers[hud.shopSelection];
        const verb = buyback ? 'BUY BACK' : hud.shopTab === 'buy' ? 'BUY' : 'SELL';
        this.action.label = selected ? `${verb} ${selected.name.toUpperCase()} · ${selected.price}G` : verb;
        const affordable = !selected || hud.shopTab === 'sell' && !buyback || campaign.gold >= selected.price;
        hud.Place(this.action, layout.action.x, layout.action.y, layout.action.width, layout.action.height, Boolean(selected) && affordable, true);
        if (selected && !affordable)
            f.Text(`${this.action.label} · NOT ENOUGH GOLD`, layout.action.x + layout.action.width / 2, layout.action.y + 19, { size: 10, align: 'center', color: '#e38a78', maxWidth: layout.action.width - 8 });
        f.Text(l.turn.message, layout.message.x, layout.message.y, { size: 9, color: f.theme.gold, maxWidth: width - 28 });

        // Comparison card: the hovered row follows the pointer; otherwise the selection sits beside the panel.
        if (this.hovered && pointer) DrawItemTooltip(hud, this.hovered.name, pointer, this.EquippedSlot(this.hovered));
        else if (selected && layout.card) DrawItemCard(hud, selected.name, layout.card.x, layout.card.y, layout.card.width, { equippedSlot: this.EquippedSlot(selected), icon: true });
    }

    /** The equipped slot an item would replace (for the comparison), or null. */
    EquippedSlot(offer) {
        if (offer.source === 'equipped') return offer.slot;
        return EquipmentStats(offer.name) ? SlotFor(offer.name, this.hud.level.campaign.equipment) : null;
    }

    DrawRow(offer, rect, selected) {
        const hud = this.hud, { frame: f, screen: s, level: l } = hud, c = s.Context;
        c.save();
        c.fillStyle = selected ? 'rgba(249, 203, 91, 0.14)' : 'rgba(12, 20, 25, 0.82)';
        c.fillRect(rect.x, rect.y, rect.width, rect.height);
        c.strokeStyle = selected ? '#f9cb5b' : '#3c4a50';
        c.lineWidth = selected ? 2 : 1;
        c.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
        // The icon frame carries the item's rarity colour.
        const icon = { x: rect.x + 4, y: rect.y + 3, width: 32, height: 32 };
        c.fillStyle = 'rgba(6, 12, 16, 0.9)';
        c.fillRect(icon.x, icon.y, icon.width, icon.height);
        c.strokeStyle = RarityColor(offer.name);
        c.lineWidth = 2;
        c.strokeRect(icon.x + 1, icon.y + 1, icon.width - 2, icon.height - 2);
        c.restore();
        DrawItemIcon(c, offer.name, { x: icon.x + 4, y: icon.y + 4, width: icon.width - 8, height: icon.height - 8 }, { frame: false });
        const owned = l.campaign.BagItems().find(item => item.name === offer.name)?.count ?? 0;
        const source = offer.source === 'equipped' ? 'EQUIPPED · ' : offer.source === 'buyback' ? 'SOLD · ' : '';
        f.Text(offer.name, rect.x + 44, rect.y + 16, { size: 10, weight: 700, color: RarityColor(offer.name), maxWidth: rect.width - 120 });
        const detail = EquipmentStats(offer.name) ? `${hud.ItemModifiers(offer.name)} · Δ ${hud.GearComparison(offer.name)}` : hud.ItemModifiers(offer.name);
        f.Text(`${source}OWNED ${owned} · ${detail}`, rect.x + 44, rect.y + 30, { size: 8, color: f.theme.muted, maxWidth: rect.width - 120 });
        f.Text(`${offer.price}G`, rect.x + rect.width - 10, rect.y + 23, { size: 11, weight: 700, align: 'right', color: f.theme.gold });
    }

    /** A click or tap on a row selects it; a second click on the selected row trades it. */
    HandlePointer(layout, start, count, pointer) {
        const input = Input.instance, mouse = input?.mouse;
        if (!mouse) return;
        const touch = input.touch?.GetStartedTouches?.()?.[0];
        if (!mouse.buttonsDown?.[0] && !touch) return;
        const point = touch ? Touch.ToScreen(touch.startPosition, this.hud.screen) : pointer;
        const index = layout.rows.findIndex(rect => Inside(point, rect));
        if (index < 0 || start + index >= count) return;
        if (start + index === this.hud.shopSelection) this.hud.ActivateShopOffer();
        else this.hud.shopSelection = start + index;
    }
}
