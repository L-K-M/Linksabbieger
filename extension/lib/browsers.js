/**
 * Browser entries: an app, or an app with arguments for a profile or a private window.
 *
 * This module knows nothing about GNOME, so the tests run it with Node.
 */

import {readList} from './rules.js';

/** Where Chromium's relatives keep their profiles, by desktop file ID. */
const CHROMIUM_FOLDERS = {
    'chromium-browser': 'chromium',
    'chromium': 'chromium',
    'chromium_chromium': 'chromium',
    'org.chromium.Chromium': 'chromium',
    'google-chrome': 'google-chrome',
    'google-chrome-beta': 'google-chrome-beta',
    'google-chrome-unstable': 'google-chrome-unstable',
    'com.google.Chrome': 'google-chrome',
    'brave-browser': 'BraveSoftware/Brave-Browser',
    'com.brave.Browser': 'BraveSoftware/Brave-Browser',
    'microsoft-edge': 'microsoft-edge',
    'com.microsoft.Edge': 'microsoft-edge',
    'vivaldi-stable': 'vivaldi',
    'com.vivaldi.Vivaldi': 'vivaldi',
};

/** Where Firefox's relatives keep theirs: the old place and the newer one. */
const FIREFOX_FOLDERS = [
    [/firefox/i, ['.mozilla/firefox', '.config/mozilla/firefox']],
    [/librewolf/i, ['.librewolf', '.config/librewolf/librewolf']],
    [/waterfox/i, ['.waterfox']],
    [/floorp/i, ['.floorp']],
    [/zen/i, ['.zen', '.config/zen']],
];

/**
 * Reads the stored browsers.
 *
 * @param {string} json the stored text
 */
export function readBrowsers(json) {
    return readList(json, ({id, app, name, args = [], badge}) => id && app && args.every(arg => typeof arg === 'string') && {
        id: String(id),
        app: String(app),
        name: String(name ?? ''),
        args,
        badge: String(badge ?? ''),
    });
}

/**
 * Makes an entry. The ID depends only on the app and its arguments, so rules
 * find a browser again that was removed and added later.
 */
export function makeEntry(app, name, args = [], badge = '') {
    return {id: [app, ...args].join(' '), app, name, args, badge};
}

/** "Google Chrome" is just "Chrome" to the people who use it. */
export function shortName(name) {
    return name.replace(/^(Google|Mozilla|Microsoft)\s+(?=\S)/i, '').replace(/(?<=\S)(\s+Web)?\s+Browser$/i, '');
}

/** Splits the Exec line of a desktop file, apart from field codes such as %u. */
function words(exec) {
    return (exec.match(/"(?:\\.|[^"])*"|\S+/g) ?? []).filter(word => !/^(%\w|@@\w?)$/.test(word));
}

/**
 * Finds out how a browser opens a private window: with the arguments that the
 * matching action in its desktop file has and its normal command doesn't.
 *
 * @param {string} exec the normal Exec line
 * @param {{id: string, exec: string}[]} actions the actions of the desktop file
 * @returns {string[]|null} null if the browser has no such action
 */
export function privateArgs(exec, actions) {
    const usual = words(exec).slice(1);
    for (const action of actions) {
        const args = words(action.exec).slice(1).filter(word => !usual.includes(word));
        if (args.length && /private|incognito/i.test(`${action.id} ${args.join(' ')}`))
            return args;
    }
    return null;
}

/** Puts arguments into an Exec line, before the place where the link goes. */
export function withArgs(exec, args) {
    if (!args.length)
        return exec;
    const quoted = args.map(arg => `'${arg.replace(/'/g, "'\\''").replace(/%/g, '%%')}'`).join(' ');
    const place = exec.search(/(^|\s)(@@\w?|%[a-z])(\s|$)/i);
    return place < 0 ? `${exec} ${quoted}` : `${exec.slice(0, place)} ${quoted}${exec.slice(place)}`;
}

/**
 * Finds the folders in the home folder where an app may keep its profiles.
 *
 * A Flatpak or Snap has its own folders and can't see those of other packages.
 * A Flatpak also has its own name for some of them, and Firefox recognizes a
 * profile that is open already only by that name.
 *
 * @param {string} app the desktop file ID
 * @param {{flatpak?: string|null, snap?: string|null}} origin the ID of the
 *     Flatpak or the name of the Snap that the app comes from
 * @returns {{kind: string, folders: {path: string, name: string}[]}|null} null
 *     if the app is unknown
 */
export function profileFolders(app, {flatpak, snap} = {}) {
    const id = app.replace(/\.desktop$/, '');
    const chromium = CHROMIUM_FOLDERS[id];
    const folders = chromium ? [`.config/${chromium}`] : FIREFOX_FOLDERS.find(([pattern]) => pattern.test(id))?.[1];
    if (!folders)
        return null;
    return {
        kind: chromium ? 'chromium' : 'firefox',
        folders: folders.map(folder => {
            if (snap)
                folder = `snap/${snap}/common/${folder.replace(/^\.config\/(?=chromium$)/, '')}`;
            if (!flatpak)
                return {path: folder, name: folder};
            const path = `.var/app/${flatpak}/${folder.replace(/^\.config\//, 'config/')}`;
            return {path, name: folder.startsWith('.config/') ? path : folder};
        }),
    };
}

/**
 * Reads the profiles from Chromium's "Local State" file.
 *
 * @returns {{name: string, args: string[]}[]} empty unless there are several
 */
export function chromiumProfiles(json) {
    let profiles;
    try {
        profiles = JSON.parse(json).profile.info_cache;
    } catch {
        return [];
    }
    const list = Object.entries(profiles ?? {}).map(([folder, info]) => ({
        name: String(info?.name || folder),
        args: [`--profile-directory=${folder}`],
    }));
    return list.length > 1 ? list : [];
}

/**
 * Reads the profiles from Firefox's profiles.ini, without the ones Firefox
 * made for itself: those open without a profile anyway.
 *
 * @param {string} ini the text of the file
 * @param {string} folder the folder it is in, as Firefox calls it
 * @returns {{name: string, args: string[]}[]}
 */
export function firefoxProfiles(ini, folder) {
    return iniProfiles(ini)
        .filter(({Name, StoreID}) => Name && !StoreID && !/^(dev-edition-)?default(-\w+)*$/.test(Name))
        .map(({Name, Path, IsRelative}) => ({name: Name, args: ['--profile', IsRelative === '0' ? Path : `${folder}/${Path}`]}));
}

/** The groups of newer profiles, those that Firefox shows in its own menu. Each has a database. */
export function firefoxGroups(ini) {
    return [...new Set(iniProfiles(ini).map(({StoreID}) => StoreID).filter(id => id && /^[\w-]+$/.test(id)))];
}

/**
 * Reads the profiles of such a group.
 *
 * @param {string} json a list of [name, path]
 * @param {string} folder the folder of profiles.ini, as Firefox calls it
 * @returns {{name: string, args: string[]}[]} empty unless there are several
 */
export function groupProfiles(json, folder) {
    let rows;
    try {
        rows = JSON.parse(json);
    } catch {
        return [];
    }
    const list = rows.map(([name, path]) => ({name, args: ['--profile', path.startsWith('/') ? path : `${folder}/${path}`]}));
    return list.length > 1 ? list : [];
}

function iniProfiles(ini) {
    return ini.split(/^\[/m).filter(section => /^Profile\d+\]/.test(section))
        .map(section => Object.fromEntries([...section.matchAll(/^(\w+)=(.*)$/gm)].map(([, key, value]) => [key, value.trim()])));
}
