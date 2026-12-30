/**
 * Tests the settings window: loads its pages, uses their widgets and checks
 * what is stored. Only for run.sh: it needs a Shell that knows the extension,
 * and it changes the default browser. The settings stay in memory.
 */

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const root = Gio.File.new_for_path(GLib.getenv('EXTENSION'));
const {BrowsersPage} = await import(root.resolve_relative_path('prefs/browsers.js').get_uri());
const {RulesPage} = await import(root.resolve_relative_path('prefs/rules.js').get_uri());
const {OverlayPage} = await import(root.resolve_relative_path('prefs/overlay.js').get_uri());
const {matchesRegex} = await import(root.resolve_relative_path('desktop.js').get_uri());

if (GLib.getenv('GSETTINGS_BACKEND') !== 'memory')
    throw new Error('Set GSETTINGS_BACKEND=memory, or this test overwrites your settings.');

const source = Gio.SettingsSchemaSource.new_from_directory(root.get_child('schemas').get_path(), Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({settings_schema: source.lookup('org.gnome.shell.extensions.linksabbieger', false)});

// A stand-in, so that it doesn't matter which browsers this computer has.
const FIREFOX = 'org.mozilla.firefox.desktop';
const applications = `${GLib.get_user_data_dir()}/applications`;
GLib.mkdir_with_parents(applications, 0o755);
GLib.file_set_contents(`${applications}/${FIREFOX}`, `[Desktop Entry]
Type=Application
Name=Firefox
Exec=true %u
MimeType=x-scheme-handler/http;x-scheme-handler/https;text/html;
Actions=new-private-window;
[Desktop Action new-private-window]
Name=New Private Window
Exec=true --private-window %u
`);
GLib.spawn_command_line_sync(`update-desktop-database ${applications}`);

const store = (key, value) => settings.set_string(key, JSON.stringify(value));
const stored = key => JSON.parse(settings.get_string(key) || '[]');
const entry = (id, name, app = FIREFOX) => ({id, app, name, args: [], badge: ''});

let window, failures = 0;

/** All widgets below one, in the order in which they appear. */
function* walk(widget) {
    yield widget;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
        yield* walk(child);
}

/** Finds a widget that is on the screen by its class and its title, label or tooltip. */
function find(type, name, nth = 0) {
    const page = window.get_visible_dialog?.() ?? window;
    const hits = [...walk(page)].filter(widget => widget instanceof type && widget.get_mapped() &&
        (name === undefined || [widget.title, widget.label, widget.tooltip_text, widget.placeholder_text].includes(name)));
    if (!hits[nth])
        throw new Error(`There is no ${type.name} "${name}" on the screen`);
    return hits[nth];
}

function equal(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`expected ${JSON.stringify(expected)}\n     but got  ${JSON.stringify(actual)}`);
}

const settle = (time = 60) => new Promise(resolve => GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, time, resolve));

/** Waits until such a widget is on the screen. */
async function appears(type, name, nth) {
    for (let i = 0; i < 50; i++) {
        try {
            return find(type, name, nth);
        } catch {
            await settle(100);
        }
    }
    return find(type, name, nth);
}

async function click(type, name, nth) {
    const widget = await appears(type, name, nth);
    if (widget instanceof Gtk.Button)
        widget.emit('clicked'); // activate() would wait for an animation
    else
        widget.activate();
    await settle();
}

async function menu(row, action) {
    (await appears(Adw.ActionRow, row)).activate_action(`row.${action}`, null);
    await settle();
}

async function test(name, body) {
    for (const key of ['browsers', 'rules', 'otherwise'])
        settings.reset(key);
    store('browsers', [entry('a', 'Alpha'), entry('b', 'Beta'), entry('c', 'Gamma')]);
    window = new Adw.PreferencesWindow({default_width: 680, default_height: 900});
    window.add(new BrowsersPage(window, settings));
    const rules = new RulesPage(window, settings);
    window.add(rules);
    window.add(new OverlayPage(settings));
    window.present();
    await settle(150);
    try {
        await body({showRules: async () => {
            window.set_visible_page(rules);
            await settle();
        }});
        print(`ok   ${name}`);
    } catch (error) {
        failures++;
        print(`FAIL ${name}\n     ${error.message}`);
    }
    window.close();
    await settle();
}

const names = () => stored('browsers').map(({name}) => name).join();

