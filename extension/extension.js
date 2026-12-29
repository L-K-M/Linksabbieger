/** Receives links in place of a browser, applies the rules and asks if they say so. */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {loadConfig, matchesRegex, registerApp, serve} from './desktop.js';
import {getRunningApps, Launcher} from './launcher.js';
import {isShort, parseCall, parseLink} from './lib/links.js';
import {decide, remember} from './lib/rules.js';
import {LinkPrompt} from './prompt.js';
import {expand} from './shorteners.js';

const RETRY = 250; // milliseconds
const MAX_WAITING = 20;
const KEYS = {
    ctrl: Clutter.ModifierType.CONTROL_MASK,
    alt: Clutter.ModifierType.MOD1_MASK,
    shift: Clutter.ModifierType.SHIFT_MASK,
    super: Clutter.ModifierType.MOD4_MASK,
};

export default class LinksabbiegerExtension extends Extension {
    /** Questions for the user. The first one is on the screen. */
    _queue = [];
    /** Calls that came while the extension was being switched off. */
    _late = [];
    /** Links on their way to browsers. */
    _launcher = new Launcher((browser, error) => Main.notifyError(`Could not open ${browser.name}`, error.message));

    enable() {
        // These two stay for good. The desktop can freeze when GJS clears away a Gio.Settings, see "Traps" in AGENTS.md.
        this._settings ??= this.getSettings();
        this._desktopSettings ??= new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._isEnabled = true;
        this._prompt = null;
        this._retryId = 0;
        this._cancellable = new Gio.Cancellable();
        this._stopServing = serve(this, Gio.BusNameOwnerFlags.REPLACE);
        try {
            registerApp(this.path);
        } catch (error) {
            console.error(`Linksabbieger could not register itself: ${error.message}`);
        }
        this._launcher.resume();
        this._late.splice(0).forEach(call => this._handle(...call));
        this._next();
    }

    disable() {
        this._stopServing();
        this._stopServing = null;
        this._cancellable.cancel();
        this._cancellable = null;
        if (this._retryId)
            GLib.source_remove(this._retryId);
        this._retryId = 0;
        this._prompt?.destroy();
        this._prompt = null;
        this._launcher.pause();
        this._isEnabled = false;
        // What waits stays. The Shell also switches extensions off for a while when
        // the screen gets locked, and links must not get lost.
    }

    /** org.freedesktop.Application: opens links. */
    async OpenAsync([uris, platformData], invocation) {
        invocation.return_value(null);
        endStartup(platformData);
        // The user goes on typing and moving the mouse, so look at once.
        const window = global.display.focus_window;
        const [x, y, modifiers] = global.get_pointer();
        const anchor = findAnchor([x, y], window);
        const keys = Object.keys(KEYS).filter(key => modifiers & KEYS[key]).join('+');
        const app = await findSource(invocation.get_sender(), window);
        const call = [uris, {app, keys, anchor}];
        if (this._isEnabled)
            this._handle(...call);
        else
            this._late.push(call);
    }

    /** org.freedesktop.Application: someone started the app itself. */
    Activate(platformData) {
        endStartup(platformData);
        // The Shell shows the settings of one extension at a time.
        const open = global.get_window_actors().map(actor => actor.meta_window)
            .find(window => window.wm_class === 'org.gnome.Shell.Extensions' && window.title === this.metadata.name);
        if (open)
            Main.activateWindow(open);
        else
            this.openPreferences();
    }

    /** org.freedesktop.Application: the settings want to show the overlay. */
    ActivateAction(name) {
        if (name !== 'preview')
            return;
        const {browsers} = loadConfig(this._settings);
        if (browsers.length)
            this._ask({links: [parseLink('https://example.org/')], browsers, anchor: findAnchor(global.get_pointer(), null), isPreview: true});
    }

    _handle(uris, {app, anchor, keys}) {
        const config = loadConfig(this._settings);
        if (!config.browsers.length) {
            Main.notifyError('No browser found', 'Install a browser, or add one in the settings of Linksabbieger.');
            return;
        }

        const installed = new Set(config.browsers.map(browser => browser.app));
        const runningApps = getRunningApps().intersection(installed);
        const groups = new Map();
        for (const uri of uris) {
            const call = parseCall(uri);
            const link = parseLink(call?.uri ?? uri, GLib.hostname_to_ascii);
            if (!link) {
                Main.notifyError('Could not open a link', 'It leads neither to a web page nor to an HTML file.');
                continue;
            }
            const context = {app, keys, runningApps, method: call?.method, regex: matchesRegex, toAscii: GLib.hostname_to_ascii};
            const {ask, browsers} = decide(link, config, context);
            // Links that came together and offer the same choice need one answer.
            const key = [ask, ...browsers.map(browser => browser.id)].join('\n');
            if (!groups.has(key))
                groups.set(key, {key, ask, browsers, anchor, context, links: []});
            groups.get(key).links.push(link);
        }

        for (const group of groups.values()) {
            if (group.ask)
                this._ask(group);
            else
                group.browsers.forEach(browser => this._open(browser, group.links));
        }
    }

