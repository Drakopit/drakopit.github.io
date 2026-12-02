import { MathExt, SoundEffects, SceneDocument, GameViewport } from 'gameforgejs/core';
import { GameObject } from 'gameforgejs/2d';
import { Level3D, OrthographicCamera, HeightGrid, SceneChunks, SceneManifest3D, SurfaceMaterial } from 'gameforgejs/3d';
import { BattleFromScene } from '../data/BattleScene.js';
import { BuildBattleUnits, HeroUnit, PlacementTiles } from '../data/BattleRoster.js';
import { HighlandCampaign, EquipmentSlot, ItemInfo, Attributes, AttributePointsPerLevel, VendorSpecialty } from '../data/HighlandCampaign.js';
import { FindExplorePath as FindPath } from '../data/ExplorePathfinding.js';
import { GetZone, IsArenaScene, LoadedArena, RouteLock } from '../data/WorldMaps.js';
import { ApplyGameData, GameDataSource, ResetGameDataSource } from '../data/GameData.js';
import { TacticalPawn } from '../entities/TacticalPawn.js';
import { HighlandEnvironment } from '../entities/HighlandEnvironment.js';
import { TerrainView } from '../rendering/TerrainView.js';
import { PortalGates } from '../rendering/PortalGates.js';
import { ChunkTiles, MapScale } from '../data/BattleRules.js';
import { TurnSystem } from '../components/TurnSystem.js';
import { TacticalControls } from '../input/TacticalControls.js';
import { TacticalHUD } from '../ui/TacticalHUD.js';
import { ControlSettings } from '../input/ControlModes.js';
import { HighlandActions } from '../data/HighlandActions.js';
import { ActiveSession, EndSession, ForgetSession, MmoClient, NetworkConfig, NormalizeServerUrl, RememberedSession, StartSession } from '../net/MmoClient.js';
import { CampaignFromServer, RemoteLink } from '../net/RemoteLink.js';
import { RemoteActions } from '../net/RemoteActions.js';
import { HeroNameProblem } from '../net/AccountRules.js';
import { ExistingSpawner, LocalSpawner, PackClock, ResetLocalSpawners } from '../data/LocalSpawns.js';

const NetworkStorageKey = 'highland-network-v1';
const SaveKey = 'highland-tactics-save-v1';

/**
 * The page's lifecycle, forwarded to whichever level is current (every zone and battle is a new
 * level): hiding the tab saves an offline hero; closing it (`pagehide`) also signs an online
 * hero out at once (`OnPageHidden`). A page restored from the back/forward cache reloads, so it
 * never keeps playing on a session the server already ended.
 */
let pageLevel = null;
function WatchPage(level) {
    pageLevel = level;
    if (WatchPage.installed || typeof globalThis.addEventListener !== 'function') return;
    WatchPage.installed = true;
    globalThis.addEventListener('pagehide', () => pageLevel?.OnPageHidden({ closing: true }));
    globalThis.addEventListener('pageshow', event => { if (event.persisted && WatchPage.left) globalThis.location?.reload(); });
    globalThis.document?.addEventListener?.('visibilitychange', () => {
        if (globalThis.document.visibilityState === 'hidden') pageLevel?.OnPageHidden();
    });
}

/** Scene composition and campaign transitions; combat rules remain in ECS components. */
export class HighlandLevel extends Level3D {
    constructor(sceneId = 'hearthvale') {
        super({ width: 1100, height: 760, usePhysics: false, clearColor: [0.09, 0.16, 0.2, 1] });
        this.id = sceneId;
        this.sceneId = sceneId;
        this.caption = 'Highland Tactics 3D';
        this.actions = new HighlandActions(this);
    }

    BuildScene() {
        let settings = this.sceneParams.controlSettings;
        let settingsError = null;
        if (!settings) {
            try {
                const saved = globalThis.localStorage?.getItem('highland-control-settings-v1');
                if (saved) settings = JSON.parse(saved);
                settings = ControlSettings(settings?.mode ?? 'PC', settings);
            }
            catch (error) {
                settings = ControlSettings();
                settingsError = `Control settings could not be loaded: ${error.message}`;
            }
        }
        this.controlSettings = ControlSettings(settings.mode, settings);
        WatchPage(this);
        // Single-hero MMORPG mode: companions/party control stay in the code behind this flag
        // (config/game.config.json → gameplay.partyControlEnabled) for future party or mercenary support.
        this.partyControlEnabled = this.context.config?.gameplay?.partyControlEnabled === true;
        // Local play (Offline mode, local saves, playing on after the server is lost) is for
        // development; a player build is Online only (see NetworkConfig and DevMode).
        this.localPlay = NetworkConfig(this.context.config).modes.includes('offline');
        // Skills, items, shops, maps and arenas come from data/snapshot.json offline, and from the
        // server's tables once signed in (see SignIn).
        if (!GameDataSource()) {
            const snapshot = this.context.assets.jsons['game-data'];
            if (!snapshot) throw new Error('Highland game data (data/snapshot.json) is missing from resources.json.');
            ApplyGameData(snapshot, 'snapshot');
        }
        const document = this.context.assets.jsons[this.sceneId];
        if (!document) throw new Error(`Highland scene "${this.sceneId}" is missing from resources.json.`);
        const prefabs = SceneDocument.LoadedPrefabs(this.context.assets);
        const sceneDocument = new SceneDocument(document, { prefabs });
        this.sceneDocument = sceneDocument;
        // Arena scenes (each zone's <zone>-arena, or the shared battlefield) are battles.
        this.isBattleScene = IsArenaScene(this.sceneId, document);
        const zoneId = this.isBattleScene ? this.sceneParams.zoneId : this.sceneId;
        if (!zoneId) throw new Error(`The arena scene "${this.sceneId}" needs a zoneId and campaign in sceneParams.`);
        this.arenaId = this.isBattleScene ? this.sceneId : LoadedArena(zoneId, this.context.assets.jsons);
        this.battleData = BattleFromScene(this.context.assets.jsons[this.arenaId]);
        this.battleGrid = new HeightGrid(this.battleData.heights);
        const zoneDocument = this.context.assets.jsons[zoneId];
        this.zone = GetZone(zoneId, zoneDocument);
        this.campaign = this.sceneParams.campaign
            ? HighlandCampaign.FromSave(this.sceneParams.campaign)
            : new HighlandCampaign();
        if (!this.sceneParams.campaign) this.campaign.CreateCharacter('vanguard');
        this.campaign.zoneId = zoneId;
        const entry = this.isBattleScene ? null : this.sceneParams.entry ?? this.zone.spawn;
        if (entry) {
            this.campaign.hero.col = entry.col;
            this.campaign.hero.row = entry.row;
        }
        this.grid = this.isBattleScene ? this.battleGrid : new HeightGrid(this.zone.heights);
        this.exploring = this.isBattleScene ? 'battle' : this.sceneParams.campaign ? 'explore' : 'creation';
        this.returnPosition = this.sceneParams.returnPosition ?? null;

        const renderData = this.isBattleScene
            ? { ...document, nodes: document.nodes.filter(node => node.layer !== 'units') }
            : document;
        const renderDocument = new SceneDocument(renderData, { prefabs });
        this.sceneContent = SceneManifest3D.Create(renderDocument.ToManifest3D(), {
            aspect: this.width / this.height,
            assets: this.context.assets,
            // Terrain and structures are static: one instanced draw per material (model part) and 16x16-tile chunk.
            batch: { layers: ['tiles', 'terrain-detail', 'structures'], chunkSize: ChunkTiles * MapScale.tile },
        });
        this.scene = this.sceneContent.scene;
        // Exploration zones stream their 16x16-tile chunks around the camera (see UpdateCamera).
        this.chunks = this.isBattleScene ? null : SceneChunks.FromContent(this.sceneContent);
        // The zone's portal gates (highland_portal prefab instances) breathe in their route colour.
        this.portalGates = this.isBattleScene ? null : new PortalGates(this.sceneContent, renderDocument);
        this.camera = new OrthographicCamera({
            position: sceneDocument.settings.camera.position,
            target: sceneDocument.settings.camera.target,
            viewHeight: this.isBattleScene ? 16 : 13,
            far: 100,
        });
        this.scene.Remove(this.sceneContent.camera);
        this.scene.Add(this.camera);
        const surfaces = [...new Set([...this.sceneContent.nodes.values()]
            .flatMap(node => node.materials ?? [])
            .filter(material => material instanceof SurfaceMaterial))];
        const waterNode = sceneDocument.Nodes().find(node => sceneDocument.Component(node, 'Data')?.kind === 'water');
        const water = waterNode ? this.sceneContent.nodes.get(waterNode.id)?.materials?.[0] ?? null : null;

        this.turn = new TurnSystem(this.grid, [], null);
        this.turn.enabled = false;
        this.turn.phase = this.isBattleScene ? 'command' : 'explore';
        this.turn.message = this.isBattleScene ? '' : this.exploring === 'creation'
            ? 'Choose a calling to begin your journey.'
            : `${this.zone.name} · ${this.zone.subtitle}`;
        if (settingsError) this.turn.message = settingsError;
        if (this.sceneParams.notice && this.exploring === 'creation') this.turn.message = String(this.sceneParams.notice);
        const director = new GameObject();
        this.sound = director.AddComponent(new SoundEffects(this.context.services.get('audio')));
        this.turn.sound = this.sound;
        director.AddComponent(this.turn);
        this.AddEntity(director);

        this.terrain = this.AddEntity(new TerrainView(this.scene, this.grid));
        this.environment = this.AddEntity(new HighlandEnvironment(this.scene, this.grid, surfaces, water));
        this.pawns = [];
        if (this.isBattleScene) {
            this.InitializeBattle(this.sceneParams.encounterId, this.sceneParams.pack);
        }
        else {
            this.player = this.AddEntity(new TacticalPawn(this.grid, this.scene, this.HeroDefinition()));
            this.pawns = [this.player];
            this.vendors = this.CreateVendors();
            this.shopkeeper = this.vendors[0] ?? null;
            this.groupLeaders = this.CreateGroupLeaders();
        }
        this.hoveredEncounter = null;
        this.exploreRoute = null;

        this.hud = new TacticalHUD(this);
        this.controls = new TacticalControls(this);
        this.cameraStep = 0;
        this.cameraAngle = Math.PI / 4;
        this.cameraViewTarget = 13;
        this.releaseViewport = GameViewport.Bind(this.ui.Screen, { maxWidth: 1440, onResize: () => GameViewport.Align(this.ui.Screen, this.screen3D) });
        const session = ActiveSession();
        this.signedIn = Boolean(session);
        // Character select (signed in, not in the world): the slots came with the scene, or are asked for.
        this.lobby = this.exploring === 'creation' && session ? this.sceneParams.lobby ?? null : null;
        this.creatingHero = false;
        if (session) session.lobby = this.exploring === 'creation';
        if (this.lobby) {
            this.hud.characterSelect.Reset();
            this.turn.message = this.sceneParams.notice ? String(this.sceneParams.notice) : '';
        }
        else if (this.exploring === 'creation' && session) this.RefreshLobby();
        // A reload of a signed-in tab: back to character select without the password.
        if (this.exploring === 'creation' && !session) this.ResumeRemembered();
        if (session && this.exploring !== 'creation') {
            this.remote = new RemoteLink(this, session);
            this.actions = new RemoteActions(this, this.remote);
            // The server has no turn timer, so the browser must not pass turns on its own.
            if (this.exploring === 'battle') this.turn.turnLimit = 0;
            this.remote.Attach();
        }
    }