async function run() {
    await test('knows which expressions it can not read', () => {
        equal(['https://.*', 'https://', '('].map(pattern => matchesRegex(pattern, 'HTTPS://a.example/')), [true, false, null]);
    });

    await test('moves browsers', async () => {
        await menu('Alpha', 'movedown');
        equal(names(), 'Beta,Alpha,Gamma');
        await menu('Gamma', 'moveup');
        equal(names(), 'Beta,Gamma,Alpha');
        await menu('Beta', 'moveup'); // is first already
        equal(names(), 'Beta,Gamma,Alpha');
        equal(window.get_focus()?.get_ancestor(Adw.ActionRow)?.title, 'Gamma');
    });

    await test('removes browsers, but not the last one', async () => {
        await menu('Alpha', 'remove');
        await menu('Beta', 'remove');
        equal(names(), 'Gamma');
        await menu('Gamma', 'remove');
        equal(names(), 'Gamma');
    });

    await test('renames a browser', async () => {
        await menu('Beta', 'rename');
        const field = await appears(Gtk.Entry);
        equal(field.text, 'Beta');
        field.text = '  Work ';
        await click(Gtk.Button, 'Rename');
        equal(names(), 'Alpha,Work,Gamma');
    });

    await test('says what is missing and offers a button for it', async () => {
        const banner = [...walk(window)].find(widget => widget instanceof Adw.Banner);
        const until = async condition => {
            for (let i = 0; i < 500 && !condition(); i++)
                await settle(10);
        };
        const says = async text => {
            await until(() => banner.revealed && banner.title.includes(text));
            equal([banner.revealed, banner.title.includes(text)], [true, true]);
        };
        await says('switched off');
        equal(banner.button_label, 'Turn On');
        banner.emit('button-clicked');
        await says('not through Linksabbieger');
        equal(banner.button_label, 'Make Default');
        banner.emit('button-clicked'); // The extension may still be loading.
        await until(() => !banner.revealed);
        equal(banner.revealed, false);
    });

    await test('chooses browsers', async () => {
        settings.reset('browsers');
        await click(Adw.ButtonRow, 'Choose Browsers…');
        await appears(Adw.ActionRow, 'Private window');
        const normal = [...walk(window.get_visible_dialog())].filter(widget => widget instanceof Adw.ActionRow && widget.title === 'Normal window');
        equal(normal.every(row => row.activatable_widget.active), true);
        const before = normal.length;
        find(Adw.ActionRow, 'Private window').activate();
        await settle();
        equal(stored('browsers').length, before + 1);
        equal(stored('browsers').at(-1).name, 'Private');
        equal(stored('browsers').at(-1).args.length, 1);
        find(Adw.ActionRow, 'Private window').activate();
        await settle();
        equal(stored('browsers').length, before);

        // One has to stay.
        for (const row of normal)
            row.activate();
        await settle();
        equal(stored('browsers').length, 1);
        equal(normal.map(row => row.activatable_widget.sensitive), normal.map((_, i) => i < before - 1));
        normal[0].activate();
        await settle();
        equal(normal.every(row => row.activatable_widget.sensitive), before > 1);
    });

    await test('adds a rule', async ({showRules}) => {
        await showRules();
        await click(Adw.ButtonRow, 'Add Rule');
        await settle(400);
        equal(window.get_focus()?.get_parent()?.placeholder_text, 'example.org, github.com/work');
        (await appears(Gtk.Entry, 'example.org, github.com/work')).text = 'github.com';
        await click(Adw.ActionRow, 'Beta');
        equal(stored('rules'), [{name: '', enabled: true, match: 'all', when: [{test: 'site', op: 'is', value: 'github.com'}], then: {do: 'open', browsers: ['b']}}]);
        window.pop_subpage();
        await settle(400);
        find(Adw.ActionRow, 'github.com');
    });

    await test('edits conditions of every kind', async ({showRules}) => {
        await showRules();
        await click(Adw.ButtonRow, 'Add Rule');
        await settle(400);
        const kinds = ['Site', 'Address', 'App', 'Keys held', 'Running browsers', 'Leads to', 'Short link', 'Method'];
        const expected = [['site', 'is', ''], ['url', 'contains', ''], ['app', 'is', ''], ['keys', 'is', 'shift'], ['running', 'is', '1'], ['kind', 'is', 'file'], ['short', 'is', 'yes'], ['method', 'is', '']];
        for (let i = 0; i < kinds.length; i++) {
            find(Gtk.DropDown).selected = i;
            await settle();
            const [{test: what, op, value}] = stored('rules')[0].when;
            equal([what, op, value], expected[i]);
            find(Gtk.DropDown, undefined, 1).selected = 1;
            await settle();
            equal(stored('rules')[0].when[0].op, i === 1 ? 'starts' : 'is-not');
        }
        find(Gtk.DropDown).selected = 3;
        await settle();
        await click(Gtk.ToggleButton, 'Ctrl');
        equal(stored('rules')[0].when[0].value, 'ctrl+shift');
        await click(Gtk.ToggleButton, 'Shift');
        equal(stored('rules')[0].when[0].value, 'ctrl');

        find(Gtk.DropDown).selected = 1;
        await settle();
        find(Gtk.DropDown, undefined, 1).selected = 6; // matches
        await settle();
        const field = find(Gtk.Entry);
        field.text = 'https://(';
        equal(field.has_css_class('error'), true);
        field.text = 'https://.*';
        equal(field.has_css_class('error'), false);
    });

    await test('adds and removes conditions', async ({showRules}) => {
        await showRules();
        await click(Adw.ButtonRow, 'Add Rule');
        await settle(400);
        await click(Adw.ButtonRow, 'Add Condition');
        equal(stored('rules')[0].when.length, 2);
        find(Adw.ComboRow, 'Applies when').selected = 1;
        await settle();
        equal(stored('rules')[0].match, 'any');
        await click(Gtk.Button, 'Remove Condition');
        equal(stored('rules')[0].when.length, 1);
        equal([...walk(window)].some(widget => widget.title === 'Applies when' && widget.get_mapped()), false);
    });

    const site = (value, browser) => ({name: '', enabled: true, match: 'all', when: [{test: 'site', op: 'is', value}], then: {do: 'open', browsers: [browser]}});
    const sites = () => stored('rules').map(rule => rule.when[0].value).join();

    await test('moves, switches off, deletes and restores rules', async ({showRules}) => {
        store('rules', [site('a.example', 'a'), site('b.example', 'b'), site('c.example', 'c')]);
        await showRules();
        await menu('c.example', 'moveup');
        equal(sites(), 'a.example,c.example,b.example');
        find(Gtk.Switch).active = false;
        await settle();
        equal(stored('rules').map(rule => rule.enabled), [false, true, true]);
        await menu('c.example', 'delete');
        equal(sites(), 'a.example,b.example');
        await settle(300);
        await click(Gtk.Button, 'Undo');
        equal(sites(), 'a.example,c.example,b.example');
    });

    await test('deletes a rule in its editor', async ({showRules}) => {
        store('rules', [site('a.example', 'a'), site('b.example', 'b')]);
        await showRules();
        await click(Adw.ActionRow, 'a.example');
        await settle(400);
        await click(Adw.ButtonRow, 'Delete Rule');
        await settle(400);
        equal(sites(), 'b.example');
        find(Adw.ActionRow, 'b.example');
    });

    await test('shows which browsers are gone', async ({showRules}) => {
        store('browsers', [entry('a', 'Alpha'), entry('x', 'Gone', 'org.example.Gone.desktop')]);
        store('rules', [{when: [{test: 'site', op: 'is', value: 'example.org'}], then: {do: 'open', browsers: ['x', 'a']}}]);
        await showRules();
        equal(find(Adw.ActionRow, 'example.org').subtitle, 'Open in Alpha');
        await click(Adw.ActionRow, 'example.org');
        await settle(400);
        equal([find(Adw.ActionRow, 'Alpha').subtitle, find(Adw.ActionRow, 'Gone').subtitle], ['', 'Not installed']);
    });

    await test('takes over rules that were added elsewhere', async ({showRules}) => {
        store('rules', [site('a.example', 'a')]);
        await showRules();
        await click(Adw.ActionRow, 'a.example');
        await settle(400);
        store('rules', [site('new.example', 'b'), ...stored('rules')]);
        await settle(400);
        find(Adw.ActionRow, 'new.example');
        await menu('new.example', 'movedown');
        equal(sites(), 'a.example,new.example');
    });

    await test('changes what happens to all other links', async ({showRules}) => {
        await showRules();
        const action = find(Adw.ComboRow, 'Action');
        action.selected = 1;
        equal(JSON.parse(settings.get_string('otherwise')), {do: 'ask-running', browsers: []});
        action.selected = [...Array(action.model.get_n_items()).keys()].find(i => action.model.get_string(i) === 'Open in these browsers');
        await settle();
        await click(Adw.ActionRow, 'Gamma');
        equal(JSON.parse(settings.get_string('otherwise')), {do: 'open', browsers: ['c']});
    });
}

Adw.init();
// While one page fades into the next, the widgets of both are on the screen.
Gtk.Settings.get_default().gtk_enable_animations = false;
const loop = new GLib.MainLoop(null, false);
run().catch(error => {
    failures++;
    printerr(error, error.stack);
}).finally(() => loop.quit());
await loop.runAsync();
print(failures ? `${failures} failed` : 'All passed');
imports.system.exit(failures ? 1 : 0);
