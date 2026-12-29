/** Parts that several pages of the settings share. */

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {DESKTOP_ID} from '../desktop.js';

/** A list that is stored as JSON in one setting. */
export class StoredList {
    /**
     * @param {Gio.Settings} settings
     * @param {string} key
     * @param {() => object[]} read
     */
    constructor(settings, key, read) {
        this._settings = settings;
        this._key = key;
        this.items = read();
        this._written = settings.get_string(key);
        /** Called when the list was changed elsewhere, for example with "Remember" in the overlay. */
        this.onReplaced = () => {};
        settings.connect(`changed::${key}`, () => {
            if (settings.get_string(key) === this._written)
                return;
            this._written = settings.get_string(key);
            this.items = read();
            this.onReplaced();
        });
    }

    save() {
        this._written = JSON.stringify(this.items);
        this._settings.set_string(this._key, this._written);
    }

    move(from, to) {
        this.items.splice(to, 0, ...this.items.splice(from, 1));
        this.save();
    }
}

/** The icon of an app, or a stand-in if it isn't installed. */
export function appIcon(info) {
    return new Gtk.Image({gicon: info?.get_icon() ?? new Gio.ThemedIcon({name: 'application-x-executable'}), pixel_size: 32});
}

export function button(icon, tooltip, onClick) {
    const widget = nameForReaders(tooltip, new Gtk.Button({icon_name: icon, tooltip_text: tooltip, valign: Gtk.Align.CENTER, css_classes: ['flat']}));
    widget.connect('clicked', onClick);
    return widget;
}

/** Tells screen readers what a widget is for, if no text next to it says so. */
export function nameForReaders(name, widget) {
    widget.update_property([Gtk.AccessibleProperty.LABEL], [name]);
    return widget;
}

/**
 * Makes a row movable: by dragging, and from a menu for those who can't drag.
 *
 * @param {Adw.ActionRow} row
 * @param {object} options
 * @param {number} options.index the place of the row in its list
 * @param {number} options.count the number of rows in the list
 * @param {(from: number, to: number) => void} options.onMove
 * @param {[string, () => void][]} options.actions further entries for the menu
 * @returns {Gtk.MenuButton} the button that opens the menu
 */
export function makeMovable(row, {index, count, onMove, actions}) {
    row.add_prefix(new Gtk.Image({icon_name: 'list-drag-handle-symbolic', css_classes: ['dimmed']}));

    const source = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
    let grip = [0, 0];
    source.connect('prepare', (_, x, y) => {
        grip = [x, y];
        const value = new GObject.Value();
        value.init(GObject.TYPE_INT);
        value.set_int(index);
        return Gdk.ContentProvider.new_for_value(value);
    });
    source.connect('drag-begin', (_, drag) => {
        const card = new Gtk.ListBox({css_classes: ['boxed-list'], width_request: row.get_width()});
        card.append(new Adw.ActionRow({title: row.title, subtitle: row.subtitle, use_markup: false}));
        Gtk.DragIcon.get_for_drag(drag).child = card;
        drag.set_hotspot(...grip);
    });
    row.add_controller(source);

    const target = Gtk.DropTarget.new(GObject.TYPE_INT, Gdk.DragAction.MOVE);
    target.connect('drop', (_, from) => {
        // The rows are rebuilt, which must wait until the drag is over.
        if (from !== index)
            GLib.idle_add_once(GLib.PRIORITY_DEFAULT, () => onMove(from, index));
        return true;
    });
    row.add_controller(target);

    const menu = new Gio.Menu();
    const group = new Gio.SimpleActionGroup();
    const sections = [
        [['Move Up', () => onMove(index, index - 1), index > 0], ['Move Down', () => onMove(index, index + 1), index < count - 1]],
        actions,
    ];
    for (const entries of sections) {
        const section = new Gio.Menu();
        for (const [label, callback, enabled = true] of entries) {
            const name = label.toLowerCase().replace(/\W/g, '');
            const action = new Gio.SimpleAction({name, enabled});
            action.connect('activate', callback);
            group.add_action(action);
            section.append(label, `row.${name}`);
        }
        menu.append_section(null, section);
    }
    row.insert_action_group('row', group);
    const menuButton = new Gtk.MenuButton({
        icon_name: 'view-more-symbolic',
        tooltip_text: 'More Actions',
        menu_model: menu,
        valign: Gtk.Align.CENTER,
        css_classes: ['flat'],
    });
    nameForReaders(`More Actions for ${row.title}`, menuButton);
    row.add_suffix(menuButton);
    return menuButton;
}

/**
 * Lets the user choose one of the installed apps.
 *
 * @param {Gtk.Widget} parent
 * @param {(info: Gio.AppInfo) => void} onChosen
 */
export function chooseApp(parent, onChosen) {
    const dialog = new Adw.Dialog({title: 'Choose an App', content_width: 420, content_height: 560});
    const search = new Gtk.SearchEntry({placeholder_text: 'Search apps', hexpand: true});
    const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, valign: Gtk.Align.START, css_classes: ['boxed-list']});
    list.set_placeholder(new Gtk.Label({label: 'No app has this name.', margin_top: 24, margin_bottom: 24, css_classes: ['dimmed']}));

    const apps = Gio.AppInfo.get_all().filter(info => info.should_show() && info.get_id() !== DESKTOP_ID)
        .sort((a, b) => a.get_name().localeCompare(b.get_name()));
    for (const info of apps) {
        const row = new Adw.ActionRow({title: info.get_name(), use_markup: false, activatable: true});
        row.add_prefix(appIcon(info));
        row.connect('activated', () => {
            dialog.close();
            onChosen(info);
        });
        list.append(row);
    }
    const matches = row => row.title.toLowerCase().includes(search.text.trim().toLowerCase());
    list.set_filter_func(matches);
    search.connect('search-changed', () => list.invalidate_filter());
    search.connect('activate', () => [...list].find(matches)?.activate());

    const header = new Adw.HeaderBar({title_widget: search});
    const content = new Adw.Clamp({child: list, margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12});
    const view = new Adw.ToolbarView({content: new Gtk.ScrolledWindow({child: content, hscrollbar_policy: Gtk.PolicyType.NEVER})});
    view.add_top_bar(header);
    dialog.child = view;
    dialog.focus_widget = search;
    search.set_key_capture_widget(dialog);
    dialog.present(parent);
}