    // ---------- online / LAN ----------

    /** Last server address and username per mode (never the password). */
    NetworkMemory() {
        try { return JSON.parse(globalThis.localStorage?.getItem(NetworkStorageKey) ?? '{}') ?? {}; }
        catch { return {}; }
    }

    /**
     * Connects to an MMO server and signs in (or registers). A hero saved on the server enters its
     * zone at once; a new account goes on to character creation.
     */
    async SignIn({ mode, address, username, password, register = false }) {
        if (this.exploring !== 'creation' || this.networkBusy) return false;
        let client = null;
        this.networkBusy = true;
        try {
            const url = NormalizeServerUrl(address);
            this.turn.message = `Connecting to ${url}…`;
            client = new MmoClient(url);
            await client.Connect();
            // `lobby`: stop at character select (an older server ignores it and enters the world).
            const reply = await client.Request(register ? 'register' : 'login', { username, password, lobby: true });
            // The server's tables are the live game data (skills, items, shops, maps, arenas). A server
            // without them (an older build) leaves the snapshot in place.
            const data = await client.Request('data').catch(() => null);
            if (data?.data) ApplyGameData(data.data, 'server');
            StartSession({ client, account: reply.account, token: reply.token, mode, address });
            try {
                const memory = this.NetworkMemory();
                memory[mode] = { address, username };
                globalThis.localStorage?.setItem(NetworkStorageKey, JSON.stringify(memory));
            }
            catch { /* storage is optional */ }
            this.signedIn = true;
            this.sound.Play('success');
            if (reply.save) {
                this.EnterServerZone(reply.save);
                return true;
            }
            if (Array.isArray(reply.characters)) {
                this.ShowLobby(reply);
                return true;
            }
            this.turn.message = `Signed in as ${reply.account.username} · name your hero and choose a calling.`;
            return true;
        }
        catch (error) {
            client?.Close();
            this.turn.message = `Sign-in failed: ${error.message}`;
            this.sound.Play('warning');
            return false;
        }
        finally {
            this.networkBusy = false;
        }
    }

    SignOut() {
        return this.LogOut();
    }

    // ---------- character select ----------

    /** Shows character select with the server's slots (`characters` / `session` reply). */
    ShowLobby(reply) {
        const session = ActiveSession();
        if (session) session.lobby = true;
        this.lobby = { account: session?.account?.username ?? reply.account?.username ?? '', characters: reply.characters ?? [], max: reply.max ?? 3 };
        this.creatingHero = this.lobby.characters.length === 0;
        this.hud.characterSelect.Reset();
        this.hud.nameField.SetActive(false);
        this.turn.message = this.creatingHero ? 'Name your first hero and choose a calling.' : '';
        return true;
    }

    /** Asks the server for the slots again (after a scene change into the title screen). */
    async RefreshLobby() {
        const session = ActiveSession();
        if (!session || this.networkBusy) return false;
        try {
            return this.ShowLobby(await session.client.Request('characters.list'));
        }
        catch (error) {
            this.turn.message = `Could not load your heroes: ${error.message}`;
            return false;
        }
    }

    /** A reload of a tab that was signed in: resume the session (this tab only) at character select. */
    async ResumeRemembered() {
        const saved = RememberedSession();
        if (!saved || this.networkBusy || this.signedIn) return false;
        let client = null;
        this.networkBusy = true;
        this.resuming = true;
        try {
            client = new MmoClient(NormalizeServerUrl(saved.address));
            await client.Connect();
            const reply = await client.Request('resume', { token: saved.token, lobby: true });
            const data = await client.Request('data').catch(() => null);
            if (data?.data) ApplyGameData(data.data, 'server');
            StartSession({ client, account: reply.account, token: reply.token ?? saved.token, mode: saved.mode, address: saved.address });
            this.signedIn = true;
            if (reply.save) return this.EnterServerZone(reply.save);
            return this.ShowLobby(reply);
        }
        catch {
            // Expired or refused: sign in again (the form keeps the username).
            client?.Close();
            ForgetSession();
            this.turn.message = '';
            return false;
        }
        finally {
            this.networkBusy = false;
            this.resuming = false;
        }
    }

    /** Enters the world with one of the account's heroes. */
    async PlayCharacter(characterId) {
        const session = ActiveSession();
        if (!session || this.networkBusy) return false;
        this.networkBusy = true;
        try {
            const reply = await session.client.Request('character.select', { character: characterId });
            session.lobby = false;
            this.sound?.Play?.('success');
            return this.EnterServerZone(reply.save);
        }
        catch (error) {
            this.turn.message = `Could not enter the world: ${error.message}`;
            this.sound?.Play?.('warning');
            return false;
        }
        finally {
            this.networkBusy = false;
        }
    }

