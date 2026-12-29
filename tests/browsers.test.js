import assert from 'node:assert/strict';
import {test} from 'node:test';

import {chromiumProfiles, firefoxGroups, firefoxProfiles, groupProfiles, makeEntry, privateArgs, profileFolders, readBrowsers, shortName, withArgs} from '../extension/lib/browsers.js';

test('shortens names', () => {
    const names = {
        'Google Chrome': 'Chrome', 'Google Chrome (unstable)': 'Chrome (unstable)', 'Mozilla Firefox': 'Firefox', 'Firefox': 'Firefox',
        'Microsoft Edge': 'Edge', 'Brave Web Browser': 'Brave', 'Chromium Web Browser': 'Chromium', 'Tor Browser': 'Tor',
        'Web': 'Web', 'Web Browser': 'Web', 'Browser': 'Browser', 'Google': 'Google', 'Firefox Developer Edition': 'Firefox Developer Edition',
    };
    for (const [name, short] of Object.entries(names))
        assert.equal(shortName(name), short);
});

test('finds out how to open a private window', () => {
    assert.deepEqual(privateArgs('firefox %u', [
        {id: 'new-window', exec: 'firefox --new-window %u'},
        {id: 'new-private-window', exec: 'firefox --private-window %u'},
    ]), ['--private-window']);
    assert.deepEqual(privateArgs('/usr/bin/chromium-browser %U', [
        {id: 'new-window', exec: 'chromium-browser %U'},
        {id: 'new-private-window', exec: 'chromium-browser --incognito %U'},
    ]), ['--incognito']);
    assert.deepEqual(privateArgs('epiphany %U', [{id: 'Incognito', exec: 'epiphany --incognito-mode %U'}]), ['--incognito-mode']);
    assert.deepEqual(privateArgs(
        '/usr/bin/flatpak run --branch=stable --arch=x86_64 --command=firefox --file-forwarding org.mozilla.firefox @@u %u @@',
        [{id: 'new-private-window', exec: '/usr/bin/flatpak run --branch=stable --arch=x86_64 --command=firefox --file-forwarding org.mozilla.firefox --private-window @@u %u @@'}],
    ), ['--private-window']);
    assert.equal(privateArgs('web %u', [{id: 'new-window', exec: 'web --new-window'}]), null);
    assert.equal(privateArgs('web %u', []), null);
});

test('puts arguments before the link', () => {
    assert.equal(withArgs('firefox %u', []), 'firefox %u');
    assert.equal(withArgs('firefox %u', ['--private-window']), "firefox '--private-window' %u");
    assert.equal(withArgs('chrome %U', ['--profile-directory=Profile 1']), "chrome '--profile-directory=Profile 1' %U");
    assert.equal(withArgs('flatpak run org.x @@u %u @@', ['-a']), "flatpak run org.x '-a' @@u %u @@");
    assert.equal(withArgs('viewer', ['-a']), "viewer '-a'");
});

test('arguments can not break out of the command', () => {
    assert.equal(withArgs('firefox %u', ["it's; rm -rf ~ %U"]), "firefox 'it'\\''s; rm -rf ~ %%U' %u");
});

test('reads stored browsers, and ignores damage', () => {
    const entry = makeEntry('chrome.desktop', 'Work', ['--profile-directory=Profile 1'], 'W');
    assert.equal(entry.id, 'chrome.desktop --profile-directory=Profile 1');
    assert.deepEqual(readBrowsers(JSON.stringify([entry])), [entry]);
    assert.deepEqual(readBrowsers('[{"id":"a","app":"a.desktop"}]'), [{id: 'a', app: 'a.desktop', name: '', args: [], badge: ''}]);
    for (const json of ['', 'x', '{}', '[{"id":"a"}, null, {"app":"b"}]'])
        assert.deepEqual(readBrowsers(json), []);
    // Without its arguments it would open a normal window instead of a private one.
    for (const args of ['--incognito', {}, 5, [{toString: 1}], [null]])
        assert.deepEqual(readBrowsers(JSON.stringify([{id: 'b', app: 'b.desktop', name: 'Private', args}, entry])), [entry], JSON.stringify(args));
});

