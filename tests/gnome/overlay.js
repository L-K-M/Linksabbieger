/** Tests the extension in a Shell: links go in, and stand-ins for browsers say what came out. */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {evaluate, opened, setEnabled, settings, sleep, startShell, until, useProxy} from './session.js';

const PAGE = 'https://example.org/a?b=c&d=%20#e';
const id = name => `org.example.${name}.desktop`;
let failures = 0;

function equal(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`expected ${JSON.stringify(expected)}\n     but got  ${JSON.stringify(actual)}`);
}

/** Opens links the way apps do. */
function open(...uris) {
    Gio.DBus.session.call_sync('ch.lkmc.Linksabbieger', '/ch/lkmc/Linksabbieger', 'org.freedesktop.Application', 'Open',
        new GLib.Variant('(asa{sv})', [uris, {}]), null, Gio.DBusCallFlags.NONE, 10_000, null);
}

/** Whether the extension gets the links, and not the helper. There may also be one from an installed package. */
function isServing() {
    const [app, shell] = ['ch.lkmc.Linksabbieger', 'org.gnome.Shell'].map(name => {
        try {
            return Gio.DBus.session.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'GetNameOwner',
                new GLib.Variant('(s)', [name]), null, Gio.DBusCallFlags.NONE, 10_000, null).recursiveUnpack()[0];
        } catch {
            return null; // Nobody has the name.
        }
    });
    return app !== null && app === shell;
}

const key = name => evaluate(`keyboard.notify_keyval(now(), Clutter.KEY_${name}, 1); keyboard.notify_keyval(now(), Clutter.KEY_${name}, 0); return true`);
// The Shell gets events from another thread, so on a busy computer a link can be faster than the pointer or a key.
const move = async (x, y) => {
    evaluate(`pointer.notify_absolute_motion(now(), ${x}, ${y}); return true`);
    await until(() => evaluate(`const [px, py] = global.get_pointer(); return Math.hypot(px - ${x}, py - ${y}) < 2`), 'the pointer to arrive');
};
const hold = async (name, mask) => {
    evaluate(`keyboard.notify_keyval(now(), Clutter.KEY_${name}, 1); return true`);
    await until(() => evaluate(`return (global.get_pointer()[2] & Clutter.ModifierType.${mask}) !== 0`), 'the key to arrive');
};
const release = name => evaluate(`keyboard.notify_keyval(now(), Clutter.KEY_${name}, 0); return true`);
const press = () => evaluate('pointer.notify_button(now(), 1, 1); pointer.notify_button(now(), 1, 0); return true');

/** What the overlay shows, or null if there is none. */
const overlay = () => evaluate(`
    if (!overlay?._box.has_allocation())
        return null;
    const [x, y] = overlay._box.get_transformed_position();
    const {width, height} = overlay._box;
    const focus = global.stage.key_focus;
    return {
        name: overlay.accessible_name,
        tiles: overlay._tiles.map(tile => tile.accessible_name).join(),
        focus: focus?.browser?.name ?? focus?.accessible_name,
        waiting: overlay._waiting.visible ? overlay._waiting.text : '',
        remember: overlay._remember?.getLabelActor().text ?? '',
        box: [x, y, width, height].map(Math.round),
    };`);
const appears = () => until(overlay, 'the overlay');
const focusIs = name => until(() => overlay()?.focus === name, () => `the focus on ${name}; it is on ${overlay()?.focus}`);
const isGone = () => until(() => !overlay(), 'the overlay to close');

const launch = name => evaluate(`imports.gi.GioUnix.DesktopAppInfo.new('${id(name)}').launch([], global.create_app_launch_context(0, -1)); return true`);
const windows = () => evaluate('return global.get_window_actors().map(actor => actor.meta_window).map(window => window.wm_class + (window.has_focus() ? "*" : "")).sort().join()');
const closeWindows = async () => {
    evaluate('global.get_window_actors().forEach(actor => actor.meta_window.delete(global.get_current_time())); return true');
    await until(() => windows() === '', 'the windows to close');
};

/** How many links wait for a browser that isn't ready, or null if every browser is. */
const held = () => evaluate(`
    const apps = [...Main.extensionManager.lookup('linksabbieger@lkmc.ch').stateObj._launcher._apps.values()];
    return apps.length ? apps.flatMap(app => app.waiting).length : null;`);

/** The titles of the notifications since the last call. */
const notified = () => evaluate(`
    const notifications = Main.messageTray.getSources().flatMap(source => [...source.notifications]);
    const titles = notifications.map(notification => notification.title);
    notifications.forEach(notification => notification.destroy());
    return [...new Set(titles)].join();`);

