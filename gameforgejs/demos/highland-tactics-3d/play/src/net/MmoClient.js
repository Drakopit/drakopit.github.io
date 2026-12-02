/**
 * Client side of the Highland MMO protocol (see Drakopit/Highland.Server). JSON text frames
 * over one WebSocket: requests carry an `id` that the server copies into `re`; anything without
 * `re` is a push (presence, chat, kicked). No engine imports, so it is testable in Node.
 */

import { MmoError } from './MmoError.js';

export { MmoError };

export const NetworkModes = Object.freeze(['offline', 'lan', 'online']);
export const ProtocolVersion = 1;
/** WebSocket close code a server uses for a kick (signed in elsewhere, staff): never reconnect after it. */
export const KickedCode = 4001;
/** Waits between reconnect attempts (ms); the last repeats until `ReconnectBudgetMs` has passed. */
export const ReconnectDelays = Object.freeze([500, 1000, 2000, 4000, 8000]);
export const ReconnectBudgetMs = 60_000;

const PrivateIPv4 = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/**
 * True when the game runs for development or testing rather than for players: outside a web page
 * (Node tests, `file:`, the editor's `tauri:` origin), on localhost, `*.localhost`, a private LAN
 * address or `*.local` (the LAN dev server), or with `?dev=1`. `?dev=0` previews the player build
 * from a dev host.
 */
export function DevMode(location = globalThis.location) {
    if (!location?.protocol?.startsWith('http')) return true;
    const flag = new URLSearchParams(location.search ?? '').get('dev');
    if (flag !== null) return flag !== '0';
    const host = String(location.hostname ?? '').replace(/^\[|\]$/g, '').toLowerCase();
    return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host.endsWith('.local') || PrivateIPv4.test(host);
}

/**
 * The `network` section of config/game.config.json, with defaults for anything missing. Players
 * get Online only, on `onlineUrl`. Offline, LAN and a custom address are for development (see
 * `DevMode`, or `network.dev: true` for a dev build), and for a build with no `onlineUrl`.
 * `network.dev: false` is a player build wherever it runs: the desktop and mobile apps load the
 * game from `tauri.localhost` / `https://localhost`, which `DevMode` would take for development.
 */
export function NetworkConfig(config, location = globalThis.location) {
    const network = config?.network ?? {};
    const onlineUrl = typeof network.onlineUrl === 'string' ? network.onlineUrl.trim() : '';
    const dev = typeof network.dev === 'boolean' ? network.dev : DevMode(location);
    const modes = dev || !onlineUrl ? NetworkModes : Object.freeze(['online']);
    return {
        mode: modes.length === 1 ? 'online' : NetworkModes.includes(network.mode) ? network.mode : 'offline',
        lanPort: Number.isInteger(network.lanPort) && network.lanPort > 0 && network.lanPort < 65536 ? network.lanPort : 7878,
        onlineUrl,
        dev,
        modes,
    };
}

/** The address a mode starts with: LAN guesses the page's own host, Online uses the configured URL. */
export function DefaultServerUrl(mode, network, location = globalThis.location) {
    if (mode === 'lan') {
        const host = location?.protocol?.startsWith('http') && location.hostname ? location.hostname : '127.0.0.1';
        return `ws://${host}:${network.lanPort}/mmo`;
    }
    return mode === 'online' ? network.onlineUrl : '';
}

/**
 * Turns what the player typed into a WebSocket URL: adds `ws://` (or `wss://` on HTTPS pages)
 * and the `/mmo` path when they are missing. Throws a readable Error for anything unusable,
 * including a `ws://` address from an HTTPS page, which browsers block.
 */