    _open(browser, links) {
        Main.overview.hide();
        closeMenu();
        this._launcher.open(browser, links.map(link => link.uri));
    }

    _ask(request) {
        // A flood of links must not become a flood of questions.
        const last = this._queue.length > MAX_WAITING ? this._queue.findLast(({key}) => key === request.key) : null;
        if (last && last !== this._queue[0])
            last.links.push(...request.links);
        else
            this._queue.push(request);
        this._next();
    }

    /** Asks the first question in the queue. */
    _next() {
        const waiting = this._queue.slice(1).flatMap(({links}) => links).length;
        if (this._prompt)
            this._prompt.waiting = waiting;
        if (this._prompt || this._retryId || !this._queue.length)
            return;

        closeMenu();
        // Whatever else has the keyboard comes first: the lock screen, a dialog, the window switcher, the screenshot tool.
        if (Main.screenShield?.active || !(Main.actionMode & (Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW))) {
            this._retryId = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, RETRY, () => {
                this._retryId = 0;
                this._next();
            });
            return;
        }

        const {links, browsers, anchor, context, isPreview} = this._queue[0];
        const prompt = new LinkPrompt({
            browsers,
            links,
            anchor,
            settings: this._settings,
            textScale: this._desktopSettings.get_double('text-scaling-factor'),
            runningApps: getRunningApps(),
            onDone: (browser, isRemembered) => {
                this._prompt = null;
                this._queue.shift();
                if (browser && !isPreview) {
                    if (isRemembered)
                        this._remember(links[0], context, browser, prompt.site);
                    this._open(browser, links);
                }
                this._next();
            },
        });
        prompt.waiting = waiting;
        prompt.open();
        this._prompt = prompt;
        if (links.length === 1 && isShort(links[0]) && this._settings.get_boolean('expand-short-links'))
            this._expand(prompt, links[0]);
    }

    async _expand(prompt, link) {
        try {
            const target = await expand(link, this._cancellable);
            if (this._prompt === prompt)
                prompt.showTarget(target);
        } catch (error) {
            console.debug(`Linksabbieger could not expand a link: ${error.message}`);
        }
    }

    /** Adds a rule for the site of a link. */
    _remember(link, context, browser, site) {
        const condition = link.scheme === 'file'
            ? {test: 'kind', op: 'is', value: 'file'}
            : {test: 'site', op: 'is', value: site};
        const rule = {name: '', enabled: true, match: 'all', when: [condition], then: {do: 'open', browsers: [browser.id]}};
        this._settings.set_string('rules', remember(this._settings.get_string('rules'), rule, link, context));
    }
}

/** Closes a menu in the panel, because it would cover the overlay. A link in a notification leaves the calendar open. */
function closeMenu() {
    Main.panel.menuManager.activeMenu?.close();
}

/** The app that sent a link believes that it started a program. Without this, the pointer would look busy for a while. */
function endStartup(platformData) {
    const token = platformData['activation-token']?.deepUnpack();
    Shell.WindowTracker.get_default().get_startup_sequences().find(sequence => sequence.get_id() === token)?.complete();
}

/** The desktop file ID of the app a link comes from, or '' if that is unknown. */
async function findSource(sender, window) {
    // The Shell itself opens links in notifications.
    if (sender === Gio.DBus.session.get_unique_name())
        return '';
    const tracker = Shell.WindowTracker.get_default();
    const focused = window ? tracker.get_window_app(window)?.id ?? '' : '';
    try {
        const reply = await Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'GetConnectionUnixProcessID', new GLib.Variant('(s)', [sender]), null, Gio.DBusCallFlags.NONE, -1, null);
        return tracker.get_app_from_pid(reply.get_child_value(0).get_uint32())?.id ?? focused;
    } catch {
        // The program has ended already, as command-line tools do.
        return focused;
    }
}

/** Where to show the overlay: at the pointer, or in the window if the pointer is on another screen. */
function findAnchor([x, y], window) {
    const monitor = window?.get_monitor() ?? -1;
    const current = global.display.get_current_monitor();
    if (monitor < 0 || monitor === current)
        return {x, y, monitor: current};

    const frame = window.get_frame_rect();
    const area = Main.layoutManager.getWorkAreaForMonitor(monitor);
    return {x: frame.x + frame.width / 2, y: Math.max(frame.y, area.y) + frame.height / 3, monitor};
}