    /** An empty slot: name and calling for a new hero. */
    NewCharacter() {
        if (!this.lobby) return false;
        if (this.lobby.characters.length >= this.lobby.max) {
            this.turn.message = `An account keeps ${this.lobby.max} heroes · delete one to make room.`;
            return false;
        }
        this.creatingHero = true;
        this.hud.nameField.SetText('');
        this.turn.message = 'Name your hero and choose a calling.';
        return true;
    }

    /** From hero creation back to the slots. */
    BackToCharacterSelect() {
        if (!this.lobby) return false;
        this.creatingHero = false;
        this.hud.nameField.SetActive(false);
        this.turn.message = '';
        return true;
    }

    /** Deletes a hero; the server checks the typed name too. */
    async DeleteCharacter(characterId, name, shown = name) {
        const session = ActiveSession();
        if (!session || this.networkBusy) return false;
        this.networkBusy = true;
        try {
            const reply = await session.client.Request('character.delete', { character: characterId, name });
            this.ShowLobby(reply);
            this.creatingHero = false;
            this.turn.message = `${shown} was deleted.`;
            return true;
        }
        catch (error) {
            this.turn.message = `Could not delete: ${error.message}`;
            this.sound?.Play?.('warning');
            return false;
        }
        finally {
            this.networkBusy = false;
        }
    }

    /** Game menu → Character select: the hero leaves the world (saved by the server), the account stays signed in. */
    async LeaveToCharacterSelect() {
        const session = ActiveSession();
        if (!session || this.networkBusy || this.exploring === 'battle') return false;
        this.networkBusy = true;
        try {
            const reply = await session.client.Request('world.leave');
            session.lobby = true;
            this.remote?.Detach();
            this.remote = null;
            ResetLocalSpawners();
            this.LoadScene('hearthvale', { controlSettings: this.controlSettings, lobby: { account: session.account?.username ?? '', characters: reply.characters ?? [], max: reply.max ?? 3 } });
            return true;
        }
        catch (error) {
            this.turn.message = `Could not leave the world: ${error.message}`;
            return false;
        }
        finally {
            this.networkBusy = false;
        }
    }

    /**
     * Log out: the server ends the session (the hero leaves at once, no reconnect grace) and the
     * game returns to the title screen. Offline, the adventure is saved first.
     */
    async LogOut({ notice = 'Signed out.' } = {}) {
        const session = ActiveSession();
        if (!session) {
            if (this.exploring !== 'creation') {
                this.AutoSave();
                this.LoadScene('hearthvale', { controlSettings: this.controlSettings, notice: this.localPlay === false ? notice : 'Adventure saved.' });
            }
            return true;
        }
        this.networkBusy = true;
        try { await Promise.race([session.client.Request('logout'), new Promise(resolve => setTimeout(resolve, 1500))]); }
        catch { /* the socket closing ends the session anyway */ }
        finally { this.networkBusy = false; }
        this.remote?.Detach();
        this.remote = null;
        EndSession();
        ResetLocalSpawners();
        ResetGameDataSource();
        this.signedIn = false;
        this.lobby = null;
        this.creatingHero = false;
        if (this.exploring === 'creation') this.turn.message = notice;
        else this.LoadScene('hearthvale', { controlSettings: this.controlSettings, notice });
        return true;
    }

    /** Log out, then pick a server: the title screen's form, with the address field focused in development. */
    async ChangeServer() {
        await this.LogOut({ notice: 'Choose a server and sign in.' });
        const network = this.hud?.network;
        if (this.exploring === 'creation' && network && !network.Locked) {
            if (network.mode === 'offline') network.SetMode(network.network.modes.find(mode => mode !== 'offline') ?? network.mode);
            network.Focus(network.address);
        }
        return true;
    }

    /** Creates the hero on the server, then enters the world with the server's save. */
    async CreateRemoteCharacter(archetype, name) {
        const session = ActiveSession();
        if (!session || this.networkBusy) return false;
        // Online heroes are named by their player: no default name, no placeholder text.
        const problem = HeroNameProblem(name);
        if (problem) {
            this.turn.message = problem;
            this.sound?.Play?.('warning');
            return false;
        }
        this.networkBusy = true;
        try {
            const reply = await session.client.Request('character.create', { archetype, name: String(name).trim() });
            this.EnterServerZone(reply.save);
            return true;
        }
        catch (error) {
            this.turn.message = `Character creation failed: ${error.message}`;
            return false;
        }
        finally {
            this.networkBusy = false;
        }
    }

    /** Loads the zone a server save stands in, exactly where the server put the hero. */
    EnterServerZone(save) {
        const campaign = CampaignFromServer(save);
        this.campaign = campaign;
        this.hud.panel = null;
        this.hud.nameField.SetActive(false);
        this.LoadScene(campaign.zoneId, {
            campaign: campaign.SaveData(),
            entry: { col: campaign.hero.col, row: campaign.hero.row },
            controlSettings: this.controlSettings,
        });
        return true;
    }

    /** Replaces the local campaign with the server's; the hero keeps walking unless `position`. */
    ApplyServerSave(save, { position = false } = {}) {
        if (this.exploring !== 'explore' || !save) return;
        const stats = this.player?.stats;
        this.campaign = CampaignFromServer(save, position || !stats ? null : { col: stats.col, row: stats.row, facing: stats.facing });
        this.campaign.zoneId = this.zone.id;
        if (position && stats) {
            stats.col = this.campaign.hero.col;
            stats.row = this.campaign.hero.row;
            this.player.travel.Snap();
            this.exploreRoute = null;
        }
        this.SyncEquipmentToPlayer();
        if (stats) stats.unlockedSkills = [...this.campaign.unlockedSkills];
    }

    /**
     * The connection is gone for good (reconnecting gave up, or a kick). A player build returns to
     * the sign-in screen; in development the hero keeps playing locally (nothing is saved to the
     * server any more).
     */
    OnRemoteLost(reason = 'The connection to the server closed.') {
        if (this.localPlay === false) {
            this.remote?.Detach();
            this.remote = null;
            EndSession();
            ResetLocalSpawners();
            ResetGameDataSource();
            this.signedIn = false;
            this.LoadScene('hearthvale', { controlSettings: this.controlSettings, notice: `${String(reason).replace(/[.\s]*$/, '.')} Sign in again to continue.` });
            return;
        }
        this.remote?.Detach();
        this.remote = null;
        this.signedIn = false;
        this.actions = new HighlandActions(this);
        // The server's packs go with it; this browser's spawner takes over.
        if (this.serverSpawns && this.exploring === 'explore') {
            for (const pawn of [...this.groupLeaders]) this.RemovePack(pawn.pack?.id);
            this.CreateGroupLeaders();
        }
    }

    CreateGhost(definition) {
        if (this.exploring !== 'explore') return null;
        return this.AddEntity(new TacticalPawn(this.grid, this.scene, definition));
    }

    RemoveGhost(pawn) {
        this.RemoveEntity(pawn);
    }

    GhostPath(ghost, target) {
        if (ghost.travel.path.length) ghost.travel.Snap();
        const occupied = new Set((this.zone.structures ?? []).map(structure => this.grid.Key(structure)));
        return FindPath(this.grid, ghost.stats, target, occupied);
    }

    HeroDefinition() {
        return HeroUnit(this.campaign);
    }

    SetControlSettings(settings) {
        this.controlSettings = ControlSettings(settings.mode, settings);
        // A mode chosen mid-turn applies now: the ring re-reads autoRadial on the next frame.
        if (this.hud) this.hud.wasBattleCommand = false;
        try {
            if (!globalThis.localStorage) throw new Error('browser storage is unavailable');
            globalThis.localStorage.setItem('highland-control-settings-v1', JSON.stringify(this.controlSettings));
            this.turn.message = `${this.controlSettings.mode} controls selected.`;
        }
        catch (error) {
            this.turn.message = `Control settings apply for this session, but could not be saved: ${error.message}`;
        }
    }

