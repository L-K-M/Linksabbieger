/** The desktop's side of things: installed browsers, the default browser, our own desktop file. */

import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';

import {makeEntry, readBrowsers, shortName, withArgs} from './lib/browsers.js';
import {readOtherwise, readRules} from './lib/rules.js';

export const APP_ID = 'ch.lkmc.Linksabbieger';
export const UUID = 'linksabbieger@lkmc.ch';
export const OBJECT_PATH = '/ch/lkmc/Linksabbieger';
export const DESKTOP_ID = `${APP_ID}.desktop`;

/** The types that GNOME's settings change together when someone picks a default browser. */
const TYPES = ['x-scheme-handler/http', 'x-scheme-handler/https', 'text/html', 'application/xhtml+xml'];

/** Other link choosers. Passing a link to one would only bring up the same question again. */
const CHOOSERS = ['re.sonny.Junction.desktop', 'dev.soldunov.wye.desktop', DESKTOP_ID];

const INTERFACE = `
<node>
  <interface name="org.freedesktop.Application">
    <method name="Activate">
      <arg type="a{sv}" name="platform_data" direction="in"/>
    </method>
    <method name="Open">
      <arg type="as" name="uris" direction="in"/>
      <arg type="a{sv}" name="platform_data" direction="in"/>
    </method>
    <method name="ActivateAction">
      <arg type="s" name="action_name" direction="in"/>
      <arg type="av" name="parameter" direction="in"/>
      <arg type="a{sv}" name="platform_data" direction="in"/>
    </method>
  </interface>
</node>`;

/** Only one, and it stays for good. See "Traps" in AGENTS.md. */
let info = null;

/**
 * Takes the place of the application on the session bus.
 *
 * @param {object} app has methods as in the interface above
 * @param {Gio.BusNameOwnerFlags} flags
 * @returns {() => void} a function that ends it. Keep it, or the garbage collector does the same.
 */
export function serve(app, flags) {
    info ??= Gio.DBusInterfaceInfo.new_for_xml(INTERFACE);
    const object = Gio.DBusExportedObject.wrapJSObject(info, app);
    object.export(Gio.DBus.session, OBJECT_PATH);
    const id = Gio.DBus.session.own_name(APP_ID, flags, null, null);
    return () => {
        Gio.DBus.session.unown_name(id);
        object.unexport();
    };
}

/** @returns {GioUnix.DesktopAppInfo|null} null if the app isn't installed */
export function findApp(id) {
    try {
        return GioUnix.DesktopAppInfo.new(id);
    } catch {
        return null;
    }
}

/** All installed browsers, first the one that opened links before Linksabbieger. */
export function installedBrowsers(settings) {
    const current = defaultBrowser()?.get_id();
    const first = CHOOSERS.includes(current) ? settings.get_string('previous-default') : current;
    // Chrome, Brave and Edge install a second desktop file that is hidden.
    return Gio.AppInfo.get_all_for_type(TYPES[1])
        .filter(info => info.should_show() && !CHOOSERS.includes(info.get_id()))
        .sort((a, b) => (b.get_id() === first) - (a.get_id() === first) || a.get_name().localeCompare(b.get_name()));
}

/**
 * The browsers to choose from, favourite first. Until the user changes the
 * list, these are all installed ones.
 */
export function loadBrowsers(settings) {
    const stored = readBrowsers(settings.get_string('browsers'));
    if (stored.length)
        return stored;
    return installedBrowsers(settings).map(info => makeEntry(info.get_id(), shortName(info.get_name())));
}

/** Everything that decide() needs to know from the settings. Leaves out browsers that aren't installed. */
export function loadConfig(settings) {
    return {
        // Never this app itself: a link would go round in circles.
        browsers: loadBrowsers(settings).filter(entry => entry.app !== DESKTOP_ID)
            .map(entry => ({...entry, info: findApp(entry.app)})).filter(entry => entry.info),
        rules: readRules(settings.get_string('rules')),
        otherwise: readOtherwise(settings.get_string('otherwise')),
    };
}

/** For decide(). GLib's expressions give up on hostile addresses; JavaScript's would hang the desktop. */
export function matchesRegex(pattern, text) {
    return GLib.Regex.match_simple(`^(?:${pattern})$`, text, GLib.RegexCompileFlags.CASELESS | GLib.RegexCompileFlags.DOLLAR_ENDONLY, 0);
}