/** Switches the second screen off or on. */
function useScreens(count) {
    const call = (method, parameters) => Gio.DBus.session.call_sync('org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig',
        'org.gnome.Mutter.DisplayConfig', method, parameters, null, Gio.DBusCallFlags.NONE, 10_000, null);
    const [serial, monitors] = call('GetCurrentState', null).recursiveUnpack();
    let x = 0;
    const screens = monitors.slice(0, count).map(([[connector], [[mode, width]]], i) => {
        const screen = [x, 0, 1, 0, i === 0, [[connector, mode, {}]]];
        x += width;
        return screen;
    });
    call('ApplyMonitorsConfig', new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [serial, 1, screens, {}]));
}

const rule = (test, op, value, then) => ({name: '', enabled: true, match: 'all', when: [{test, op, value}], then});
const setRules = (...rules) => {
    settings.set_string('rules', JSON.stringify(rules));
    Gio.Settings.sync();
};

async function test(name, body) {
    if (!name.includes(ARGV[0] ?? ''))
        return;
    // GNOME itself leaves settings objects behind that can freeze it, see AGENTS.md. They go while no setting changes.
    Gio.Settings.sync();
    evaluate('imports.system.gc(); return true');
    settings.set_string('browsers', JSON.stringify([
        {id: id('Alder'), app: id('Alder'), name: 'Alder', args: []},
        {id: 'private', app: id('Alder'), name: 'Private', args: ['--private-window'], badge: 'view-conceal-symbolic'},
        {id: 'work', app: id('Birch'), name: 'Work', args: ['--profile', "/x/it's 100% mine"], badge: 'W'},
        {id: id('Window'), app: id('Window'), name: 'Window', args: []},
    ]));
    for (const setting of ['rules', 'otherwise', 'show-address'])
        settings.reset(setting);
    Gio.Settings.sync();
    await move(800, 500);
    notified();
    try {
        await body();
        equal(overlay(), null);
        equal(evaluate('return Main.modalCount'), 0);
        print(`ok   ${name}`);
    } catch (error) {
        failures++;
        print(`FAIL ${name}\n     ${error.message}`);
        ['Shift_L', 'Control_L'].forEach(release);
        for (let quiet = 0; quiet < 5; quiet++, await sleep(50)) {
            if (evaluate('return !!overlay')) {
                key('Escape');
                quiet = 0;
            }
        }
        await opened();
    }
}

const shell = await startShell();
await until(isServing, 'the extension');

await test('asks at the pointer, with the favourite below it', async () => {
    open(PAGE);
    const {name, tiles, focus, box: [x, y, width, height]} = await appears();
    equal([name, tiles, focus], ['Open example.org with', 'Alder,Private,Work,Window', 'Alder']);
    if (x > 800 || x + width < 800 || y > 500 || y + height < 500)
        throw new Error(`It is at ${[x, y, width, height]}`);
    equal(await opened(), []);
    press();
    equal(await opened(1), [`Alder ${PAGE}`]);
});

await test('opens the browser with the number', async () => {
    open(PAGE);
    await appears();
    key('2');
    equal(await opened(1), [`Alder --private-window ${PAGE}`]);
    open(PAGE);
    await appears();
    key('3');
    equal(await opened(1), [`Birch --profile /x/it's 100% mine ${PAGE}`]);
    open(PAGE);
    await appears();
    key('9');
    await sleep(100);
    equal(overlay().focus, 'Alder');
    key('Escape');
    equal(await opened(), []);
});

await test('goes to a browser with the arrow keys and the mouse', async () => {
    open(PAGE);
    await appears();
    key('Right');
    key('Right');
    await focusIs('Work');
    key('Left');
    await focusIs('Private');
    key('Return');
    equal(await opened(1), [`Alder --private-window ${PAGE}`]);

    open(PAGE);
    await appears();
    await move(980, 500);
    await focusIs('Work');
    key('Tab');
    await focusIs('Window');
    key('Tab');
    await focusIs('Address: example.org/a?b=c&d=%20#e');
    key('ISO_Left_Tab');
    await focusIs('Window');
    key('Down');
    await until(() => overlay().focus !== 'Window', 'the focus below the browsers');
    key('Up');
    await until(() => overlay().tiles.split(',').includes(overlay().focus), 'the focus on a browser');
    key('Escape');
    equal(await opened(), []);
});