    CreateShopkeeper(vendor = this.zone.vendors?.[0]) {
        if (!vendor) return null;
        return this.AddEntity(new TacticalPawn(this.grid, this.scene, {
            id: `vendor-${vendor.id}`,
            name: vendor.name,
            vendorId: vendor.id,
            specialty: vendor.specialty,
            greeting: vendor.greeting,
            team: 'neutral',
            col: vendor.col,
            row: vendor.row,
            facing: 2,
            hp: 1,
            maxHp: 1,
            speed: 1,
            attack: 0,
            defense: 0,
            model: vendor.model,
            color: { weapon: '#b95b45', armor: '#718a9f', consumable: '#6aa46f', rest: '#9a72aa', bank: '#c9a640' }[vendor.specialty],
            visualStyle: vendor.specialty,
        }));
    }

    CreateVendors() {
        return (this.zone.vendors ?? []).map(vendor => this.CreateShopkeeper(vendor));
    }

    /**
     * The zone's packs as pawns: from this browser's spawner (see LocalSpawns), until a server that
     * runs its own sends them (`UseServerSpawns`).
     */
    CreateGroupLeaders() {
        this.groupLeaders = [];
        this.serverSpawns = false;
        this.packSpawner = this.zone.encounters?.length ? LocalSpawner(this.zone, this.grid, this.campaign.clearedZones) : null;
        if (!this.packSpawner) return this.groupLeaders;
        const now = PackClock();
        for (const pack of this.packSpawner.List(now)) this.AddPack(pack);
        this.ApplySpawns(this.packSpawner.Tick(now, [this.player.stats]));
        return this.groupLeaders;
    }

    /** A pack's pawn: its encounter's leader model, standing for the whole (varied) pack. */
    CreatePackPawn(pack, authoritative = false) {
        const encounter = this.zone.encounters?.find(entry => entry.id === pack.encounterId);
        if (!encounter) return null;
        const pawn = this.AddEntity(new TacticalPawn(this.grid, this.scene, {
            id: `pack-${pack.id}`,
            name: encounter.name,
            encounterId: encounter.id,
            team: 'neutral',
            col: pack.col,
            row: pack.row,
            facing: 2,
            hp: 1,
            maxHp: 1,
            speed: 1,
            attack: 0,
            defense: 0,
            model: encounter.leaderModel,
            weapon: { 'skeleton-warrior': 'highland-sword', 'skeleton-mage': 'highland-wand' }[encounter.leaderModel],
            color: { golem: '#b88463', slime: '#82bf81', wolf: '#66758b', wisp: '#c7764e' }[encounter.leaderStyle],
            visualStyle: encounter.leaderStyle,
        }));
        /** The pack as the spawner sees it; `authoritative` when a server runs it. */
        pawn.pack = { ...pack, authoritative };
        return pawn;
    }

    PackPawn(packId) {
        return this.groupLeaders?.find(pawn => pawn.pack?.id === packId) ?? null;
    }

    AddPack(pack, authoritative = false) {
        this.RemovePack(pack.id);
        const pawn = this.CreatePackPawn(pack, authoritative);
        if (pawn) this.groupLeaders.push(pawn);
        return pawn;
    }

    RemovePack(packId) {
        const index = this.groupLeaders?.findIndex(pawn => pawn.pack?.id === packId) ?? -1;
        if (index < 0) return;
        this.RemoveEntity(this.groupLeaders.splice(index, 1)[0]);
    }

    /** A pack steps (one tile, animated) or, when it moved further while unseen, appears there. */
    MovePack({ id, col, row, stars }) {
        const pawn = this.PackPawn(id);
        if (!pawn) return;
        Object.assign(pawn.pack, { col, row }, stars === undefined ? {} : { stars });
        if (pawn.travel.path.length) pawn.travel.Snap();
        const path = FindPath(this.grid, pawn.stats, { col, row });
        if (path?.length === 1) pawn.travel.Follow(path);
        else {
            pawn.stats.col = col;
            pawn.stats.row = row;
            pawn.travel.Snap();
        }
    }

    /** `spawn.add` / `spawn.move` / `spawn.gone` events, from the local spawner or the server. */
    ApplySpawns(events, authoritative = false) {
        for (const event of events) {
            if (event.t === 'spawn.add') this.AddPack(event.pack, authoritative);
            else if (event.t === 'spawn.move') this.MovePack(event);
            else if (event.t === 'spawn.gone') this.RemovePack(event.id);
        }
    }

    /** The server runs this zone's packs: its list replaces the local ones. */
    UseServerSpawns(packs) {
        if (this.exploring !== 'explore' || !Array.isArray(packs)) return;
        for (const pawn of [...(this.groupLeaders ?? [])]) this.RemovePack(pawn.pack?.id);
        this.groupLeaders ??= [];
        this.packSpawner = null;
        this.serverSpawns = true;
        for (const pack of packs) this.AddPack(pack, true);
    }

    ApplyServerSpawns(events) {
        if (this.serverSpawns && this.exploring === 'explore') this.ApplySpawns(events, true);
    }

    GroupLeaders() {
        return this.groupLeaders ?? [this.groupLeader].filter(Boolean);
    }

    GroupAt(tile) {
        return this.GroupLeaders().find(group => tile?.col === group.stats.col && tile?.row === group.stats.row) ?? null;
    }

    GroupNear(tile) {
        return this.GroupLeaders().find(group =>
            Math.abs(tile.col - group.stats.col) + Math.abs(tile.row - group.stats.row) <= 1) ?? null;
    }

    /** Packs appear, roam and age on the local spawner's clock (paused while the hero walks or reads a panel). */
    UpdatePacks() {
        if (this.exploring !== 'explore' || !this.packSpawner || this.hud.panel || this.player.travel.path.length) return;
        this.ApplySpawns(this.packSpawner.Tick(PackClock(), [this.player.stats]));
    }

    /** The pack a battle is fought against leaves the map (null: a scripted battle, no pack). */
    EngagePack(packId) {
        const pawn = this.PackPawn(packId);
        if (!pawn) return null;
        if (pawn.pack.authoritative) return { ...pawn.pack };
        const pack = this.packSpawner?.Engage(packId, PackClock()) ?? null;
        this.RemovePack(packId);
        return pack;
    }

    /** The battle is over: a lost one puts the pack back (stars kept), a won one leaves its timed replacement. */
    ReleasePack(won) {
        if (!this.pack || this.packReleased || this.pack.authoritative) return;
        this.packReleased = true;
        ExistingSpawner(this.zone.id)?.Release(this.pack.id, { won }, PackClock());
    }

    GetVendorAtTile(tile) {
        const vendors = this.vendors?.length ? this.vendors : [this.shopkeeper].filter(Boolean);
        return vendors.find(vendor => tile?.col === vendor.stats.col && tile?.row === vendor.stats.row) ?? null;
    }

    IsShopkeeperTile(tile) {
        return Boolean(this.GetVendorAtTile(tile));
    }

    NearestVendor() {
        const vendors = this.vendors?.length ? this.vendors : [this.shopkeeper].filter(Boolean);
        if (!this.player || !vendors.length || this.zone.id !== 'hearthvale') return null;
        return vendors
            .map(vendor => ({
                vendor,
                distance: Math.abs(this.player.stats.col - vendor.stats.col) + Math.abs(this.player.stats.row - vendor.stats.row),
            }))
            .sort((a, b) => a.distance - b.distance)[0];
    }

    CanInteractShopkeeper(vendor = null) {
        return vendor
            ? Math.abs(this.player.stats.col - vendor.stats.col) + Math.abs(this.player.stats.row - vendor.stats.row) <= 1
            : this.NearestVendor()?.distance <= 1;
    }

