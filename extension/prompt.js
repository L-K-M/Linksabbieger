/** The overlay that asks which browser opens a link. The Shell draws it, so window managers never see a window. */

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {CheckBox} from 'resource:///org/gnome/shell/ui/checkBox.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {describeLink, encodeInvisible} from './lib/links.js';

const FADE = 100; // milliseconds
const MARGIN = 8; // between the overlay and the edge of the screen
const MIN_WIDTH = 320;
const MAX_COLUMNS = 8;
const FIRST_DIGIT_KEYCODE = 10; // the key left of 2, whatever the layout puts there
const DIM = 170; // opacity of what matters less
const DIRECTIONS = new Map([
    [Clutter.KEY_Up, St.DirectionType.UP],
    [Clutter.KEY_Down, St.DirectionType.DOWN],
    [Clutter.KEY_Left, St.DirectionType.LEFT],
    [Clutter.KEY_Right, St.DirectionType.RIGHT],
    [Clutter.KEY_Tab, St.DirectionType.TAB_FORWARD],
    [Clutter.KEY_ISO_Left_Tab, St.DirectionType.TAB_BACKWARD],
]);

/** The whole address, which may go on in the next line at any place. Left alone, Pango would add hyphens. */
function wrapAnywhere(link) {
    return [...encodeInvisible(link.uri)].join('\u200b');
}

/** A browser with its icon, its name and the number that chooses it. */
const Tile = GObject.registerClass(
class LinksabbiegerTile extends St.Button {
    constructor(browser, {number, isRunning, iconSize, showName, width}) {
        super({
            style_class: 'linksabbieger-tile',
            style: `width: ${width}px;`,
            can_focus: true,
            accessible_name: isRunning ? `${browser.name}, running` : browser.name,
        });
        this.browser = browser;

        const icon = new St.Widget({layout_manager: new Clutter.BinLayout(), x_align: Clutter.ActorAlign.CENTER});
        icon.add_child(new St.Icon({
            gicon: browser.info.get_icon(),
            fallback_icon_name: 'web-browser',
            icon_size: iconSize,
        }));
        if (browser.badge) {
            const isIcon = browser.badge.endsWith('-symbolic');
            const badge = isIcon ? new St.Icon({icon_name: browser.badge}) : new St.Label({text: browser.badge});
            badge.set({style_class: 'linksabbieger-badge', x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.END, x_expand: true, y_expand: true});
            icon.add_child(badge);
        }

        const column = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true, y_expand: true, y_align: Clutter.ActorAlign.START});
        column.add_child(icon);
        column.add_child(new St.Widget({
            style_class: 'app-grid-running-dot linksabbieger-dot',
            x_align: Clutter.ActorAlign.CENTER,
            opacity: isRunning ? 255 : 0,
        }));
        if (showName) {
            const name = new St.Label({text: browser.name, style_class: 'linksabbieger-name', x_align: Clutter.ActorAlign.CENTER});
            name.clutter_text.set({line_wrap: true, ellipsize: Pango.EllipsizeMode.END});
            column.add_child(name);
        }

        const content = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true, y_expand: true});
        content.add_child(column);
        if (number <= 9) {
            content.add_child(new St.Label({
                text: String(number),
                style_class: 'linksabbieger-number',
                opacity: DIM,
                x_align: Clutter.ActorAlign.START,
                y_align: Clutter.ActorAlign.START,
                x_expand: true,
                y_expand: true,
            }));
        }
        this.set_child(content);
    }
});

/**
 * Covers the screen while it is open, so that a click elsewhere closes it.
 *
 * `onDone(browser, remember)` is called once, without a browser if the user
 * closed the overlay.
 */