await test('closes without opening anything', async () => {
    open(PAGE);
    await appears();
    key('Escape');
    await isGone();
    open(PAGE);
    await appears();
    await move(100, 900);
    press();
    await isGone();
    equal(await opened(), []);
});

await test('ignores keys that are held since before', async () => {
    for (const name of ['Return', '2', 'Escape']) {
        evaluate(`keyboard.notify_keyval(now(), Clutter.KEY_${name}, 1); return true`);
        await sleep(100); // until the key has arrived somewhere
        open(PAGE);
        await appears();
        await sleep(700); // until the key repeats
        evaluate(`keyboard.notify_keyval(now(), Clutter.KEY_${name}, 0); return true`);
        await sleep(100);
        equal(overlay()?.focus, 'Alder');
        key(name);
        await isGone();
    }
    equal(await opened(2), [`Alder --private-window ${PAGE}`, `Alder ${PAGE}`]);
});

await test('takes a number while Ctrl is held', async () => {
    await hold('Control_L', 'CONTROL_MASK'); // terminals open links with Ctrl and a click
    open(PAGE);
    await appears();
    key('2');
    release('Control_L');
    equal(await opened(1), [`Alder --private-window ${PAGE}`]);
});

await test('copies the address', async () => {
    open(PAGE);
    await appears();
    evaluate('keyboard.notify_keyval(now(), Clutter.KEY_Control_L, 1); keyboard.notify_keyval(now(), Clutter.KEY_c, 1); keyboard.notify_keyval(now(), Clutter.KEY_c, 0); keyboard.notify_keyval(now(), Clutter.KEY_Control_L, 0); return true');
    await isGone();
    evaluate('St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_, text) => { global.testClipboard = text; }); return true');
    await until(() => evaluate('return global.testClipboard ?? null'), 'the clipboard');
    equal(evaluate('return global.testClipboard'), PAGE);
    equal(await opened(), []);
});

await test('stays on the screen', async () => {
    for (const [x, y] of [[0, 0], [1599, 0], [0, 999], [1599, 999]]) {
        await move(x, y);
        open(PAGE);
        const {box: [left, top, width, height]} = await appears();
        equal([left >= 0, top >= 0, left + width <= 1600, top + height <= 1000], [true, true, true, true]);
        key('Escape');
        await isGone();
    }
});

await test('has the favourite below the pointer at every edge', async () => {
    const few = settings.get_string('browsers');
    const many = JSON.stringify(Array.from({length: 11}, (_, i) => ({id: `${i}`, app: id(i ? 'Birch' : 'Alder'), name: `${i + 1}`, args: []})));
    for (const browsers of [few, many]) {
        settings.set_string('browsers', browsers);
        Gio.Settings.sync();
        for (const [x, y] of [[25, 500], [1300, 500], [1575, 500], [800, 60], [800, 900], [800, 975], [25, 975], [1575, 975]]) {
            await move(x, y);
            open(PAGE);
            const {box: [left, top, width, height]} = await appears();
            equal([left >= 0, top >= 0, left + width <= 1600, top + height <= 1000], [true, true, true, true]);
            press();
            equal([x, y, await opened(1)], [x, y, [`Alder ${PAGE}`]]);
        }
    }
});

await test('follows rules', async () => {
    setRules(rule('site', 'is', 'example.org', {do: 'open', browsers: ['work']}), rule('url', 'regex', '.*/both', {do: 'open', browsers: ['private', id('Alder')]}));
    open('https://sub.example.org/x');
    equal(await opened(1), ["Birch --profile /x/it's 100% mine https://sub.example.org/x"]);
    open('https://other.example/both');
    equal(await opened(2), ['Alder --private-window https://other.example/both', 'Alder https://other.example/both']);
    open('https://example.org@evil.example/');
    await appears();
    key('Escape');
    equal(await opened(), []);
});

await test('reads names of sites like a browser', async () => {
    setRules(rule('site', 'is', 'bücher.example, example.org', {do: 'open', browsers: ['work']}));
    for (const address of ['https://xn--bcher-kva.example/', 'https://BÜCHER.example/', 'https://%65xample.org/', 'https://example\u3002org/']) {
        open(address);
        equal(await opened(1), [`Birch --profile /x/it's 100% mine ${address}`]);
    }
    open('https://example\u1806.org/'); // GLib drops this character, browsers don't
    equal((await appears()).name, 'Open example%E1%A0%86.org with');
    key('Escape');
    await isGone();
});