export function NormalizeServerUrl(text, location = globalThis.location) {
    let value = String(text ?? '').trim();
    if (!value) throw new Error('Enter a server address.');
    const secure = location?.protocol === 'https:';
    if (!/^[a-z]+:\/\//i.test(value)) value = `${secure ? 'wss' : 'ws'}://${value}`;
    let url;
    try { url = new URL(value); }
    catch { throw new Error('That server address is not valid.'); }
    if (url.protocol === 'http:') url.protocol = 'ws:';
    if (url.protocol === 'https:') url.protocol = 'wss:';
    if (!['ws:', 'wss:'].includes(url.protocol)) throw new Error('Use a ws:// or wss:// address.');
    if (secure && url.protocol === 'ws:') throw new Error('This page is HTTPS, so it can only reach wss:// servers.');
    if (url.pathname === '/' || !url.pathname) url.pathname = '/mmo';
    return url.toString();
}

/** One connection to an MMO server: request/response by id, pushes by type, and a status. */
export class MmoClient {
    constructor(url, { WebSocketImpl = globalThis.WebSocket, timeout = 8000 } = {}) {
        if (!WebSocketImpl) throw new MmoError('This browser has no WebSocket support.');
        this.url = url;
        this.WebSocketImpl = WebSocketImpl;
        this.timeout = timeout;
        this.status = 'idle';
        this.socket = null;
        this.nextId = 1;
        this.pending = new Map();
        this.listeners = new Map();
        this.closing = false;
    }

    /** Opens the socket (again, after a drop: listeners stay) and resolves once the server says hello. */
    Connect() {
        if (this.status === 'open') return Promise.resolve(this);
        this.status = 'connecting';
        this.closing = false;
        return new Promise((resolve, reject) => {
            let settled = false;
            const fail = message => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                this.status = 'closed';
                try { this.socket?.close(); } catch { /* already closed */ }
                reject(new MmoError(message));
            };
            const timer = setTimeout(() => fail(`No answer from ${this.url}.`), this.timeout);
            try { this.socket = new this.WebSocketImpl(this.url); }
            catch (error) { fail(`Cannot reach ${this.url}: ${error.message}`); return; }
            this.socket.onmessage = event => {
                let message;
                try { message = JSON.parse(String(event.data)); }
                catch { return; }
                if (!settled && message?.t === 'hello') {
                    settled = true;
                    clearTimeout(timer);
                    if (message.version !== ProtocolVersion) {
                        this.status = 'closed';
                        this.socket.close();
                        reject(new MmoError(`Server protocol ${message.version} does not match this game (${ProtocolVersion}).`));
                        return;
                    }
                    this.status = 'open';
                    resolve(this);
                    return;
                }
                this.Receive(message);
            };
            this.socket.onerror = () => fail(`Cannot reach ${this.url}.`);
            this.socket.onclose = event => {
                if (!settled) { fail(`Cannot reach ${this.url}.`); return; }
                this.Closed('The connection to the server closed.', event?.code);
            };
        });
    }

    Receive(message) {
        if (!message || typeof message.t !== 'string') return;
        if (message.re !== undefined && message.re !== null && this.pending.has(message.re)) {
            const request = this.pending.get(message.re);
            this.pending.delete(message.re);
            clearTimeout(request.timer);
            if (message.t === 'error') request.reject(new MmoError(message.error ?? 'Server error.', message.for));
            else request.resolve(message);
            return;
        }
        this.Emit(message.t, message);
    }

    /** Sends `{t, ...payload}` and resolves with the reply, or rejects with an MmoError. */
    Request(t, payload = {}) {
        if (this.status !== 'open') return Promise.reject(new MmoError('Not connected to a server.'));
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new MmoError('The server did not answer in time.', t));
            }, this.timeout);
            this.pending.set(id, { resolve, reject, timer });
            this.socket.send(JSON.stringify({ ...payload, t, id }));
        });
    }

    /** Subscribes to a push type (or 'close'); returns the unsubscribe function. */
    On(type, listener) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(listener);
        return () => this.listeners.get(type)?.delete(listener);
    }

    Emit(type, message) {
        for (const listener of [...(this.listeners.get(type) ?? [])]) listener(message);
    }

    /**
     * The socket is gone. `final` when nobody should reconnect: the player signed out (`Close`)
     * or the server kicked them (`KickedCode`); a dropped network or a restarting server is not.
     */
    Closed(reason, code = null) {
        if (this.status === 'closed') return;
        this.status = 'closed';
        for (const request of this.pending.values()) {
            clearTimeout(request.timer);
            request.reject(new MmoError(reason));
        }
        this.pending.clear();
        this.Emit('close', { reason, code, final: this.closing || code === KickedCode });
    }

    Close() {
        this.closing = true;
        try { this.socket?.close(); } catch { /* already closed */ }
        this.Closed('Signed out.');
    }
}

