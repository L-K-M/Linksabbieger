#!/usr/bin/gjs -m
/**
 * Opens links while the extension doesn't run: on a GNOME version it doesn't
 * know yet, or when it is switched off. The session bus starts this program,
 * and it ends as soon as it isn't needed. It can't ask, so it follows the rules
 * as far as possible and uses the favourite browser otherwise.
 */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {APP_ID, loadConfig, matchesRegex, openIn, serve, UUID} from './desktop.js';
import {parseCall, parseLink} from './lib/links.js';
import {decide} from './lib/rules.js';

const IDLE = 5; // seconds
const START = 3; // seconds that a browser may need to start

const folder = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const schemas = Gio.SettingsSchemaSource.new_from_directory(`${folder}/schemas`, Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({settings_schema: schemas.lookup('org.gnome.shell.extensions.linksabbieger', false)});
const loop = new GLib.MainLoop(null, false);

let idle = 0;
function stayAwhile() {
    if (idle)
        GLib.source_remove(idle);
    idle = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, IDLE, () => {
        loop.quit();
        return GLib.SOURCE_REMOVE;
    });
}

/** Calls a method on the session bus. `onDone` gets the answer, or null after an error. */
function call(name, path, method, parameters, onDone = () => {}) {
    Gio.DBus.session.call(name, path, name, method, parameters, null, Gio.DBusCallFlags.NONE, -1, null, (bus, result) => {
        let answer = null;
        try {
            answer = bus.call_finish(result);
        } catch {
            // Then there is no answer.
        }
        onDone(answer);
    });
}

function notify(title, text) {
    call('org.freedesktop.Notifications', '/org/freedesktop/Notifications', 'Notify', new GLib.Variant('(susssasa{sv}i)',
        ['Linksabbieger', 0, APP_ID, title, text, [], {'desktop-entry': new GLib.Variant('s', APP_ID)}, -1]));
}

const app = {
    Open(uris, platformData) {
        stayAwhile();
        // With this the browser may come to the front.
        const context = new Gio.AppLaunchContext();
        const token = platformData['activation-token']?.deepUnpack();
        if (token)
            context.setenv('XDG_ACTIVATION_TOKEN', token);

        const config = loadConfig(settings);
        if (!config.browsers.length)
            notify('No browser found', 'Install a browser, or add one in the settings of Linksabbieger.');
        const open = uri => {
            const request = parseCall(uri);
            const link = parseLink(request?.uri ?? uri, GLib.hostname_to_ascii);
            if (!link) {
                notify('Could not open a link', 'It leads neither to a web page nor to an HTML file.');
                return;
            }
            const {ask, browsers} = decide(link, config,
                {method: request?.method, regex: matchesRegex, toAscii: GLib.hostname_to_ascii});
            for (const browser of ask ? browsers.slice(0, 1) : browsers)
                openIn(browser, [link.uri], context, error => notify(`Could not open ${browser.name}`, error.message));
        };
        uris.slice(0, 1).forEach(open);
        // Browsers forget links that come together or while they start, see
        // launcher.js. This program can't see when they are ready.
        uris.slice(1).forEach((uri, i) => GLib.timeout_add_seconds_once(GLib.PRIORITY_DEFAULT, START + i, () => {
            stayAwhile();
            open(uri);
        }));
    },

    Activate() {
        stayAwhile();
        call('org.gnome.Shell.Extensions', '/org/gnome/Shell/Extensions', 'GetExtensionInfo', new GLib.Variant('(s)', [UUID]), result => {
            if (result?.deepUnpack()[0].uuid)
                call('org.gnome.Shell.Extensions', '/org/gnome/Shell/Extensions', 'OpenExtensionPrefs', new GLib.Variant('(ssa{sv})', [UUID, '', {}]));
            else
                notify('Log out and back in first', 'GNOME finds new extensions when you log in.');
        });
    },

    ActivateAction() {
        this.Activate();
    },
};

// The extension takes the name over as soon as it runs again. Links that wait here still get opened.
const stop = serve(app, Gio.BusNameOwnerFlags.ALLOW_REPLACEMENT);
stayAwhile();
loop.run();
stop();