test('knows where profiles are', () => {
    const both = path => ({path, name: path});
    assert.deepEqual(profileFolders('google-chrome.desktop'), {kind: 'chromium', folders: [both('.config/google-chrome')]});
    assert.deepEqual(profileFolders('org.mozilla.firefox.desktop'),
        {kind: 'firefox', folders: [both('.mozilla/firefox'), both('.config/mozilla/firefox')]});

    // A Flatpak can't open the profiles of the same browser from another package.
    assert.deepEqual(profileFolders('com.brave.Browser.desktop', {flatpak: 'com.brave.Browser'}),
        {kind: 'chromium', folders: [both('.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser')]});
    assert.deepEqual(profileFolders('org.mozilla.firefox.desktop', {flatpak: 'org.mozilla.firefox'}), {kind: 'firefox', folders: [
        {path: '.var/app/org.mozilla.firefox/.mozilla/firefox', name: '.mozilla/firefox'},
        both('.var/app/org.mozilla.firefox/config/mozilla/firefox'),
    ]});

    // Nor can a Snap, but it calls its own by the same names.
    assert.deepEqual(profileFolders('chromium_chromium.desktop', {flatpak: null, snap: 'chromium'}),
        {kind: 'chromium', folders: [both('snap/chromium/common/chromium')]});
    assert.deepEqual(profileFolders('firefox_firefox.desktop', {flatpak: null, snap: 'firefox'}).folders[0],
        both('snap/firefox/common/.mozilla/firefox'));
    assert.equal(profileFolders('org.gnome.Epiphany.desktop'), null);
});

test('reads Chromium profiles', () => {
    const state = cache => JSON.stringify({profile: {info_cache: cache}});
    assert.deepEqual(chromiumProfiles(state({'Default': {name: 'Me'}, 'Profile 1': {name: 'Work'}, 'Profile 2': {}})), [
        {name: 'Me', args: ['--profile-directory=Default']},
        {name: 'Work', args: ['--profile-directory=Profile 1']},
        {name: 'Profile 2', args: ['--profile-directory=Profile 2']},
    ]);
    assert.deepEqual(chromiumProfiles(state({Default: {name: 'Me'}})), []);
    for (const json of ['', '{}', 'null', '{"profile":{}}'])
        assert.deepEqual(chromiumProfiles(json), []);
});

test('reads Firefox profiles', () => {
    const ini = `[Profile1]\nName=default\nIsRelative=1\nPath=a.default\nDefault=1\n\n[Install4F96D1932A9F858E]\nDefault=b.default-release\nLocked=1\n
[Profile0]\nName=default-release\nIsRelative=1\nPath=b.default-release\n\n[Profile2]\nName=Work\nIsRelative=1\nPath=c.Work\n
[Profile3]\nName=Elsewhere\nIsRelative=0\nPath=/data/ff\n\n[Profile4]\nName=Grouped\nIsRelative=1\nPath=d\nStoreID=12ab\n\n[General]\nVersion=2\n`;
    assert.deepEqual(firefoxProfiles(ini, '/home/me/.mozilla/firefox'), [
        {name: 'Work', args: ['--profile', '/home/me/.mozilla/firefox/c.Work']},
        {name: 'Elsewhere', args: ['--profile', '/data/ff']},
    ]);
    assert.deepEqual(firefoxProfiles('', '/x'), []);
    assert.deepEqual(firefoxGroups(ini), ['12ab']);
    assert.deepEqual(firefoxGroups('[Profile0]\nName=a\nStoreID=../../x\n'), []);
    assert.deepEqual(groupProfiles('[["Me", "a.default"], ["Work", "b.work"], ["Far", "/data/ff"]]', '/ff'), [
        {name: 'Me', args: ['--profile', '/ff/a.default']},
        {name: 'Work', args: ['--profile', '/ff/b.work']},
        {name: 'Far', args: ['--profile', '/data/ff']},
    ]);
    assert.deepEqual(groupProfiles('[["Me", "a.default"]]', '/ff'), []);
    assert.deepEqual(groupProfiles('', '/ff'), []);
});