/**
 * The signed-in session outlives scene changes (every zone and battle is a new level), so it
 * lives here rather than on a level. `null` means Offline.
 */
let current = null;

/** The signed-in session, also while it reconnects (its requests fail until it is back). */
export function ActiveSession() {
    return current && (current.client.status === 'open' || current.reconnecting) ? current : null;
}

/**
 * Starts the session. A connection that drops (not a sign-out, not a kick) reconnects by itself:
 * the client opens again after 0.5, 1, 2, 4 and then every 8 s for up to a minute, and sends
 * `resume` with the session token; the server kept the hero (and any battle) for that long.
 * The client emits `reconnecting` ({attempt, delay}) before each try, `resumed` (the server's
 * reply) when it is back and `lost` ({reason}) when it gives up.
 */
export function StartSession({ client, account, token, mode, address = null, reconnect = {} }) {
    // `lobby`: at character select (a resume then stays there instead of entering the world).
    current = { client, account, token, mode, address, lobby: false, reconnecting: null };
    RememberSession(current);
    const session = current;
    client.On('close', message => {
        if (current !== session) return;
        if (message.final || !session.token) {
            current = null;
            if (!message.final) client.Emit('lost', { reason: message.reason });
            return;
        }
        Reconnect(session, message.reason, reconnect);
    });
    return current;
}

const Sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function Reconnect(session, reason, { delays = ReconnectDelays, budgetMs = ReconnectBudgetMs, sleep = Sleep, now = () => Date.now() } = {}) {
    if (session.reconnecting) return;
    const started = now();
    const client = session.client;
    session.reconnecting = { attempt: 0, started };
    for (let attempt = 1; current === session; attempt++) {
        const delay = delays[Math.min(attempt - 1, delays.length - 1)];
        if (now() + delay - started > budgetMs) break;
        session.reconnecting.attempt = attempt;
        client.Emit('reconnecting', { attempt, delay, reason });
        await sleep(delay);
        if (current !== session) return;
        try {
            await client.Connect();
            const reply = await client.Request('resume', { token: session.token, ...(session.lobby ? { lobby: true } : {}) });
            if (current !== session) return;
            session.account = reply.account ?? session.account;
            session.token = reply.token ?? session.token;
            session.reconnecting = null;
            client.Emit('resumed', reply);
            return;
        }
        catch (error) {
            // The server answered but refused the token (expired, signed out elsewhere): stop here.
            if (client.status === 'open') {
                current = null;
                session.reconnecting = null;
                client.Emit('lost', { reason: error.message });
                client.Close();
                return;
            }
        }
    }
    if (current !== session) return;
    session.reconnecting = null;
    current = null;
    client.Emit('lost', { reason });
}

export function EndSession() {
    const session = current;
    current = null;
    ForgetSession();
    session?.client.Close();
}

/**
 * The session survives a reload of the same tab (sessionStorage, never localStorage: closing the
 * tab forgets it): its server, account and token, so the game can resume to character select
 * without the password. The password itself is never stored.
 */
export const SessionStorageKey = 'highland-session-v1';

function SessionStore() {
    try { return globalThis.sessionStorage ?? null; }
    catch { return null; }
}

export function RememberSession({ address, mode, account, token }) {
    if (!address || !token) return;
    try { SessionStore()?.setItem(SessionStorageKey, JSON.stringify({ address, mode, username: account?.username ?? null, token })); }
    catch { /* storage is optional */ }
}

/** @returns {{ address: string, mode: string, username: string | null, token: string } | null} */
export function RememberedSession() {
    try {
        const saved = JSON.parse(SessionStore()?.getItem(SessionStorageKey) ?? 'null');
        return saved && typeof saved.address === 'string' && typeof saved.token === 'string' ? saved : null;
    }
    catch { return null; }
}

export function ForgetSession() {
    try { SessionStore()?.removeItem(SessionStorageKey); }
    catch { /* storage is optional */ }
}
