/** The page about the overlay. */

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import {APP_ID, OBJECT_PATH} from '../desktop.js';

export const OverlayPage = GObject.registerClass(
class LinksabbiegerOverlayPage extends Adw.PreferencesPage {
    constructor(settings) {
        super({title: 'Overlay', icon_name: 'preferences-desktop-appearance-symbolic'});

        const look = new Adw.PreferencesGroup();
        const size = Adw.SpinRow.new_with_range(32, 96, 8);
        size.title = 'Icon size';
        const names = new Adw.SwitchRow({title: 'Names of the browsers'});
        const address = new Adw.SwitchRow({title: 'Address of the link'});
        const expand = new Adw.SwitchRow({
            title: 'Look up short links',
            subtitle: 'Asks bit.ly and similar services where a link leads and shows that. The service sees the request before you decide.',
        });
        settings.bind('icon-size', size, 'value', Gio.SettingsBindFlags.DEFAULT);
        settings.bind('show-names', names, 'active', Gio.SettingsBindFlags.DEFAULT);
        settings.bind('show-address', address, 'active', Gio.SettingsBindFlags.DEFAULT);
        settings.bind('expand-short-links', expand, 'active', Gio.SettingsBindFlags.DEFAULT);
        address.bind_property('active', expand, 'sensitive', GObject.BindingFlags.SYNC_CREATE);
        [size, names, address, expand].forEach(row => look.add(row));
        this.add(look);

        const group = new Adw.PreferencesGroup();
        const preview = new Adw.ButtonRow({title: 'Show the Overlay'});
        preview.connect('activated', () => {
            Gio.DBus.session.call(APP_ID, OBJECT_PATH, 'org.freedesktop.Application', 'ActivateAction',
                new GLib.Variant('(sava{sv})', ['preview', [], {}]), null, Gio.DBusCallFlags.NONE, -1, null, null);
        });
        group.add(preview);
        this.add(group);
    }
});
