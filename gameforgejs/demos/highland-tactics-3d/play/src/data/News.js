/**
 * What the title screen's News / Patch notes panel shows, newest first. Plain data: edit it with
 * each release (the product site, highlandtactics.com, carries the long form).
 */
export const NewsSite = 'highlandtactics.com';

export const News = Object.freeze([
    Object.freeze({
        date: '2026-12-02', kind: 'news', title: 'Three heroes per account',
        body: 'Character select is here: keep up to three heroes, switch between them from the game menu (Esc), and pick up where each one left off.',
    }),
    Object.freeze({
        date: '2026-11-30', kind: 'news', title: 'The Highland alpha is open',
        body: 'Highland Tactics is playable in the browser on a shared world. Register, choose a calling and meet other heroes in Hearthvale.',
    }),
]);

export const PatchNotes = Object.freeze([
    Object.freeze({
        date: '2026-12-02', version: 'alpha 0.4',
        lines: Object.freeze([
            'Character select: up to 3 heroes per account; delete asks for the hero\'s name.',
            'Game menu (Esc or Menu): resume, settings, help, character select, log out, change server.',
            'Skill and attribute points spent online are kept; offline play saves every change.',
            'Closing the game signs the hero out at once, and they leave their party.',
            'Unspent points show on the hero badge; panels keep the bottom bar.',
        ]),
    }),
    Object.freeze({
        date: '2026-11-30', version: 'alpha 0.3',
        lines: Object.freeze([
            'Level-1 starter pack: potions, gear and gold for every calling.',
            'Reconnects keep the hero (and any battle) for 30 seconds.',
        ]),
    }),
]);