    InteractShopkeeper(vendor = null) {
        if (this.zone.id !== 'hearthvale' || !(this.vendors?.length || this.shopkeeper)) return false;
        const nearest = this.NearestVendor();
        vendor = vendor ?? (nearest?.distance <= 1 ? nearest.vendor : null);
        if (!vendor || Math.abs(this.player.stats.col - vendor.stats.col) + Math.abs(this.player.stats.row - vendor.stats.row) > 1) {
            this.turn.message = 'Move next to a Hearthvale vendor to trade.';
            return false;
        }
        this.activeVendor = vendor;
        if (vendor.stats.specialty === 'bank') return this.VisitBanker(vendor);
        this.hud.shopTab = 'buy';
        this.hud.shopPage = 0;
        this.hud.shopSelection = 0;
        this.hud.merchantTab = this.hud.FirstMerchantTab?.(vendor.stats.specialty) ?? null;
        this.hud.panelPointer = null;
        this.hud.panel = this.hud.panel === 'shop' ? null : 'shop';
        this.turn.message = this.hud.panel ? `${vendor.stats.name}: ${vendor.stats.greeting}` : 'You leave the vendor.';
        this.sound.Play('select');
        return true;
    }

    /**
     * The Banker keeps a vault on the server for each online hero: talking to them opens it and
     * logs what it holds. Offline heroes have no vault.
     */
    VisitBanker(vendor) {
        this.hud.panel = null;
        this.turn.message = `${vendor.stats.name}: ${vendor.stats.greeting}`;
        this.sound.Play('select');
        if (this.remote) this.remote.OpenBank();
        else this.hud.RecordLog?.(`${vendor.stats.name}: Vaults are kept for heroes in the online world.`);
        return true;
    }

    ApproachShopkeeper(vendor = this.GetVendorAtTile(this.turn.cursor) ?? this.shopkeeper) {
        if (!vendor) return false;
        if (Math.abs(this.player.stats.col - vendor.stats.col) + Math.abs(this.player.stats.row - vendor.stats.row) <= 1)
            return this.InteractShopkeeper(vendor);
        const trader = vendor.stats;
        const neighbors = [[0, -1], [1, 0], [0, 1], [-1, 0]]
            .map(([dx, dy]) => this.grid.Get(trader.col + dx, trader.row + dy))
            .filter(Boolean)
            .map(tile => ({ tile, path: this.FindExplorePath(tile) }))
            .filter(entry => entry.path?.length)
            .sort((a, b) => a.path.length - b.path.length);
        if (!neighbors.length) {
            this.turn.message = 'There is no clear path to the trader.';
            return false;
        }
        return this.MoveExplore(neighbors[0].tile);
    }

    CreateCharacter(archetype, name) {
        if (this.exploring === 'creation' && this.signedIn) return this.CreateRemoteCharacter(archetype, name);
        if (this.exploring === 'creation' && this.localPlay === false) {
            this.turn.message = 'Sign in to create your hero.';
            return;
        }
        if (this.exploring !== 'creation' || !this.campaign.CreateCharacter(archetype)) return;
        this.campaign.hero.name = String(name ?? '').trim().slice(0, 20) || 'Highland Recruit';
        this.campaign.hero.col = this.zone.spawn.col;
        this.campaign.hero.row = this.zone.spawn.row;
        this.RemoveEntity(this.player);
        this.player = this.AddEntity(new TacticalPawn(this.grid, this.scene, this.HeroDefinition()));
        this.pawns = [this.player];
        this.exploring = 'explore';
        this.turn.phase = 'explore';
        this.turn.message = 'Explore Hearthvale. Follow the gold beacon to Mistfell Pass.';
        this.turn.cursor = { col: this.player.stats.col, row: this.player.stats.row };
        this.hud.panel = null;
        this.hud.nameField.SetActive(false);
        this.controls?.SuppressNextWorldClick();
        this.AutoSave();
        this.sound.Play('success');
    }

    SaveGame() {
        if (this.exploring !== 'explore') return false;
        if (this.remote) {
            this.turn.message = 'Online heroes are saved on the server after every change.';
            return true;
        }
        try {
            this.WriteLocalSave();
            this.turn.message = 'Adventure saved on this browser.';
            return true;
        }
        catch (error) {
            this.turn.message = `Save failed: ${error.message}`;
            return false;
        }
    }

    /** Writes the campaign to this browser's save; throws when storage is unavailable or full. */
    WriteLocalSave({ sync = true } = {}) {
        if (sync && this.player && this.exploring === 'explore') this.campaign.SyncHero(this.player.stats);
        globalThis.localStorage.setItem(SaveKey, JSON.stringify(this.campaign.SaveData()));
    }

    /**
     * Keeps an offline hero's browser save in step after every change (a point spent, a skill
     * learned, a purchase, a battle, a road travelled), so closing the tab loses nothing. Online,
     * the server saves; a player build never plays locally.
     */
    AutoSave(options) {
        if (this.remote || this.localPlay === false || !this.campaign?.hero || ['creation', 'travel'].includes(this.exploring)) return false;
        try {
            this.WriteLocalSave(options);
            return true;
        }
        catch {
            return false;
        }
    }

    /** A campaign change: online it goes to the server (whose save wins), offline it is saved here. */
    Commit(type, payload = {}) {
        if (this.remote) return this.remote.Change(type, payload);
        this.AutoSave();
        return Promise.resolve(null);
    }

    /**
     * The tab is hidden (`closing` false) or closing: an offline hero is saved; a closing tab
     * tells the server to sign the hero out now (`leave`), so it does not linger for the
     * reconnect grace period (or keep its party).
     */
    OnPageHidden({ closing = false } = {}) {
        this.AutoSave();
        const session = ActiveSession();
        if (!closing || !session || session.client.status !== 'open') return;
        session.client.Request('leave').catch(() => {});
        WatchPage.left = true;
    }

    ContinueGame() {
        if (this.exploring !== 'creation' || this.signedIn || this.localPlay === false) return false;
        let campaign;
        try {
            const saved = globalThis.localStorage.getItem(SaveKey);
            if (!saved) throw new Error('No saved adventure found.');
            campaign = HighlandCampaign.FromSave(JSON.parse(saved));
        }
        catch (error) {
            this.turn.message = `Continue failed: ${error.message}`;
            return false;
        }
        this.campaign = campaign;
        this.LoadZone(campaign.zoneId, { col: campaign.hero.col, row: campaign.hero.row });
        this.hud.panel = null;
        this.hud.nameField.SetActive(false);
        this.controls?.SuppressNextWorldClick();
        this.sound.Play('success');
        this.turn.message = 'Saved adventure restored.';
        return true;
    }

    LoadZone(zoneId, entry) {
        const zone = GetZone(zoneId, this.context.assets.jsons[zoneId]);
        const position = entry ?? zone.spawn;
        if (zone.heights[position.row]?.[position.col] === undefined)
            throw new RangeError(`Entry tile is outside the authored ${zoneId} scene.`);
        if (this.zone?.id && this.zone.id !== zoneId)
            for (const encounter of zone.otherEncounters ?? [])
                this.campaign.clearedZones.delete(encounter.id);
        if (this.player && ['explore', 'battle'].includes(this.exploring))
            this.campaign.SyncHero(this.player.stats);
        this.campaign.zoneId = zoneId;
        this.campaign.hero.col = position.col;
        this.campaign.hero.row = position.row;
        this.AutoSave({ sync: false });
        this.LoadScene(zoneId, { campaign: this.campaign.SaveData(), entry: position, controlSettings: this.controlSettings });
        return true;
    }

    MoveExplore(tile) {
        if (this.exploring !== 'explore') return false;
        for (const group of this.GroupLeaders())
            if (group.travel?.path.length) group.travel.Snap();
        const group = this.GroupAt(tile);
        if (group) return this.ApproachEncounter(group);
        const moving = this.player.travel.path.length > 0;
        const origin = { col: this.player.stats.col, row: this.player.stats.row };
        const inFlight = moving ? this.player.travel.path[0] : null;
        const continuation = this.FindExplorePath(tile, inFlight ?? origin);
        const path = moving && continuation ? [inFlight, ...continuation] : continuation;
        if (!path?.length) {
            this.turn.message = 'Choose a reachable open trail tile.';
            return false;
        }
        const triggerIndex = path.findIndex(point => this.IsExploreTrigger(point));
        const route = triggerIndex < 0 ? path : path.slice(0, triggerIndex + 1);
        const destination = route[route.length - 1];
        this.exploreRoute = { origin, path: route, destination };
        this.player.travel.Follow(route, () => this.OnExploreArrival(destination));
        this.turn.cursor = { col: destination.col, row: destination.row };
        this.sound.Play('step');
        return true;
    }