await test('looks at the keys that are held', async () => {
    setRules(rule('keys', 'is', 'shift', {do: 'ask'}));
    settings.set_string('otherwise', JSON.stringify({do: 'favourite'}));
    Gio.Settings.sync();
    open(PAGE);
    equal(await opened(1), [`Alder ${PAGE}`]);
    await hold('Shift_L', 'SHIFT_MASK');
    open(PAGE);
    await appears();
    release('Shift_L');
    key('Escape');
    equal(await opened(), []);
});

await test('remembers a choice', async () => {
    setRules(rule('keys', 'is', 'shift', {do: 'ask'}), {...rule('site', 'is', 'example.org', {do: 'ask'}), name: 'Mine'});
    // The second time replaces what the first time remembered, but not a rule of the user.
    for (const number of ['2', '3']) {
        open('x-linksabbieger://ask/https://www.example.org/');
        equal((await appears()).remember, 'Remember for example.org');
        evaluate('overlay._remember.checked = true; return true');
        key(number);
        equal((await opened(1)).length, 1);
        await sleep(200);
    }
    open('https://example.org/again');
    equal(await opened(1), ["Birch --profile /x/it's 100% mine https://example.org/again"]);
    equal(JSON.parse(settings.get_string('rules')).map(({name, when}) => [name, when[0].value]),
        [['', 'shift'], ['', 'example.org'], ['Mine', 'example.org']]);
});

await test('asks about one link after the other', async () => {
    open('https://one.example/');
    await appears();
    open('https://two.example/');
    open('https://three.example/');
    await until(() => overlay()?.waiting === '2 more links after this one', 'the note about more links');
    key('1');
    await until(() => overlay()?.name === 'Open two.example with', 'the second link');
    equal(overlay().waiting, '1 more link after this one');
    key('Escape');
    await until(() => overlay()?.name === 'Open three.example with', 'the third link');
    equal(overlay().waiting, '');
    key('2');
    equal(await opened(2), ['Alder --private-window https://three.example/', 'Alder https://one.example/']);
});

await test('asks once about links that come together', async () => {
    setRules(rule('site', 'is', 'work.example', {do: 'open', browsers: ['work']}));
    open('https://one.example/', 'https://work.example/', 'https://two.example/');
    const {name, remember} = await appears();
    equal([name, remember], ['Open 2 links with', '']);
    key('1');
    equal(await opened(3), ['Alder https://one.example/', 'Alder https://two.example/', "Birch --profile /x/it's 100% mine https://work.example/"]);
});

await test('gives a browser one link while it starts, and the others when it is ready', async () => {
    const fussy = {app: id('Fussy'), name: 'Fussy', args: []};
    settings.set_string('browsers', JSON.stringify([{...fussy, id: 'fussy'}, {...fussy, id: 'private', name: 'Private', args: ['--private-window']}]));
    Gio.Settings.sync();
    open('https://one.example/', 'https://two.example/', 'https://three.example/');
    open('https://four.example/');
    await appears();
    key('1');
    await until(() => overlay()?.name === 'Open four.example with', 'the second question');
    key('2');
    equal(await opened(4), ['Fussy --private-window https://four.example/', ...['one', 'three', 'two'].map(name => `Fussy https://${name}.example/`)]);
    await closeWindows();
});

await test('waits for a browser that starts slowly', async () => {
    settings.set_string('browsers', JSON.stringify([{id: 'late', app: id('Late'), name: 'Late', args: []}]));
    Gio.Settings.sync();
    open('https://one.example/', 'https://two.example/'); // there is only one browser, so nobody gets asked
    equal(await opened(2), ['Late https://one.example/', 'Late https://two.example/']);
    await closeWindows();
});

const bringOtherToFront = async () => {
    evaluate(`Main.activateWindow(global.get_window_actors().map(actor => actor.meta_window).find(window => window.wm_class === 'org.example.Other')); return true`);
    await until(() => windows() === 'org.example.Fussy,org.example.Other*', 'the other window to come to the front');
};

/** Opens a link in a browser that isn't ready yet when this is done. So the other program has to be there before. */
const openBehindOther = async () => {
    launch('Other');
    await until(() => windows() === 'org.example.Other*', 'the other window');
    open(PAGE);
    await until(() => windows() === 'org.example.Fussy*,org.example.Other', 'the window of the browser');
    await bringOtherToFront();
};

