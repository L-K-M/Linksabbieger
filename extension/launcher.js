/** Opens links in browsers, without losing any. */

import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import {openIn} from './desktop.js';

const CHECK = 100; // milliseconds between two looks at the browsers. The others count these looks:
const HANDOVER = 10; // for a window that belongs to another process than the one that was started
const LONGEST_PAUSE = 30;
const LIMIT = 200; // GNOME itself stops waiting for a window after 15 seconds

export function getRunningApps() {
    return new Set(Shell.AppSystem.get_default().get_running().map(({id}) => id));
}

/**
 * Firefox and Chromium forget links that come while their first window is on the
 * way. Several processes that start together also lose some, above all in a
 * Flatpak, and GLib starts one for each link if a browser takes only one. So
 * every browser gets one process at a time.
 */
export class Launcher {
    /** @param {(browser: object, error: Error) => void} onError */
    constructor(onError) {
        this._onError = onError;
        this._apps = new Map(); // the ones that have something to do
        this._checkId = 0;
    }

    open(browser, uris) {
        // GNOME lets a browser come to the front if the user has done nothing else since this time.
        const time = global.display.get_current_time_roundtrip();
        // Other apps, such as a script that downloads videos, may run for long and never show a window.
        if (!browser.info.get_supported_types()?.includes('x-scheme-handler/https')) {
            this._start(browser, uris, time);
            return;
        }
        const takesAll = /%[FU]/.test(browser.info.get_commandline());
        const app = this._apps.get(browser.app) ?? {waiting: [], ready: new Set(), launch: null};
        this._apps.set(browser.app, app);
        app.waiting.push(...takesAll ? [[browser, uris, time]] : uris.map(uri => [browser, [uri], time]));
        if (!app.launch)
            this._next(app);
        this.resume();
    }

    /** Opens nothing more for a while. What waits stays. */
    pause() {
        if (this._checkId)
            GLib.source_remove(this._checkId);
        this._checkId = 0;
    }

    /** Goes on with what waits. */
    resume() {
        if (this._apps.size)
            this._checkId ||= GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, CHECK, () => this._check());
    }

    _next(app) {
        const [browser, uris, time] = app.waiting.shift();
        // With arguments it may be another profile, which has a browser of its own.
        const isReady = app.ready.has(browser.id) || (!browser.args.length && getRunningApps().has(browser.app));
        app.launch = {id: browser.id, isReady, age: 0, reactedAt: 0, started: this._start(browser, uris, time)};
    }

    /** @returns {object} gets the process (`pid`) and the startup sequence (`startup-notification-id`) in a moment */
    _start(browser, uris, time) {
        const started = {};
        const context = global.create_app_launch_context(time, -1);
        context.connect('launched', (_, _info, data) => Object.assign(started, {isKnown: true}, data.recursiveUnpack()));
        openIn(browser, uris, context, error => {
            started.isKnown = true;
            this._onError(browser, error);
        });
        return started;
    }

    _check() {
        this._checkId = 0;
        const pending = new Set(Shell.WindowTracker.get_default().get_startup_sequences()
            .filter(sequence => !sequence.get_completed()).map(sequence => sequence.get_id()));
        for (const [id, app] of this._apps) {
            if (!isDone(app.launch, pending))
                continue;
            app.ready.add(app.launch.id);
            if (app.waiting.length)
                this._next(app);
            else
                this._apps.delete(id);
        }
        this.resume();
    }
}

/**
 * Whether an app can take the next link.
 *
 * @param {object} launch
 * @param {Set<string>} pending the startup sequences that no window has completed yet
 */
function isDone(launch, pending) {
    launch.age++;
    if (launch.age >= LIMIT)
        return true;
    if (!launch.started.isKnown)
        return false;

    const {pid, 'startup-notification-id': sequence} = launch.started;
    if (!pid)
        return true; // The session bus started it, and loses nothing. Or it didn't start at all.

    // A process that ends has handed its link over to the one that was there before.
    const hasEnded = !GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS);
    if (hasEnded && launch.isReady)
        return true;
    if (pending.has(sequence))
        return hasEnded && launch.age >= HANDOVER;

    // There is a window now. It may need about as long again until it takes links.
    launch.reactedAt ||= launch.age;
    return launch.age >= launch.reactedAt + Math.min(launch.reactedAt, LONGEST_PAUSE);
}
