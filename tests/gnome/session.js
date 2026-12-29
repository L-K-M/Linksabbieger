/**
 * A home folder with stand-ins for browsers and a Shell without a screen. Only
 * for run.sh, which makes sure that all of this is temporary.
 */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const UUID = 'linksabbieger@lkmc.ch';
if (!GLib.get_home_dir().includes('linksabbieger-test.'))
    throw new Error('Start this with tests/gnome/run.sh, or it changes your own settings.');

const data = GLib.get_user_data_dir();
const home = GLib.get_home_dir();

export const sleep = time => new Promise(resolve => GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, time, resolve));

function run(...args) {
    const [, out, err, status] = GLib.spawn_sync(null, args, null, GLib.SpawnFlags.SEARCH_PATH, null);
    if (status !== 0)
        throw new Error(`${args.join(' ')} failed: ${new TextDecoder().decode(err)}`);
    return new TextDecoder().decode(out);
}

function write(path, text) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
    GLib.file_set_contents(path, text);
}

/** Runs code in the Shell and returns the result. */
export function evaluate(code) {
    const [ok, result] = Gio.DBus.session.call_sync('org.gnome.Shell', '/org/gnome/Shell', 'org.gnome.Shell', 'Eval',
        new GLib.Variant('(s)', [`(() => {
            const {Clutter, GLib, St} = imports.gi;
            const seat = global.stage.context.get_backend().get_default_seat();
            const pointer = global.testPointer ??= seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
            const keyboard = global.testKeyboard ??= seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
            const now = () => GLib.get_monotonic_time();
            const overlay = Main.uiGroup.get_children().find(child => child.constructor.name === 'LinksabbiegerPrompt' && child.reactive);
            ${code}
        })()`]), null, Gio.DBusCallFlags.NONE, 10_000, null).recursiveUnpack();
    if (!ok)
        throw new Error(`The Shell could not run "${code}": ${result}`);
    return result ? JSON.parse(result) : undefined;
}

export async function until(condition, what, time = 5000) {
    for (const end = GLib.get_monotonic_time() + time * 1000; GLib.get_monotonic_time() < end; await sleep(20)) {
        const result = condition();
        if (result)
            return result;
    }
    throw new Error(`Waited in vain for ${typeof what === 'function' ? what() : what}`);
}

// Stand-ins for browsers. They write down their arguments. With --window they
// stay open, and other programs can make them open a link. With --fussy there is
// only one process, which takes links from the others at any time. But it forgets
// those that come while its window is on the way, as Firefox and Chromium do.
// With --late this takes longer. With --slow they run for a while without a window.
const log = `${home}/opened`;
write(`${home}/browser.js`, `
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
const [id, ...args] = ARGV;
const note = words => {
    const file = Gio.File.new_for_path('${log}').append_to(Gio.FileCreateFlags.NONE, null);
    file.write_all(new TextEncoder().encode(JSON.stringify([id, ...words]) + '\\n'), null);
    file.close(null);
};
const words = args.filter(arg => !['--window', '--fussy', '--late', '--slow'].includes(arg));
if (args.includes('--fussy')) {
    const app = new Gtk.Application({application_id: 'org.example.' + id, flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE});
    let window = null, isStarting = false;
    app.connect('command-line', (_, line) => {
        const received = line.get_arguments().slice(1);
        line.done();
        if (window && !isStarting) {
            note(received);
            window.present();
        } else if (!isStarting) {
            isStarting = true;
            app.hold();
            setTimeout(() => {
                window = new Gtk.ApplicationWindow({application: app, title: id, default_width: 300, default_height: 200});
                window.present();
                app.release();
                setTimeout(() => {
                    isStarting = false;
                    note(received);
                }, 100);
            }, args.includes('--late') ? 4000 : 400);
        }
        return 0;
    });
    app.run([id, ...words]);
} else {
    note(words);
}
if (args.includes('--slow'))
    GLib.usleep(3_000_000);
if (args.includes('--window')) {
    const app = new Gtk.Application({application_id: 'org.example.' + id});
    const send = Gio.SimpleAction.new('send', new GLib.VariantType('s'));
    send.connect('activate', (_, uri) => Gio.AppInfo.launch_default_for_uri(uri.unpack(), null));
    app.add_action(send);
    app.connect('activate', () => new Gtk.ApplicationWindow({application: app, title: id, default_width: 300, default_height: 200}).present());
    app.run([]);
}`);
const browser = (id, {args = '', file = id, hidden = false, isBrowser = true} = {}) => write(`${data}/applications/org.example.${file}.desktop`, `[Desktop Entry]
Type=Application
Name=${id} Web Browser
NoDisplay=${hidden}
Exec=gjs -m ${home}/browser.js ${id} ${args} %u
${isBrowser ? 'MimeType=x-scheme-handler/http;x-scheme-handler/https;text/html;' : ''}
Actions=new-private-window;
[Desktop Action new-private-window]
Name=Private
Exec=gjs -m ${home}/browser.js ${id} --private-window %u
`);
['Alder', 'Birch', 'Cedar'].forEach(id => browser(id));
browser('Window', {args: '--window'});
browser('Other', {args: '--window'});
browser('Fussy', {args: '--fussy'});
browser('Late', {args: '--fussy --late'});
browser('Script', {args: '--slow', isBrowser: false});
browser('Cedar', {file: 'Twin', hidden: true}); // Chrome, Brave and Edge have a second desktop file like this.
run('update-desktop-database', `${data}/applications`);