await test('brings a running browser to the front', async () => {
    settings.set_string('browsers', JSON.stringify([{id: 'fussy', app: id('Fussy'), name: 'Fussy', args: []}]));
    Gio.Settings.sync();
    await openBehindOther();
    open(PAGE);
    await until(() => held() === 1, 'the link to wait');
    await until(() => windows() === 'org.example.Fussy*,org.example.Other', 'the browser to come to the front');

    await until(() => held() === null, 'the browser to be ready');
    await bringOtherToFront();
    open(PAGE);
    await until(() => windows() === 'org.example.Fussy*,org.example.Other', 'the browser to come to the front once more');
    equal((await opened(4)).length, 4); // the other window notes that it has started
    await closeWindows();
});

await test('leaves a browser in the back when the user has gone on working', async () => {
    settings.set_string('browsers', JSON.stringify([{id: 'fussy', app: id('Fussy'), name: 'Fussy', args: []}]));
    Gio.Settings.sync();
    await openBehindOther();
    open(PAGE);
    await until(() => held() === 1, 'the link to wait');
    await sleep(20); // GNOME counts in milliseconds
    key('a');
    equal((await opened(3)).length, 3);
    equal(windows(), 'org.example.Fussy,org.example.Other*');
    await closeWindows();
});

await test('gives an app that is no browser all links at once', async () => {
    settings.set_string('browsers', JSON.stringify([{id: 'script', app: id('Script'), name: 'Script', args: []}]));
    Gio.Settings.sync();
    const start = GLib.get_monotonic_time();
    open('https://one.example/', 'https://two.example/');
    open('https://three.example/');
    equal(await opened(3), ['one', 'three', 'two'].map(name => `Script https://${name}.example/`));
    if (GLib.get_monotonic_time() - start > 2_900_000)
        throw new Error('It got them one after the other');
});

await test('asks once about the rest of a flood of links', async () => {
    for (let i = 0; i < 30; i++)
        open(`https://n${i}.example/`);
    await until(() => overlay()?.waiting === '29 more links after this one', 'thirty links');
    for (let i = 0; i < 20; i++) {
        const {name} = await appears();
        equal(name, `Open n${i}.example with`);
        key('Escape');
        await until(() => overlay()?.name !== name, 'the next question');
    }
    equal((await appears()).name, 'Open 10 links with');
    key('1');
    equal(await opened(10), Array.from({length: 10}, (_, i) => `Alder https://n${i + 20}.example/`));
});

await test('takes calls from bookmarklets', async () => {
    settings.set_string('otherwise', JSON.stringify({do: 'favourite'}));
    setRules(rule('method', 'is', 'later', {do: 'open', browsers: ['work']}));
    open(`x-linksabbieger://ask/${PAGE}`);
    await appears();
    key('2');
    equal(await opened(1), [`Alder --private-window ${PAGE}`]);
    open(`x-linksabbieger://later/${encodeURIComponent(PAGE)}`);
    equal(await opened(1), [`Birch --profile /x/it's 100% mine ${PAGE}`]);
    equal(notified(), '');
    open('x-linksabbieger://ask/file:///etc/passwd', 'x-linksabbieger://ask/javascript:alert(1)', 'javascript:alert(1)', '--version', '');
    equal(await opened(), []);
    equal(notified(), 'Could not open a link');
});

await test('never sends a link round in circles', async () => {
    settings.set_string('browsers', JSON.stringify([
        {id: 'self', app: 'ch.lkmc.Linksabbieger.desktop', name: 'Self'}, {id: id('Alder'), app: id('Alder'), name: 'Alder'}]));
    setRules(rule('site', 'is', 'example.org', {do: 'open', browsers: ['self']}));
    open(PAGE);
    equal(await opened(1), [`Alder ${PAGE}`]);
});

await test('leaves the overview', async () => {
    evaluate('Main.overview.show(); return true');
    await until(() => evaluate('return Main.overview.visible && !Main.overview.animationInProgress'), 'the overview');
    open(PAGE);
    await appears();
    key('1');
    equal(await opened(1), [`Alder ${PAGE}`]);
    await until(() => evaluate('return !Main.overview.visible'), 'the overview to close');
});

await test('closes a menu that would cover it', async () => {
    const calendar = 'Main.panel.statusArea.dateMenu.menu';
    await move(800, 200); // on the calendar, as after a click on a link in a notification
    evaluate(`${calendar}.open(); return true`);
    open(PAGE);
    await appears();
    press();
    equal(await opened(1), [`Alder ${PAGE}`]);

    setRules(rule('site', 'is', 'example.org', {do: 'open', browsers: ['work']}));
    evaluate(`${calendar}.open(); return true`);
    open(PAGE);
    equal(await opened(1), [`Birch --profile /x/it's 100% mine ${PAGE}`]);
    equal(evaluate(`return ${calendar}.isOpen`), false);
});

