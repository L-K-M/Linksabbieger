/** The page with the list of browsers. */

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {defaultBrowser, DESKTOP_ID, findApp, installedBrowsers, isDefault, loadBrowsers, makeDefault, UUID} from '../desktop.js';
import {makeEntry, shortName} from '../lib/browsers.js';
import {findVariants} from './profiles.js';
import {appIcon, chooseApp, makeMovable, StoredList} from './widgets.js';

const SHELL = ['org.gnome.Shell', '/org/gnome/Shell', 'org.gnome.Shell.Extensions'];
const OUT_OF_DATE = 4; // ExtensionState in GNOME Shell

export const BrowsersPage = GObject.registerClass(
class LinksabbiegerBrowsersPage extends Adw.PreferencesPage {
    constructor(window, settings) {
        super({title: 'Browsers', icon_name: 'web-browser-symbolic'});
        this._window = window;
        this._settings = settings;
        this._list = new StoredList(settings, 'browsers', () => loadBrowsers(settings));
        this._list.onReplaced = () => this._refresh();

        this.banner = new Adw.Banner({button_style: Adw.BannerButtonStyle.SUGGESTED});
        this.banner.connect('button-clicked', () => this._fix());
        // The user may come back from the system settings.
        window.connect('notify::is-active', () => this._updateBanner());
        const changes = Gio.DBus.session.signal_subscribe(SHELL[0], SHELL[2], 'ExtensionStateChanged', SHELL[1], UUID,
            Gio.DBusSignalFlags.NONE, () => this._updateBanner());
        this._isClosed = false;
        window.connect('close-request', () => {
            Gio.DBus.session.signal_unsubscribe(changes);
            this._isClosed = true;
            return false;
        });
        this._updateBanner();

        this._group = new Adw.PreferencesGroup({description: 'The first one is your favourite. It appears under the pointer.'});
        this.add(this._group);
        const change = new Adw.PreferencesGroup();
        const choose = new Adw.ButtonRow({title: 'Choose Browsers…', start_icon_name: 'list-add-symbolic'});
        choose.connect('activated', () => this._choose());
        change.add(choose);
        this.add(change);

        this._rows = [];
        this._refresh();
    }

    /** Says what keeps Linksabbieger from asking about links, with a button if one can change that. */
    async _updateBanner() {
        const problem = await this._findProblem();
        if (this._isClosed)
            return;
        this.banner.revealed = problem !== null;
        if (!problem)
            return;
        this.banner.title = problem.title;
        this.banner.button_label = problem.button ?? null;
        this._fix = problem.fix;
    }

    async _findProblem() {
        const {enabled, state} = await callShell('GetExtensionInfo');
        if (enabled === false)
            return {title: 'Linksabbieger is switched off, so it can’t ask', button: 'Turn On', fix: () => callShell('EnableExtension')};
        if (state === OUT_OF_DATE)
            return {title: 'Linksabbieger doesn’t know this version of GNOME yet, so it can’t ask'};
        if (isDefault())
            return null;
        const browser = defaultBrowser()?.get_name() ?? 'another app';
        return {title: `Links open in ${browser}, not through Linksabbieger`, button: 'Make Default', fix: () => this._makeDefault()};
    }

    async _makeDefault() {
        // After "Turn On" it takes a moment until the extension has registered the app.
        for (let i = 0; i < 30 && !findApp(DESKTOP_ID); i++)
            await new Promise(resolve => GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, 100, resolve));
        if (!makeDefault(this._settings) && !this._isClosed)
            this._window.add_toast(new Adw.Toast({title: 'Linksabbieger could not register itself as a browser'}));
        this._updateBanner();
    }

    /** Rebuilds the rows. The keyboard stays in the row that the user worked with. */
    _refresh(focused = -1) {
        this._rows.forEach(row => this._group.remove(row));
        const {items} = this._list;
        this._rows = items.map((entry, index) => {
            const info = findApp(entry.app);
            const row = new Adw.ActionRow({title: entry.name, subtitle: describe(entry, info), use_markup: false});
            row.add_prefix(appIcon(info));
            const menu = makeMovable(row, {
                index,
                count: items.length,
                onMove: (from, to) => {
                    this._list.move(from, to);
                    this._refresh(to);
                },
                actions: [
                    ['Rename…', () => this._rename(entry, index)],
                    ['Remove', () => this._remove(entry), items.length > 1],
                ],
            });
            this._group.add(row);
            if (index === focused)
                menu.grab_focus();
            return row;
        });
    }

    _rename(entry, index) {
        const name = new Gtk.Entry({text: entry.name, activates_default: true});
        const dialog = new Adw.AlertDialog({heading: 'Rename Browser', extra_child: name, default_response: 'rename', close_response: 'cancel'});
        dialog.add_response('cancel', 'Cancel');
        dialog.add_response('rename', 'Rename');
        dialog.set_response_appearance('rename', Adw.ResponseAppearance.SUGGESTED);
        name.connect('changed', () => dialog.set_response_enabled('rename', name.text.trim() !== ''));
        dialog.connect('response', (_, response) => {
            if (response !== 'rename')
                return;
            entry.name = name.text.trim();
            this._list.save();
            this._refresh(index);
        });
        dialog.focus_widget = name;
        dialog.present(this._window);
    }

    _remove(entry) {
        this._list.items = this._list.items.filter(({id}) => id !== entry.id);
        this._list.save();
        this._refresh();
    }

    _add(entry) {
        this._list.items.push(entry);
        this._list.save();
        this._refresh();
    }

    /** Offers all installed browsers with their profiles and private windows. */
    _choose() {
        const dialog = new Adw.PreferencesDialog({title: 'Choose Browsers', content_width: 480, content_height: 640});
        const page = new Adw.PreferencesPage();
        dialog.add(page);
        const checks = [];
        const keepOne = () => checks.forEach(check => {
            check.sensitive = !check.active || this._list.items.length > 1;
        });

        for (const info of installedBrowsers(this._settings)) {
            const group = new Adw.PreferencesGroup({title: shortName(info.get_name())});
            const variants = findVariants(info);
            const hasProfiles = variants.some(({kind}) => kind === 'Profile');
            for (const {entry, kind} of variants) {
                const check = new Gtk.CheckButton({
                    active: this._list.items.some(({id}) => id === entry.id),
                    valign: Gtk.Align.CENTER,
                });
                check.connect('toggled', () => {
                    if (check.active)
                        this._add(entry);
                    else
                        this._remove(entry);
                    keepOne();
                });
                checks.push(check);
                const isProfile = kind === 'Profile';
                const row = new Adw.ActionRow({
                    title: isProfile ? entry.name : kind,
                    subtitle: isProfile ? kind : hasProfiles ? 'With the profile that was used last' : '',
                    use_markup: false,
                    activatable_widget: check,
                });
                row.add_prefix(check);
                group.add(row);
            }
            page.add(group);
        }
        keepOne();

        const other = new Adw.PreferencesGroup({description: 'Any app can be in the list, for example a video player.'});
        const choose = new Adw.ButtonRow({title: 'Add Another App…'});
        choose.connect('activated', () => chooseApp(dialog, info => {
            dialog.close();
            if (!this._list.items.some(({id}) => id === info.get_id()))
                this._add(makeEntry(info.get_id(), shortName(info.get_name())));
        }));
        other.add(choose);
        page.add(other);
        dialog.present(this._window);
    }
});

/** Calls the Shell about this extension. It answers with nothing if the Shell doesn't know it. */
function callShell(method) {
    return new Promise(resolve => {
        Gio.DBus.session.call(...SHELL, method, new GLib.Variant('(s)', [UUID]), null, Gio.DBusCallFlags.NONE, -1, null, (bus, result) => {
            try {
                resolve(bus.call_finish(result).recursiveUnpack()[0]);
            } catch {
                resolve({});
            }
        });
    });
}

/** The second line of a row: what sets this entry apart. */
export function describe({name, args}, info) {
    if (!info)
        return 'Not installed';
    const app = shortName(info.get_name());
    if (args.some(arg => /private|incognito/i.test(arg)))
        return `Private window in ${app}`;
    if (args.length)
        return `Profile in ${app}`;
    return name === app ? '' : app;
}