    FindExplorePath(tile, start = this.player.stats) {
        const vendors = this.vendors?.length ? this.vendors : [this.shopkeeper].filter(Boolean);
        const blockers = [...vendors, ...this.GroupLeaders()];
        const occupied = new Set(blockers.map(entity => this.grid.Key(entity.stats)));
        for (const structure of this.zone.structures ?? []) occupied.add(this.grid.Key(structure));
        return FindPath(this.grid, start, tile, occupied);
    }

    CancelExploreMove() {
        if (!this.player.travel.path.length) return false;
        this.player.travel.Snap();
        this.exploreRoute = null;
        this.turn.cursor = { col: this.player.stats.col, row: this.player.stats.row };
        this.turn.message = 'Movement cancelled.';
        return true;
    }

    IsExploreTrigger(tile) {
        const points = this.zone.portals ?? [this.zone.portal, this.zone.returnPortal];
        return points.some(point => point && point.col === tile.col && point.row === tile.row)
            || Boolean(this.GroupNear(tile));
    }

    ApproachEncounter(group = this.groupLeader) {
        if (!group || this.exploring !== 'explore') return false;
        const leader = group.stats;
        if (Math.abs(this.player.stats.col - leader.col) + Math.abs(this.player.stats.row - leader.row) <= 1) {
            this.StartBattle(leader.encounterId ?? this.zone.id, group.pack?.id);
            return true;
        }
        const neighbors = [[0, -1], [1, 0], [0, 1], [-1, 0]]
            .map(([dx, dy]) => this.grid.Get(leader.col + dx, leader.row + dy))
            .filter(Boolean)
            .map(tile => ({ tile, path: this.FindExplorePath(tile) }))
            .filter(entry => entry.path?.length)
            .sort((a, b) => a.path.length - b.path.length);
        if (!neighbors.length) return false;
        return this.MoveExplore(neighbors[0].tile);
    }

    StepExplore(direction) {
        const offsets = [[0, -1], [1, 0], [0, 1], [-1, 0]];
        const [dx, dy] = offsets[direction];
        return this.MoveExplore(this.grid.Get(this.player.stats.col + dx, this.player.stats.row + dy) ?? {});
    }

    OnExploreArrival(tile) {
        this.exploreRoute = null;
        this.campaign.SyncHero(this.player.stats);
        const key = `${tile.col},${tile.row}`;
        const pointKey = point => point && `${point.col},${point.row}`;
        const portal = (this.zone.portals ?? [this.zone.portal, this.zone.returnPortal]).find(point => point && pointKey(point) === key);
        if (portal) {
            const locked = RouteLock(portal.to, this.campaign.clearedZones);
            if (locked) {
                this.turn.message = locked;
                this.remote?.Moved(this.player.stats);
                return;
            }
            if (this.remote) {
                this.exploring = 'travel';
                this.turn.message = `Travelling to ${portal.to}…`;
                this.remote.Travel(this.player.stats)
                    .then(save => this.EnterServerZone(save))
                    .catch(error => {
                        this.exploring = 'explore';
                        this.turn.message = `Server: ${error.message}`;
                    });
                return;
            }
            this.LoadZone(portal.to, portal.entry);
            this.sound.Play('success');
            return;
        }
        this.remote?.Moved(this.player.stats);
        const group = this.GroupNear(tile);
        if (group) {
            this.StartBattle(group.stats.encounterId ?? this.zone.id, group.pack?.id);
            return;
        }
        if (this.CanInteractShopkeeper())
            this.turn.message = 'A Hearthvale vendor is nearby. Press F or tap TALK to trade.';
        else
            this.turn.message = `${this.zone.name} · ${this.zone.subtitle}`;
    }

    /** Loads the battlefield for `encounterId`, against the pack `packId` when one was engaged on the map. */
    StartBattle(encounterId, packId = null) {
        if (!['explore', 'battle'].includes(this.exploring)) return false;
        const encounter = this.zone.encounters.find(entry => entry.id === encounterId);
        if (!encounter) throw new RangeError(`Unknown encounter in ${this.zone.id}: ${encounterId}`);
        // A restart keeps the pack the battle began with.
        const pack = this.exploring === 'battle' ? this.pack ?? null : packId ? this.EngagePack(packId) : null;
        if (this.exploring === 'explore') {
            this.campaign.SyncHero(this.player.stats);
            this.returnPosition = { zoneId: this.zone.id, col: this.player.stats.col, row: this.player.stats.row };
        }
        this.campaign.zoneId = this.zone.id;
        this.LoadScene(LoadedArena(this.zone.id, this.context.assets.jsons), {
            campaign: this.campaign.SaveData(),
            zoneId: this.zone.id,
            encounterId,
            pack,
            returnPosition: this.returnPosition,
            controlSettings: this.controlSettings,
        });
        return true;
    }

    InitializeBattle(encounterId, pack = this.sceneParams?.pack ?? null) {
        const encounter = this.zone.encounters.find(entry => entry.id === encounterId);
        if (!encounter) throw new RangeError(`Unknown encounter in ${this.zone.id}: ${encounterId}`);
        this.encounterId = encounterId;
        this.pack = pack;
        this.packReleased = false;
        // The pack's own (varied) monsters, unless a server that does not know about packs decides the battle.
        const fight = pack?.composition?.length && (pack.authoritative || !ActiveSession()) ? { ...encounter, composition: pack.composition } : encounter;
        const units = BuildBattleUnits(this.battleData, fight, this.campaign, { partyControlEnabled: this.partyControlEnabled });
        this.pawns = units.map(unit => this.AddEntity(new TacticalPawn(this.grid, this.scene, unit)));
        this.player = this.pawns[0];
        this.turn.grid = this.grid;
        this.turn.pawns = this.pawns;
        this.turn.enabled = true;
        this.turn.turnLimit = this.sceneParams.turnLimit === undefined ? 60 : this.sceneParams.turnLimit;
        this.turn.Reset();
        this.turn.SetOrder(this.BattleTurnOrder());
        // Battles open on the blue deployment tiles; Start Battle sets the turns going.
        this.turn.StartPlacement(PlacementTiles(this.battleData, this.grid, units));
        this.turn.message = `${this.zone.name} patrol · deploy on a blue tile, then START BATTLE`;
        this.exploring = 'battle';
        this.cameraViewTarget = 16;
        this.resultHandled = false;
        this.lootResult = null;
        this.sound.Play('warning');
    }

    /** Online and LAN battles take turns by initiative (deterministic); offline follows the settings. */
    BattleTurnOrder() {
        return ActiveSession() ? 'initiative' : this.controlSettings?.turnOrder ?? 'ct';
    }

    FinishBattle() {
        if (this.exploring !== 'battle' || this.resultHandled || !this.turn.result) return;
        if (this.remote) return this.FinishRemoteBattle();
        this.ReleasePack(this.turn.result === 'VICTORY');
        if (this.turn.result === 'VICTORY') {
            const { levels, experience, gold } = this.lootResult ?? this.actions.Loot();
            this.resultHandled = true;
            this.turn.message = levels
                ? `VICTORY · Level ${this.campaign.hero.level}! +${levels * AttributePointsPerLevel} attribute points [C] · +${levels} skill point(s) [K] · Return to ${this.zone.name}.`
                : `VICTORY · +${experience} XP · +${gold} gold · Return to ${this.zone.name}.`;
        }
        else {
            this.campaign.SyncHero(this.player.stats);
            const companion = this.pawns.find(pawn => pawn.stats.id === 'orin');
            if (companion) this.campaign.SyncCompanion(companion.stats);
            this.resultHandled = true;
            this.turn.message = 'DEFEAT · Return to Hearthvale and recover before another patrol.';
        }
        this.exploring = 'result';
        this.turn.enabled = false;
        // A win keeps its XP, gold and loot even if the tab closes now; a defeat is saved on the
        // way back to Hearthvale, once the hero has recovered (LoadZone).
        if (this.turn.result === 'VICTORY') this.AutoSave();
    }