await test('opens HTML files', async () => {
    open('file:///tmp/My%20page.html');
    const {name, remember} = await appears();
    equal([name, remember], ['Open My page.html with', 'Remember for HTML files']);
    key('1');
    equal(await opened(1), ['Alder /tmp/My page.html']); // GIO passes local files as paths
});

await test('knows which browsers are running', async () => {
    settings.set_string('otherwise', JSON.stringify({do: 'ask-running'}));
    setRules(rule('running', 'more', '1', {do: 'favourite'}));
    open(PAGE);
    equal((await appears()).tiles, 'Alder,Private,Work,Window');
    key('4');
    equal(await opened(1), [`Window ${PAGE}`]);
    await until(() => evaluate('return global.get_window_actors().length > 0'), 'the window of a browser');
    open(PAGE); // only one browser is running, so there is nothing to ask
    equal(await opened(1), [`Window ${PAGE}`]);
    settings.set_string('otherwise', JSON.stringify({do: 'ask'}));
    Gio.Settings.sync();
    open(PAGE);
    equal((await appears()).tiles, 'Alder,Private,Work,Window, running');
    key('Escape');
    equal(await opened(), []);
    await closeWindows();
});

await test('knows which app a link comes from', async () => {
    settings.set_string('otherwise', JSON.stringify({do: 'favourite'}));
    setRules(rule('app', 'is', id('Window'), {do: 'open', browsers: ['work']}));
    open(PAGE); // from nowhere
    equal(await opened(1), [`Alder ${PAGE}`]);

    launch('Window');
    await until(() => windows() === 'org.example.Window*', 'the first window');
    await opened();
    open(PAGE); // from a program without a window, so the window in front counts
    equal(await opened(1), [`Birch --profile /x/it's 100% mine ${PAGE}`]);

    launch('Other');
    await until(() => windows() === 'org.example.Other*,org.example.Window', 'the second window');
    await opened();
    open(PAGE);
    equal(await opened(1), [`Alder ${PAGE}`]);
    Gio.AppInfo.get_all().find(app => app.get_id() === 'ch.lkmc.Linksabbieger.desktop').set_as_default_for_type('x-scheme-handler/https');
    Gio.DBus.session.call_sync('org.example.Window', '/org/example/Window', 'org.gtk.Actions', 'Activate',
        new GLib.Variant('(sava{sv})', ['send', [new GLib.Variant('s', PAGE)], {}]), null, Gio.DBusCallFlags.NONE, 10_000, null);
    equal(await opened(1), [`Birch --profile /x/it's 100% mine ${PAGE}`]); // sent by the window behind
    await closeWindows();
});

await test('appears on the screen where the link was opened', async () => {
    await move(2000, 300);
    open(PAGE);
    equal((await appears()).box[0] >= 1600, true);
    key('Escape');
    await isGone();

    // A window was used with the keyboard while the pointer is on the other screen.
    await move(800, 500);
    open(PAGE);
    await appears();
    key('4');
    await until(() => windows() === 'org.example.Window*', 'the window');
    await opened();
    const left = evaluate('return global.display.focus_window.get_monitor()') === 0;
    await move(left ? 2000 : 800, 300);
    await sleep(100);
    open(PAGE);
    equal((await appears()).box[0] < 1600, left);
    key('Escape');
    await isGone();
    await closeWindows();
});

await test('stays visible when a screen goes away', async () => {
    await move(2300, 400);
    open(PAGE);
    const {box: [x]} = await appears();
    equal(x > 1600, true);
    useScreens(1);
    await until(() => overlay()?.box[0] < 1200, () => `the overlay on the other screen; it is at ${overlay()?.box}`);
    key('1');
    equal(await opened(1), [`Alder ${PAGE}`]);
    useScreens(2);
});

await test('shows where short links lead', async () => {
    const asked = [];
    const server = new Soup.Server();
    server.add_handler(null, (_, message) => {
        const uri = message.get_uri().to_string();
        asked.push(`${message.get_method()} ${uri}`);
        message.set_status(301, null);
        message.get_response_headers().append('Location', uri === 'http://bit.ly/a' ? 'http://t.co/b' : 'https://sub.example.org/long/way');
    });
    server.listen_local(0, Soup.ServerListenOptions.IPV4_ONLY);
    useProxy(server.get_uris()[0].get_port());

    open('http://bit.ly/a');
    equal((await appears()).name, 'Open bit.ly with');
    await sleep(300);
    equal(asked, []); // not without permission
    key('Escape');
    await isGone();

    settings.set_boolean('expand-short-links', true);
    Gio.Settings.sync();
    open('http://bit.ly/a');
    await until(() => overlay()?.name === 'Open sub.example.org with', () => `the target; the overlay says "${overlay()?.name}" after ${asked}`);
    equal(asked, ['HEAD http://bit.ly/a', 'HEAD http://t.co/b']); // but never the target itself
    equal(overlay().remember, 'Remember for bit.ly');
    key('1');
    equal(await opened(1), ['Alder http://bit.ly/a']);
    settings.reset('expand-short-links');
    server.disconnect();
});