const session = new Gio.Settings({schema_id: 'org.gnome.shell'});
session.set_strv('enabled-extensions', [UUID]);
session.set_string('welcome-dialog-last-shown-version', '99.0');
const desktop = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
desktop.set_boolean('enable-animations', GLib.getenv('ANIMATIONS') !== null);
desktop.set_boolean('enable-hot-corners', false);

/** Sends web requests to a server on this computer. */
export function useProxy(port) {
    const proxy = new Gio.Settings({schema_id: 'org.gnome.system.proxy'});
    const http = proxy.get_child('http');
    http.set_string('host', '127.0.0.1');
    http.set_int('port', port);
    proxy.set_string('mode', 'manual');
    Gio.Settings.sync();
}

const source = Gio.SettingsSchemaSource.new_from_directory(`${GLib.getenv('EXTENSION')}/schemas`, Gio.SettingsSchemaSource.get_default(), false);
export const settings = new Gio.Settings({settings_schema: source.lookup('org.gnome.shell.extensions.linksabbieger', false)});
Gio.Settings.sync();

/** What the stand-ins were asked to open since the last call, after a moment for late ones. */
export async function opened(count) {
    const read = () => GLib.file_test(log, GLib.FileTest.EXISTS)
        ? new TextDecoder().decode(GLib.file_get_contents(log)[1]).split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
    if (count)
        await until(() => read().length >= count, () => `${count} opened links; there are ${JSON.stringify(read())}`, 15_000);
    await sleep(count ? 150 : 350);
    const list = read();
    GLib.unlink(log);
    return list.map(line => line.join(' ')).sort();
}

/** Starts the Shell. Its messages go to the log that run.sh shows after a failure. */
export async function startShell() {
    const shell = Gio.Subprocess.new(['gnome-shell', '--headless', '--wayland', '--no-x11', '--unsafe-mode',
        '--virtual-monitor', '1600x1000', '--virtual-monitor', '1200x800'], Gio.SubprocessFlags.STDOUT_SILENCE);
    await until(() => {
        try {
            return evaluate('return Main.layoutManager._startingUp === false && !!Main.extensionManager.lookup("' + UUID + '")');
        } catch {
            return false;
        }
    }, 'the Shell', 20_000);
    evaluate('Main.overview.hide(); global.testErrors = []; return true');
    await until(() => evaluate('return !Main.overview.visible'), 'the overview to close');
    return shell;
}

export function setEnabled(enabled) {
    evaluate(`Main.extensionManager.${enabled ? 'enable' : 'disable'}Extension('${UUID}'); return true`);
}