    /** Online battles end with the server's verdict: its result, rewards and save replace the local ones. */
    FinishRemoteBattle() {
        const settled = this.remote.Settled();
        if (!settled) {
            this.turn.message = 'Waiting for the server to confirm the result…';
            return;
        }
        this.turn.result = settled.result;
        this.ReleasePack(settled.result === 'VICTORY');
        this.campaign = CampaignFromServer(settled.save);
        this.serverSave = settled.save;
        this.resultHandled = true;
        this.turn.message = settled.result === 'VICTORY'
            ? settled.levels
                ? `VICTORY · Level ${this.campaign.hero.level}! +${settled.levels * AttributePointsPerLevel} attribute points [C] · +${settled.levels} skill point(s) [K] · Return to ${this.zone.name}.`
                : `VICTORY · +${settled.experience ?? 0} XP · Return to ${this.zone.name}.`
            : 'DEFEAT · Return to Hearthvale and recover before another patrol.';
        this.exploring = 'result';
        this.turn.enabled = false;
    }

    ReturnToExplore() {
        if (this.exploring !== 'result') return;
        if (this.remote && this.serverSave) {
            this.hud.panel = null;
            this.sound.Play('success');
            this.EnterServerZone(this.serverSave);
            return;
        }
        if (this.turn.result === 'DEFEAT') {
            this.campaign.hero.hp = Math.max(1, Math.ceil(this.campaign.hero.maxHp * 0.4));
            if (this.partyControlEnabled && this.campaign.companionDeployed)
                this.campaign.companion.hp = Math.max(1, Math.ceil(this.campaign.CompanionStats().maxHp * 0.4));
            this.campaign.zoneId = 'hearthvale';
            this.LoadZone('hearthvale');
        }
        else
            this.LoadZone(this.returnPosition.zoneId, { col: this.returnPosition.col, row: this.returnPosition.row });
        this.hud.panel = null;
        this.sound.Play('success');
    }

    /** Buys from the active vendor: consumables at the alchemist, gear into `slot` (or the first fitting one). */
    Buy(item, slot = null) {
        const consumable = slot === 'potion' || ['Consumables', 'Special'].includes(ItemInfo[item]?.category);
        const kind = consumable ? null : EquipmentSlot(item);
        const specialty = consumable ? 'consumable' : kind === 'weapon' ? 'weapon' : 'armor';
        if (this.zone.id !== 'hearthvale' || !this.activeVendor || !this.CanInteractShopkeeper(this.activeVendor)
            || this.activeVendor.stats.specialty !== specialty) {
            this.turn.message = 'This vendor does not stock that item.';
            return;
        }

        const success = consumable ? this.campaign.BuyConsumable(item)
            : slot && slot !== 'ring' ? this.campaign.Buy(item, slot) : this.campaign.Buy(item);
        this.turn.message = success ? `${item} purchased.` : 'Not enough gold, or you already have this item equipped.';
        if (success) {
            this.SyncEquipmentToPlayer();
            this.sound.Play('select');
            this.Commit('buy', { item });
        }
    }

    ToggleCompanion() {
        if (this.exploring !== 'explore' || !this.partyControlEnabled) return false;
        this.campaign.companionDeployed = !this.campaign.companionDeployed;
        this.turn.message = this.campaign.companionDeployed ? 'Orin will join the next battle.' : 'Orin will remain in reserve.';
        this.sound.Play('select');
        return true;
    }

    Rest() {
        if (this.zone.id !== 'hearthvale' || this.activeVendor?.stats.specialty !== 'rest' || !this.CanInteractShopkeeper(this.activeVendor)) return;
        this.campaign.hero.hp = this.campaign.hero.maxHp;
        this.campaign.companion.hp = this.campaign.CompanionStats().maxHp;
        if (this.player) this.player.stats.hp = this.campaign.hero.hp;
        this.turn.message = this.partyControlEnabled ? 'Rested at Hearthvale — your party is ready.' : 'Rested at Hearthvale — fully restored.';
        this.sound.Play('success');
        this.Commit('rest');
    }

    UsePotion() {
        const used = this.campaign.UsePotion();
        if (used && this.player) this.player.stats.hp = this.campaign.hero.hp;
        if (used && this.exploring === 'explore') this.Commit('use', { item: 'Potion' });
        this.turn.message = used ? 'Potion used · 24 HP restored.' : 'No potion needed or available.';
    }

    /** Uses a backpack item outside battle (only Potions work there; the rest are battle items). */
    /** Spends unspent attribute points (Character panel). */
    AllocateAttribute(id, count = 1) {
        if (this.exploring !== 'explore') {
            this.turn.message = 'Train attributes outside battle.';
            return false;
        }
        if (!this.campaign.AllocateAttribute(id, count)) {
            this.turn.message = this.campaign.attributePoints ? 'That attribute cannot be raised.' : 'No attribute points left — level up to earn more.';
            return false;
        }
        this.SyncEquipmentToPlayer();
        this.Commit('attribute', { attribute: id, count });
        this.turn.message = `${Attributes[id].label} raised · ${this.campaign.attributePoints} point(s) left.`;
        this.sound.Play('select');
        return true;
    }

    UseItem(item) {
        if (ItemInfo[item]?.permanent) {
            if (this.exploring !== 'explore') {
                this.turn.message = 'Read scrolls outside battle.';
                return false;
            }
            if (!this.campaign.ReadScroll(item)) {
                this.turn.message = this.campaign.inventory[item] > 0 ? `Your hero already knows the secret of the ${item}.` : `You have no ${item}.`;
                return false;
            }
            this.SyncEquipmentToPlayer();
            this.Commit('use', { item });
            this.turn.message = `${item} read · AP ${this.campaign.hero.apMax} · MP ${this.campaign.hero.mpMax}.`;
            this.sound.Play('success');
            return true;
        }
        if (item !== 'Potion') {
            this.turn.message = ItemInfo[item]?.use ? `${item} can only be used in battle.` : `${item} cannot be used.`;
            return false;
        }
        const before = this.campaign.hero.hp;
        this.UsePotion();
        return this.campaign.hero.hp > before;
    }

    UseBattlePotion() {
        if (this.exploring !== 'battle' || this.turn.active !== this.player) {
            this.turn.message = 'Only your active hero can use a potion.';
            return false;
        }
        return this.actions.UseItem('Potion');
    }

    EquipItem(item, slot = null) {
        if (!this.actions.Equip(item, slot)) {
            this.turn.message = this.exploring === 'explore' ? `${item} does not fit there.` : 'Change equipment outside battle.';
            return false;
        }
        this.SyncEquipmentToPlayer();
        this.turn.message = `${item} equipped.`;
        this.sound.Play('select');
        return true;
    }

    UnequipItem(slot) {
        const item = this.campaign.equipment[slot];
        if (!this.actions.Unequip(slot)) return false;
        this.SyncEquipmentToPlayer();
        this.turn.message = `${item} moved to the backpack.`;
        this.sound.Play('select');
        return true;
    }

    SyncEquipmentToPlayer() {
        if (!this.player || !this.campaign.hero) return;
        for (const stat of ['attack', 'magic', 'defense', 'speed', 'maxHp', 'hp', 'apMax', 'mpMax'])
            this.player.stats[stat] = this.campaign.hero[stat];
        this.player.stats.resist = { ...(this.campaign.hero.resist ?? {}) };
        this.player.stats.visualWeapon = this.campaign.equipment.weapon;
        this.player.stats.visualOffhand = this.campaign.equipment.offhand;
        this.player.stats.ap = Math.min(this.player.stats.ap ?? this.player.stats.apMax, this.player.stats.apMax);
        this.player.stats.mp = Math.min(this.player.stats.mp ?? this.player.stats.mpMax, this.player.stats.mpMax);
    }

    ResetBattle() {
        if (this.exploring === 'battle' && !this.remote)
            this.StartBattle(this.encounterId);
    }