await test('goes on when a browser is gone', async () => {
    const file = `${GLib.get_user_data_dir()}/applications/${id('Birch')}`;
    const content = GLib.file_get_contents(file)[1];
    open(PAGE);
    open('https://two.example/');
    await appears();
    GLib.unlink(file);
    key('3');
    await until(() => overlay()?.name === 'Open two.example with', 'the next question');
    equal(notified(), 'Could not open Work');
    key('1');
    equal(await opened(1), ['Alder https://two.example/']);
    GLib.file_set_contents(file, content);
});

await test('makes room for dialogs of the system', async () => {
    const openDialog = async () => {
        evaluate(`import('resource:///org/gnome/shell/ui/modalDialog.js').then(({ModalDialog}) => {
            global.testDialog = new ModalDialog({destroyOnClose: true});
            global.testDialog.open();
        }); return true`);
        await until(() => evaluate('return Main.layoutManager.modalDialogGroup.get_children().some(dialog => dialog.visible)'), 'the dialog');
    };
    await openDialog();
    open(PAGE);
    await sleep(400);
    equal(overlay(), null);
    evaluate('global.testDialog.close(); return true');
    await appears();

    key('Escape');
    await isGone();

    // Anything else that has the keyboard comes first too.
    evaluate('Main.screenshotUI.open(); return true');
    await until(() => evaluate('return Main.screenshotUI.visible && Main.modalCount > 0'), 'the screenshot tool');
    open(PAGE);
    await sleep(400);
    equal(overlay(), null);
    key('Escape');
    await appears();

    // The other way round: the dialog comes while the overlay is open.
    await openDialog();
    key('Escape');
    key('2');
    await sleep(200);
    evaluate('global.testDialog.close(); return true');
    await focusIs('Alder');
    key('2');
    equal(await opened(1), [`Alder --private-window ${PAGE}`]);
});

await test('shows itself to the settings without opening anything', async () => {
    Gio.DBus.session.call_sync('ch.lkmc.Linksabbieger', '/ch/lkmc/Linksabbieger', 'org.freedesktop.Application', 'ActivateAction',
        new GLib.Variant('(sava{sv})', ['preview', [], {}]), null, Gio.DBusCallFlags.NONE, 10_000, null);
    await appears();
    key('1');
    await isGone();
    equal(await opened(), []);
});

await test('offers all installed browsers at first', async () => {
    settings.set_string('browsers', '');
    Gio.AppInfo.get_all().find(app => app.get_id() === 'ch.lkmc.Linksabbieger.desktop').set_as_default_for_type('x-scheme-handler/https');
    settings.set_string('previous-default', id('Cedar'));
    settings.set_boolean('show-address', false);
    Gio.Settings.sync();
    open(PAGE);
    const {tiles, name} = await appears();
    equal([tiles.split(',')[0], name], ['Cedar', 'Open example.org with']);
    equal(['Alder', 'Birch', 'Cedar', 'Window'].map(browser => tiles.split(',').filter(tile => tile === browser).length), [1, 1, 1, 1]);
    key('1');
    equal(await opened(1), [`Cedar ${PAGE}`]);
    settings.reset('previous-default');
});

await test('opens links while the extension is switched off', async () => {
    setRules(rule('site', 'is', 'work.example', {do: 'open', browsers: ['work']}), rule('keys', 'is', '', {do: 'open', browsers: ['private']}));
    open(PAGE);
    equal(await opened(1), [`Alder --private-window ${PAGE}`]);
    setEnabled(false);
    await until(() => evaluate(`return Main.extensionManager.lookup('linksabbieger@lkmc.ch').state !== 1`), 'the extension to stop');
    open('https://work.example/');
    equal(await opened(1), ["Birch --profile /x/it's 100% mine https://work.example/"]);
    open(PAGE); // nobody knows the keys now, so that rule can't apply, and nobody can ask
    equal(await opened(1), [`Alder ${PAGE}`]);
    open('x-linksabbieger://ask/file:///etc/passwd');
    await until(() => notified() === 'Could not open a link', 'the notification');
    setEnabled(true);
    await until(isServing, 'the extension to start');
    open(PAGE);
    equal(await opened(1), [`Alder --private-window ${PAGE}`]);
});

