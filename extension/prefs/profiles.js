/** Finds the ways to open a browser: normally, in a private window, or with one of its profiles. */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {chromiumProfiles, firefoxGroups, firefoxProfiles, groupProfiles, makeEntry, privateArgs, profileFolders, shortName} from '../lib/browsers.js';

const PRIVATE_BADGE = 'view-conceal-symbolic';

/** Prints the profiles in one of Firefox's databases. GJS can't read those itself. */
const READ_GROUP = `
import json, pathlib, sqlite3, sys
database = sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri() + "?mode=ro", uri=True)
print(json.dumps(database.execute("SELECT name, path FROM Profiles ORDER BY id").fetchall()))`;

/**
 * @param {GioUnix.DesktopAppInfo} info a browser
 * @returns {{entry: object, kind: string}[]} entries for the list of browsers
 */
export function findVariants(info) {
    const app = info.get_id();
    const variants = [{entry: makeEntry(app, shortName(info.get_name())), kind: 'Normal window'}];

    const args = privateArgs(info.get_commandline(), readActions(info));
    if (args)
        variants.push({entry: makeEntry(app, 'Private', args, PRIVATE_BADGE), kind: 'Private window'});

    for (const profile of findProfiles(info)) {
        const [letter] = profile.name.trim().toUpperCase() || '?';
        variants.push({entry: makeEntry(app, profile.name, profile.args, letter), kind: 'Profile'});
    }
    return variants;
}

function readActions(info) {
    const file = new GLib.KeyFile();
    file.load_from_file(info.get_filename(), GLib.KeyFileFlags.NONE);
    return info.list_actions().map(id => {
        try {
            return {id, exec: file.get_string(`Desktop Action ${id}`, 'Exec')};
        } catch {
            return {id, exec: ''};
        }
    });
}

function findProfiles(info) {
    const place = profileFolders(info.get_id(), {flatpak: info.get_string('X-Flatpak'), snap: info.get_string('X-SnapInstanceName')});
    if (!place)
        return [];
    const home = GLib.get_home_dir();
    return place.folders.flatMap(({path, name}) => {
        if (place.kind === 'chromium')
            return chromiumProfiles(read(`${home}/${path}/Local State`));

        const ini = read(`${home}/${path}/profiles.ini`);
        const folder = `${home}/${name}`;
        return [
            ...firefoxProfiles(ini, folder),
            ...firefoxGroups(ini).flatMap(group => groupProfiles(run(READ_GROUP, `${home}/${path}/Profile Groups/${group}.sqlite`), folder)),
        ];
    });
}

function read(path) {
    try {
        return new TextDecoder().decode(GLib.file_get_contents(path)[1]);
    } catch {
        return '';
    }
}

function run(script, path) {
    if (!GLib.file_test(path, GLib.FileTest.EXISTS))
        return '';
    try {
        const process = Gio.Subprocess.new(['python3', '-I', '-c', script, path],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        return process.communicate_utf8(null, null)[1] ?? '';
    } catch {
        return ''; // There is no Python.
    }
}