export const LinkPrompt = GObject.registerClass(
class LinksabbiegerPrompt extends St.Widget {
    constructor({browsers, links, runningApps, anchor, settings, onDone}) {
        super({reactive: true, accessible_role: Atk.Role.DIALOG});
        this.add_constraint(new Clutter.BindConstraint({source: global.stage, coordinate: Clutter.BindCoordinate.ALL}));

        this._links = links;
        this._anchor = anchor;
        this._onDone = onDone;
        this._grab = null;
        this._pointer = global.get_pointer().slice(0, 2).join();

        this._box = new St.BoxLayout({
            style_class: 'popup-menu-content linksabbieger',
            orientation: Clutter.Orientation.VERTICAL,
            reactive: true,
        });
        this.add_child(this._box);

        this._addTiles(browsers, runningApps, settings);
        if (settings.get_boolean('show-address'))
            this._addAddress();
        this.showTarget(links[0]);
        this._addRemember();
        this._waiting = new St.Label({style_class: 'linksabbieger-waiting', visible: false, opacity: DIM});
        this._box.add_child(this._waiting);

        this._listen();
        Main.layoutManager.connectObject('monitors-changed', () => this.queue_relayout(), this);
    }

    _addTiles(browsers, runningApps, settings) {
        const iconSize = settings.get_int('icon-size');
        const showName = settings.get_boolean('show-names');
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        // Large text needs wider tiles, or names would be cut off.
        const textScale = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).get_double('text-scaling-factor');
        const width = Math.round((iconSize + 40) * Math.max(1, textScale));

        this._tiles = browsers.map((browser, i) =>
            new Tile(browser, {number: i + 1, isRunning: runningApps.has(browser.app), iconSize, showName, width}));
        // The others have to fit on one side of the favourite, even if the pointer is in the middle of the screen.
        const beside = Math.floor(this._getArea().width / 2 / ((width + 20) * scale));
        const columns = Math.min(MAX_COLUMNS, 1 + beside);
        this._rows = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL});
        for (let i = 0; i < this._tiles.length; i += columns) {
            const row = new St.BoxLayout();
            this._tiles.slice(i, i + columns).forEach(tile => row.add_child(tile));
            this._rows.add_child(row);
        }
        this._box.add_child(this._rows);
        for (const tile of this._tiles)
            tile.connect('clicked', () => this._finish(tile.browser));
    }

    _addAddress() {
        const row = new St.BoxLayout({style_class: 'linksabbieger-address'});
        this._security = new St.Icon({style_class: 'linksabbieger-security'});
        row.add_child(this._security);

        const brief = new St.BoxLayout({x_expand: true});
        this._site = new St.Label({style_class: 'linksabbieger-site'});
        this._rest = new St.Label({x_expand: true, opacity: DIM});
        // The end of a site's name says whose site it is, so that has to stay visible.
        this._site.clutter_text.ellipsize = Pango.EllipsizeMode.START;
        this._rest.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        brief.add_child(this._site);
        brief.add_child(this._rest);
        this._full = new St.Label({visible: false, x_expand: true});
        this._full.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.END});

        const texts = new St.BoxLayout({x_expand: true});
        texts.add_child(brief);
        texts.add_child(this._full);
        const address = new St.Button({style_class: 'linksabbieger-flat', can_focus: true, x_expand: true, child: texts});
        address.connect('clicked', () => {
            this._full.visible = !this._full.visible;
            brief.visible = !this._full.visible;
        });
        this._address = address;
        this._texts = texts;
        row.add_child(address);

        this._copy = new St.Button({
            style_class: 'linksabbieger-flat',
            can_focus: true,
            accessible_name: 'Copy address',
            child: new St.Icon({icon_name: 'edit-copy-symbolic', style_class: 'popup-menu-icon'}),
        });
        this._copy.connect('clicked', () => this._copyAddress());
        row.add_child(this._copy);
        this._box.add_child(row);
    }

    /** Shows where the link leads. With link shorteners that isn't the address of the link itself. */
    showTarget(link) {
        const several = this._links.length > 1;
        const {site, rest} = describeLink(link);
        const isShortened = link.uri !== this._links[0].uri;
        this.accessible_name = several ? `Open ${this._links.length} links with` : `Open ${site} with`;
        if (!this._address)
            return;

        this._security.icon_name = {https: 'channel-secure-symbolic', http: 'channel-insecure-symbolic', file: 'text-html-symbolic'}[link.scheme];
        this._security.visible = !several;
        this._site.text = several ? `${this._links.length} links` : site;
        this._rest.text = several ? '' : rest;
        this._full.text = (several ? this._links : [link]).map(wrapAnywhere).join('\n');
        this._address.accessible_name = isShortened ? `Leads to ${site}${rest}` : `Address: ${this._site.text}${rest}`;
    }

    _addRemember() {
        const [link] = this._links;
        this.site = this._links.every(({host}) => host === link.host) ? describeLink(link).site : null;
        if (link.scheme === 'file')
            this._remember = new CheckBox('Remember for HTML files');
        else if (this.site)
            this._remember = new CheckBox(`Remember for ${this.site}`);
        else
            return;
        this._remember.add_style_class_name('linksabbieger-remember');
        this._box.add_child(this._remember);
    }

    /** Says that more links are waiting for an answer. */
    set waiting(count) {
        this._waiting.text = count === 1 ? '1 more link after this one' : `${count} more links after this one`;
        this._waiting.visible = count > 0;
    }

    _listen() {
        const outside = new Clutter.ClickGesture({recognize_on_press: true});
        outside.connect('may-recognize', () => {
            const {x, y} = outside.get_coords_abs();
            return !this._box.contains(global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y));
        });
        outside.connect('recognize', () => this._finish(null));
        this.add_action(outside);

        const keys = new Clutter.KeyController();
        keys.connect('key-press', () => this._onKey(keys));
        // Ahead of the buttons, so that _onKey() can keep a key from them.
        this.add_action_full('keys', Clutter.EventPhase.CAPTURE, keys);

        // One mark for mouse and keyboard. It follows the pointer only once that
        // moves: the next of several links opens the overlay at the same place,
        // with the browser below the pointer that was chosen for the last one.
        const motion = new Clutter.MotionController();
        motion.connect('motion', (_, sprite) => {
            const {x, y} = sprite.get_coords();
            if (`${x},${y}` === this._pointer)
                return;
            let actor = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
            while (actor && !(actor instanceof Tile))
                actor = actor.get_parent();
            if (actor && !actor.has_key_focus())
                actor.grab_key_focus();
        });
        this.add_action(motion);
    }

    _onKey(controller) {
        const [, symbol, keycode] = controller.get_key();
        const [, pressed, latched, locked] = controller.get_state();

        // GNOME 50 doesn't do this for us while the overlay has the keyboard.
        if (DIRECTIONS.has(symbol)) {
            const isTab = symbol === Clutter.KEY_Tab || symbol === Clutter.KEY_ISO_Left_Tab;
            this._box.navigate_focus(global.stage.key_focus, DIRECTIONS.get(symbol), isTab);
            return Clutter.EVENT_STOP;
        }
        // A key that is held since before, such as Enter in a terminal, must not choose a browser.
        if (Clutter.get_current_event().get_flags() & Clutter.EventFlags.FLAG_REPEATED)
            return Clutter.EVENT_STOP;
        if (symbol === Clutter.KEY_Escape) {
            this._finish(null);
            return Clutter.EVENT_STOP;
        }
        const isCtrl = (pressed | latched | locked) & Clutter.ModifierType.CONTROL_MASK;
        if (isCtrl && (symbol === Clutter.KEY_c || symbol === Clutter.KEY_C)) {
            this._copyAddress();
            return Clutter.EVENT_STOP;
        }

        const character = String.fromCodePoint(Clutter.keysym_to_unicode(symbol));
        const number = '123456789'.includes(character) ? Number(character) : keycode - FIRST_DIGIT_KEYCODE + 1;
        const tile = number >= 1 && number <= 9 ? this._tiles[number - 1] : null;
        if (!tile)
            return Clutter.EVENT_PROPAGATE;
        this._finish(tile.browser);
        return Clutter.EVENT_STOP;
    }

    _copyAddress() {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, this._links.map(link => link.uri).join('\n'));
        Main.osdWindowManager.showOne(this._anchor.monitor, new Gio.ThemedIcon({name: 'edit-copy-symbolic'}), 'Address copied');
        this._finish(null);
    }

    open() {
        // Below dialogs of the system, such as the one that asks for a password.
        Main.uiGroup.insert_child_below(this, Main.layoutManager.modalDialogGroup);
        // Addresses are never written from right to left. This has to wait until
        // here, because actors take on the direction of their parent.
        this._texts?.set_text_direction(Clutter.TextDirection.LTR);
        this._turnAround();
        this._grab = Main.pushModal(this, {actionMode: Shell.ActionMode.POPUP});
        this._tiles[0].grab_key_focus();
        this.opacity = 0;
        this.ease({opacity: 255, duration: FADE, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    _finish(browser) {
        if (!this._grab)
            return;
        const remember = this._remember?.checked ?? false;
        Main.popModal(this._grab);
        this._grab = null;
        this.reactive = false;
        this.ease({opacity: 0, duration: FADE, mode: Clutter.AnimationMode.EASE_OUT_QUAD, onComplete: () => this.destroy()});
        this._onDone(browser, remember);
    }

    /** Where the overlay may be. Monitors can change while it is open. */
    _getArea() {
        const last = Main.layoutManager.monitors.length - 1;
        if (last >= 0)
            this._area = Main.layoutManager.getWorkAreaForMonitor(Math.min(this._anchor.monitor, last));
        return this._area;
    }

    /** What place() needs to know, across the screen and down. */
    _measure() {
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const margin = MARGIN * scale;
        const area = this._getArea();
        const theme = this._box.get_theme_node();
        const [side, top] = [St.Side.LEFT, St.Side.TOP].map(edge => theme.get_padding(edge) + theme.get_border_width(edge));
        const [, tilesWidth] = this._rows.get_preferred_width(-1);
        const width = Math.min(Math.max(tilesWidth + 2 * side, MIN_WIDTH * scale), area.width - 2 * margin);
        const height = Math.min(this._box.get_preferred_height(width)[1], area.height - 2 * margin);
        const [, tileWidth] = this._tiles[0].get_preferred_width(-1);
        const [, rowHeight] = this._tiles[0].get_parent().get_preferred_height(-1);
        return [
            {pointer: this._anchor.x, inset: side + tileWidth / 2, size: width, start: area.x + margin, end: area.x + area.width - margin},
            {pointer: this._anchor.y, inset: top + rowHeight / 2, size: height, start: area.y + margin, end: area.y + area.height - margin},
        ];
    }

    /**
     * Moves the favourite to the other end if there's no room for the rest beside
     * or below the pointer. Without that, another browser would come to lie below
     * the pointer, and a second click would open the link there.
     */
    _turnAround() {
        const [across, down] = this._measure();
        const {LTR, RTL} = Clutter.TextDirection;
        const direction = this.get_text_direction();
        const isRtl = direction === RTL;
        const isTurned = place(across, !isRtl).miss < place(across, isRtl).miss;
        this._isAtRight = isRtl !== isTurned;
        if (isTurned) {
            this._rows.set_text_direction(isRtl ? LTR : RTL);
            this._tiles.forEach(tile => tile.set_text_direction(direction));
        }

        // Many browsers with large text can fill the screen. Then the top is what stays visible.
        const isFull = down.size === down.end - down.start;
        this._isAtBottom = !isFull && place(down, true).miss < place(down, false).miss;
        if (this._isAtBottom) {
            this._box.set_child_above_sibling(this._rows, null);
            this._rows.get_children().forEach(row => this._rows.set_child_below_sibling(row, null));
        }
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        const [across, down] = this._measure();
        const child = new Clutter.ActorBox();
        child.set_origin(place(across, this._isAtRight).position, place(down, this._isAtBottom).position);
        child.set_size(across.size, down.size);
        this._box.allocate(child);
    }
});

/**
 * Places the overlay in one direction so that the favourite is below the pointer,
 * as far as the screen allows.
 *
 * @param {object} room
 * @param {number} room.pointer
 * @param {number} room.inset from the edge of the overlay to the middle of the favourite
 * @param {number} room.size of the overlay
 * @param {number} room.start of the space for it
 * @param {number} room.end of that space
 * @param {boolean} isAtEnd whether the favourite is at the end of the overlay instead of the start
 * @returns {{position: number, miss: number}} `miss` is the distance between favourite and pointer
 */
function place({pointer, inset, size, start, end}, isAtEnd) {
    const wanted = isAtEnd ? pointer + inset - size : pointer - inset;
    const position = Math.round(Math.max(start, Math.min(wanted, end - size)));
    return {position, miss: Math.abs(position - wanted)};
}