await test('leaves no settings objects behind', async () => {
    // The Shell can freeze when GJS clears them away, see AGENTS.md.
    evaluate(`
        const {prototype} = imports.gi.Gio.Settings;
        const init = prototype._init;
        global.testSettings = {count: 0, restore: () => (prototype._init = init)};
        prototype._init = function (...args) {
            global.testSettings.count++;
            return init.apply(this, args);
        };
        return true;`);
    open(PAGE);
    await appears();
    key('1');
    equal(await opened(1), [`Alder ${PAGE}`]);
    setEnabled(false);
    await until(() => !isServing(), 'the extension to stop');
    setEnabled(true);
    await until(isServing, 'the extension to start');
    equal(evaluate('global.testSettings.restore(); return global.testSettings.count'), 0);
});

await test('loses no links while the extension is switched off', async () => {
    settings.set_string('browsers', JSON.stringify([{id: 'fussy', app: id('Fussy'), name: 'Fussy', args: []}]));
    Gio.Settings.sync(); // the helper reads them too
    setEnabled(false);
    await until(() => !isServing(), 'the extension to stop');
    open('https://one.example/', 'https://two.example/', 'https://three.example/');
    setEnabled(true); // the helper still has two links to open
    await until(isServing, 'the extension to start');
    equal(await opened(3), ['one', 'three', 'two'].map(name => `Fussy https://${name}.example/`));
    await closeWindows();
});

await test('asks again after the screen was locked', async () => {
    open('https://one.example/');
    open('https://two.example/');
    await appears();
    evaluate(`Main.sessionMode.pushMode('unlock-dialog'); return true`);
    await isGone();
    equal(evaluate('return Main.modalCount'), 0);
    evaluate(`Main.sessionMode.popMode('unlock-dialog'); return true`);
    equal((await appears()).waiting, '1 more link after this one');
    key('1');
    await until(() => overlay()?.name === 'Open two.example with', 'the second question');
    key('2');
    equal(await opened(2), ['Alder --private-window https://two.example/', 'Alder https://one.example/']);
});

await test('keeps links that wait for a browser while the screen is locked', async () => {
    settings.set_string('browsers', JSON.stringify([{id: 'fussy', app: id('Fussy'), name: 'Fussy', args: []}]));
    Gio.Settings.sync();
    open('https://one.example/', 'https://two.example/', 'https://three.example/');
    await sleep(100);
    evaluate(`Main.sessionMode.pushMode('unlock-dialog'); return true`);
    equal(await opened(1), ['Fussy https://one.example/']);
    evaluate(`Main.sessionMode.popMode('unlock-dialog'); return true`);
    equal(await opened(2), ['Fussy https://three.example/', 'Fussy https://two.example/']);
    await closeWindows();
});

await test('keeps a link that comes just when the screen gets locked', async () => {
    setRules(rule('site', 'is', 'work.example', {do: 'open', browsers: ['private']}));
    evaluate(`
        const extension = Main.extensionManager.lookup('linksabbieger@lkmc.ch').stateObj;
        // The extension asks the bus about the sender, and is off when the answer comes.
        const call = {return_value() {}, get_sender: () => 'org.freedesktop.DBus'};
        extension.OpenAsync([['https://late.example/', 'https://work.example/'], {}], call);
        extension.disable();
        return true;`);
    equal(await opened(), []);
    equal(overlay(), null);
    evaluate(`Main.extensionManager.lookup('linksabbieger@lkmc.ch').stateObj.enable(); return true`);
    equal((await appears()).name, 'Open late.example with');
    equal(await opened(1), ['Alder --private-window https://work.example/']);
    key('1');
    equal(await opened(1), ['Alder https://late.example/']);
});

await test('still gets links after the screen was locked many times', async () => {
    for (let i = 0; i < 50; i++) {
        evaluate(`Main.sessionMode.pushMode('unlock-dialog'); return true`);
        await until(() => !isServing(), 'the extension to stop');
        evaluate('imports.system.gc(); return true'); // clears away what the extension had on the bus
        evaluate(`Main.sessionMode.popMode('unlock-dialog'); return true`);
        await until(isServing, 'the extension to start');
        open(); // without a link, but the call has to arrive
    }
});

shell.force_exit();
print(failures ? `${failures} failed` : 'All passed');
imports.system.exit(failures ? 1 : 0);