/**
 * Opens links in a browser.
 *
 * @param {object} browser from loadConfig()
 * @param {string[]} uris
 * @param {Gio.AppLaunchContext} context
 * @param {(error: Error) => void} onError
 */
export function openIn({info, args}, uris, context, onError) {
    try {
        const command = prepare(info, args);
        command.launch_uris_async(uris, context, null, (_, result) => {
            try {
                command.launch_uris_finish(result);
            } catch (error) {
                onError(error);
            }
        });
    } catch (error) {
        onError(error); // For example, the browser has just been removed.
    }
}

/** Adds arguments to an app, and StartupNotify. Without that, a browser that is already running can't come to the front. */
function prepare(info, args) {
    if (!args.length && (info.get_boolean('StartupNotify') || info.get_boolean('DBusActivatable')))
        return info;

    const group = GLib.KEY_FILE_DESKTOP_GROUP;
    const file = new GLib.KeyFile();
    file.load_from_file(info.get_filename(), GLib.KeyFileFlags.NONE);
    file.set_string(group, 'Exec', withArgs(info.get_commandline(), args));
    file.set_boolean(group, 'StartupNotify', true);
    file.set_boolean(group, 'DBusActivatable', false);
    return GioUnix.DesktopAppInfo.new_from_keyfile(file);
}

/** The app that opens links now. */
export function defaultBrowser() {
    return Gio.AppInfo.get_default_for_type(TYPES[1], false);
}

export function isDefault() {
    return defaultBrowser()?.get_id() === DESKTOP_ID;
}

/**
 * Makes Linksabbieger the default browser, and remembers the one it replaces.
 *
 * @returns {boolean} false if the desktop doesn't know the app, because the extension never ran
 */
export function makeDefault(settings) {
    const info = findApp(DESKTOP_ID);
    if (!info)
        return false;
    const former = defaultBrowser()?.get_id();
    if (former && !CHOOSERS.includes(former))
        settings.set_string('previous-default', former);
    for (const type of TYPES)
        info.set_as_default_for_type(type);
    return true;
}

/**
 * Tells the desktop about the app if the extension is in the home folder. A
 * package brings these files itself, so then older copies have to go.
 *
 * @param {string} path the folder of the extension
 */
export function registerApp(path) {
    const data = GLib.get_user_data_dir();
    const handler = `${path}/handler.js`;
    const files = Object.entries({
        [`${APP_ID}.desktop`]: 'applications',
        [`${APP_ID}.service`]: 'dbus-1/services',
        [`${APP_ID}.svg`]: 'icons/hicolor/scalable/apps',
    }).map(([name, folder]) => [Gio.File.new_for_path(`${path}/data/${name}`), Gio.File.new_for_path(`${data}/${folder}/${name}`)]);

    if (!path.startsWith(`${data}/`)) {
        files.filter(([, target]) => target.query_exists(null)).forEach(([, target]) => target.delete(null));
        return;
    }

    // The desktop file names the handler in TryExec. Once the extension is
    // removed, the desktop ignores that file, so links open in another browser.
    // The same happens if unpacking an update dropped the permission to run it.
    const wasIgnored = !GLib.file_test(handler, GLib.FileTest.IS_EXECUTABLE);
    if (wasIgnored)
        GLib.chmod(handler, 0o755);

    let changed = false;
    for (const [template, target] of files) {
        const text = read(template).replaceAll('@HANDLER@', handler);
        if (!wasIgnored && target.query_exists(null) && read(target) === text)
            continue;
        GLib.mkdir_with_parents(target.get_parent().get_path(), 0o755);
        target.replace_contents(new TextEncoder().encode(text), null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        changed = true;
    }
    if (!changed)
        return;

    if (GLib.find_program_in_path('update-desktop-database'))
        GLib.spawn_async(null, ['update-desktop-database', `${data}/applications`], null, GLib.SpawnFlags.SEARCH_PATH, null);
    Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ReloadConfig',
        null, null, Gio.DBusCallFlags.NONE, -1, null, null);
}

function read(file) {
    const [, bytes] = file.load_contents(null);
    return new TextDecoder().decode(bytes);
}