    SellPotion() {
        return this.SellItem('Potion');
    }

    /** Buys back a recent sale from the vendor that trades it. */
    BuyBack(item) {
        if (!this.activeVendor || !this.CanInteractShopkeeper(this.activeVendor) || this.activeVendor.stats.specialty !== VendorSpecialty(item)) {
            this.turn.message = 'Buy that back from the vendor you sold it to.';
            return false;
        }
        const bought = this.campaign.BuyBack(item);
        const price = bought ? null : this.campaign.buyback.find(entry => entry.item === item)?.price;
        this.turn.message = bought ? `${item} bought back.` : price ? `Not enough gold (${price}G).` : `${item} is not in your buyback list.`;
        if (bought) {
            this.sound.Play('select');
            this.Commit('buyback', { item });
        }
        return bought;
    }

    /** Sells one consumable or resource to the alchemist. */
    SellItem(item) {
        if (this.activeVendor?.stats.specialty !== 'consumable' || !this.CanInteractShopkeeper(this.activeVendor)) {
            this.turn.message = 'Take consumables and resources to the alchemist.';
            return false;
        }
        const sold = this.campaign.SellItem(item);
        this.turn.message = sold ? `${item} sold for ${ItemInfo[item].sell}G.` : `No ${item} to sell.`;
        if (sold) {
            this.sound.Play('select');
            this.Commit('sell', { item });
        }
        return sold;
    }

    SellEquipment(slot) {
        const specialty = slot === 'weapon' ? 'weapon' : 'armor';
        if (this.activeVendor?.stats.specialty !== specialty || !this.CanInteractShopkeeper(this.activeVendor)) {
            this.turn.message = 'Take equipment to the matching Hearthvale vendor.';
            return;
        }
        const item = this.campaign.equipment[slot];
        const sold = this.campaign.SellEquipment(slot);
        this.turn.message = sold ? `${slot} sold for half value.` : `The default ${slot} cannot be sold.`;
        if (sold) {
            this.SyncEquipmentToPlayer();
            this.sound.Play('select');
            if (this.remote) this.remote.Change('unequip', { slot }).then(() => this.Commit('sell', { item }));
            else this.AutoSave();
        }
    }

    SellOwned(item) {
        const slot = EquipmentSlot(item);
        if (!slot && ItemInfo[item]?.sell) return this.SellItem(item);
        const specialty = slot === 'weapon' ? 'weapon' : 'armor';
        if (!slot || this.activeVendor?.stats.specialty !== specialty || !this.CanInteractShopkeeper(this.activeVendor)) {
            this.turn.message = 'Take equipment to the matching Hearthvale vendor.';
            return false;
        }
        const sold = this.campaign.SellOwned(item);
        this.turn.message = sold ? `${item} sold for half value.` : `No sellable ${item} in your bag.`;
        if (sold) {
            this.sound.Play('select');
            this.Commit('sell', { item });
        }
        return sold;
    }

    LearnSkill(id) {
        const learned = this.campaign.LearnSkill(id);
        if (learned && this.player) {
            this.player.stats.attack = this.campaign.hero.attack;
            this.player.stats.defense = this.campaign.hero.defense;
            this.player.stats.apMax = this.campaign.hero.apMax;
            this.player.stats.mpMax = this.campaign.hero.mpMax;
            this.player.stats.unlockedSkills = [...this.campaign.unlockedSkills];
            this.turn.message = `${id} learned · ${this.campaign.skillPoints} skill points remain.`;
            this.Commit('learn', { skill: id });
            this.sound.Play('success');
        }
        else
            this.turn.message = 'Spend a skill point and meet the skill prerequisites.';
        return learned;
    }

    ToggleWeather() {
        this.environment?.ToggleRain();
    }

    UpdateCamera(dt) {
        this.cameraAngle = MathExt.LerpAngle(this.cameraAngle, Math.PI / 4 + this.cameraStep * Math.PI / 2, Math.min(1, dt * 8));
        const focus = ['explore', 'travel'].includes(this.exploring) ? this.player.travel.position : { x: 0, z: 0 };
        const blend = Math.min(1, dt * 6);
        // `cameraCenter`: the followed point without shake (the camera's own target includes it).
        const center = this.cameraCenter ?? { x: this.camera.target[0], z: this.camera.target[2] };
        const x = center.x + (focus.x - center.x) * blend;
        const z = center.z + (focus.z - center.z) * blend;
        this.cameraCenter = { x, z };
        // Screen shake on a heavy blow: the view moves, the followed point does not.
        const shake = this.exploring === 'battle' ? this.hud?.effects?.ShakeOffset() ?? { x: 0, z: 0 } : { x: 0, z: 0 };
        this.camera.LookAt([x + shake.x, 0, z + shake.z]);
        this.camera.SetPosition(x + shake.x + Math.cos(this.cameraAngle) * 20, 14, z + shake.z + Math.sin(this.cameraAngle) * 20);
        const viewTarget = Math.max(this.cameraViewTarget, 15 * this.ui.Screen.Height / this.ui.Screen.Width);
        this.camera.viewHeight = MathExt.Lerp(this.camera.viewHeight, viewTarget, Math.min(1, dt * 3));
        if (this.chunks) {
            this.chunks.radius = this.StreamRadius();
            this.chunks.Update({ x, z });
        }
    }

    /**
     * World distance from the camera target that stays streamed in: half the diagonal of the
     * ground the orthographic view covers (its depth stretched by the camera's 35° tilt), plus
     * room for tall structures standing just outside it.
     */
    StreamRadius() {
        const height = this.camera.viewHeight;
        const width = height * (this.ui.Screen.Width || this.width) / (this.ui.Screen.Height || this.height);
        const depth = height / Math.sin(Math.atan2(14, 20));
        return Math.hypot(width, depth) / 2 + 3;
    }

    OnUpdate(dt) {
        this.hud.Update(dt);
        this.controls.Update(dt);
        this.UpdateCamera(dt);
        // A heavy blow's hit-stop slows the battle for a moment (see SpellEffects).
        if (!this.hud.help.visible)
            super.OnUpdate(this.exploring === 'battle' ? dt * (this.hud.timeScale ?? 1) : dt);
        if (!this.hud.help.visible) this.UpdatePacks();
        this.remote?.Update(dt);
        if (this.exploring === 'battle') this.FinishBattle();
        if (this.exploring === 'explore') this.campaign.SyncHero(this.player.stats);
        this.portalGates?.Update(dt, this.exploring === 'explore' ? this.player?.stats : null, this.campaign.clearedZones);
        this.terrain.Highlights(this.turn, this.exploring === 'explore' ? this.exploreRoute : null, this.BattlePreview());
    }

    /**
     * What the PC dock previews on the grid during the hero's command phase: the move range and
     * the path to the hovered tile, or the range and AoE of the hovered hotbar ability.
     */
    BattlePreview() {
        const turn = this.turn, active = turn.active;
        if (this.exploring !== 'battle' || !this.controlSettings.dock || turn.phase !== 'command'
            || active?.stats.team !== 'ally' || this.hud.ringOpen) return null;
        const stats = active.stats, key = `${stats.id}:${stats.col},${stats.row}:${stats.mp}`;
        if (this.previewKey !== key) {
            this.previewKey = key;
            this.previewArea = turn.Range();
        }
        const slot = this.hud.HoveredSlot?.();
        const tile = this.hoveredTile ?? null;
        if (slot?.kind === 'ability' && !slot.locked) return { ability: slot.id, tile };
        const occupied = tile && turn.Alive().some(pawn => pawn.stats.col === tile.col && pawn.stats.row === tile.row && pawn !== active);
        if (occupied) return { ability: stats.basicAbility ?? 'strike', tile };
        const path = tile ? this.previewArea.get(this.grid.Key(tile))?.path ?? null : null;
        return { area: this.previewArea, path };
    }

    OnGUI() { this.hud.Draw(); }

    OnExit() {
        this.releaseViewport?.();
        this.remote?.Detach();
        this.hud?.Dispose();
        this.chunks?.Dispose();
        super.OnExit();
    }
}
