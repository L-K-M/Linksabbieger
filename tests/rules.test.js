import assert from 'node:assert/strict';
import {test} from 'node:test';

import {parseLink} from '../extension/lib/links.js';
import {ACTIONS, applies, decide, like, onSite, readOtherwise, readRules, remember, TESTS} from '../extension/lib/rules.js';

const context = {
    app: 'org.example.Mail.desktop',
    keys: '',
    runningApps: new Set(['chrome.desktop']),
    regex: (pattern, text) => new RegExp(`^(?:${pattern})$`, 'i').test(text),
};
const link = uri => parseLink(uri);
const rule = (when, match = 'all', then = {do: 'open', browsers: ['work']}) =>
    readRules(JSON.stringify([{match, when: when.map(([test, op, value]) => ({test, op, value})), then}]))[0];
const check = (condition, uri = 'https://github.com/acme/site?x=1', extra = {}) =>
    applies(rule([condition]), link(uri), {...context, running: context.runningApps.size, ...extra});

test('compares with wildcards', () => {
    assert.ok(like('https://example.org/a', 'https://*.org/?'));
    assert.ok(like('abc', '*'));
    assert.ok(like('', '*'));
    assert.ok(like('aXbXc', 'a*b*c'));
    assert.ok(!like('abcd', 'a*c'));
    assert.ok(!like('abc', 'ab'));
    assert.ok(!like('ab', 'abc'));
});

test('wildcards stay fast on hostile addresses', () => {
    const start = performance.now();
    assert.ok(!like('a'.repeat(20_000), `${'*a'.repeat(50)}*b`));
    assert.ok(performance.now() - start < 1000);
});

test('matches sites with subdomains, paths and ports', () => {
    const on = (uri, sites) => onSite(link(uri), sites);
    assert.ok(on('https://github.com/', 'github.com'));
    assert.ok(on('https://gist.github.com/', 'github.com'));
    assert.ok(on('https://www.github.com/', 'github.com'));
    assert.ok(on('https://github.com/', 'www.github.com'));
    assert.ok(on('https://a.github.com/', '*.github.com'));
    assert.ok(on('https://github.com/', 'https://github.com/'));
    assert.ok(on('https://github.com/', 'example.org, github.com'));
    assert.ok(on('https://github.com/', 'example.org GitHub.com'));
    assert.ok(!on('https://notgithub.com/', 'github.com'));
    assert.ok(!on('https://github.com.evil.example/', 'github.com'));
    assert.ok(!on('https://github.com@evil.example/', 'github.com'));
    assert.ok(!on('file:///github.com/x.html', 'github.com'));

    assert.ok(on('https://github.com/acme', 'github.com/acme'));
    assert.ok(on('https://github.com/Acme/site?x', 'github.com/acme/'));
    assert.ok(on('https://github.com/acme?x', 'github.com/acme'));
    assert.ok(!on('https://github.com/acme-evil', 'github.com/acme'));
    assert.ok(!on('https://github.com/other/acme', 'github.com/acme'));

    assert.ok(on('http://localhost:3000/', 'localhost'));
    assert.ok(on('http://localhost:3000/', 'localhost:3000'));
    assert.ok(!on('http://localhost:3001/', 'localhost:3000'));
    assert.ok(!on('https://github.com/', ' , '));

    assert.ok(on('http://192.168.1.5/', '192.168.1.5:80'));
    assert.ok(!on('https://192.168.1.5/', '192.168.1.5:80'));
    assert.ok(on('https://box.example/', 'box.example:443'));
    assert.ok(!on('https://box.example:8443/', 'box.example:443'));
    assert.ok(!on('http://box.example/', 'box.example:443'));
    assert.ok(!on('https://example.org/company/../evil', 'example.org/company'));
});

test('knows every condition', () => {
    assert.ok(check(['site', 'is', 'github.com']));
    assert.ok(check(['site', 'is-not', 'example.org']));
    assert.ok(check(['url', 'contains', 'ACME']));
    assert.ok(check(['url', 'starts', 'https://github.com/acme']));
    assert.ok(check(['url', 'ends', '?x=1']));
    assert.ok(check(['url', 'is', 'https://github.com/acme/site?x=1']));
    assert.ok(check(['url', 'is', 'https://github.com'], 'https://github.com/'));
    assert.ok(check(['url', 'is-not', 'https://github.com']));
    assert.ok(check(['url', 'like', 'https://github.com/*/site?*']));
    assert.ok(check(['url', 'regex', 'https://[a-z.]+/acme/.*']));
    assert.ok(!check(['url', 'regex', 'acme']));
    assert.ok(check(['app', 'is', 'org.example.Mail.desktop']));
    assert.ok(check(['app', 'is-not', 'org.example.Chat.desktop']));
    assert.ok(check(['kind', 'is', 'web']));
    assert.ok(check(['kind', 'is', 'file'], 'file:///a.html'));
    assert.ok(check(['kind', 'is-not', 'file']));
    assert.ok(check(['short', 'is', 'yes'], 'https://bit.ly/x'));
    assert.ok(check(['short', 'is', 'no']));
    assert.ok(check(['keys', 'is', '']));
    assert.ok(!check(['keys', 'is', 'shift']));
    assert.ok(check(['keys', 'is', 'ctrl+shift'], undefined, {keys: 'ctrl+shift'}));
    assert.ok(check(['running', 'is', '1']));
    assert.ok(check(['running', 'is-not', '2']));
    assert.ok(check(['running', 'less', '2']));
    assert.ok(check(['running', 'more', '0']));
    assert.ok(!check(['running', 'more', '1']));
    assert.ok(check(['method', 'is', 'Work'], undefined, {method: 'work'}));
    assert.ok(!check(['method', 'is', 'work']));
});

test('an address without a path is the same as one with a slash', () => {
    // Browsers add the slash, but apps pass on what somebody has typed.
    for (const uri of ['https://github.com', 'https://github.com/', 'HTTPS://GitHub.com']) {
        for (const condition of [['is', 'https://github.com/'], ['is', 'https://github.com'], ['starts', 'https://github.com/'],
            ['contains', 'github.com/'], ['ends', '.com/'], ['ends', '.com'], ['like', 'https://github.com/*'], ['like', '*.com'],
            ['regex', 'https://github.com/.*'], ['regex', 'https://github.com']])
            assert.ok(check(['url', ...condition], uri), `${uri} ${condition.join(' ')}`);
        assert.ok(!check(['url', 'is-not', 'https://github.com/'], uri), uri);
        assert.ok(!check(['url', 'is-not', 'https://github.com'], uri), uri);
    }
    for (const [link, value] of [['https://github.com?q=1', 'https://github.com/?q=1'], ['https://github.com#top', 'https://github.com/#top']]) {
        assert.ok(check(['url', 'is', value], link));
        assert.ok(check(['url', 'is', link], value));
        assert.ok(!check(['url', 'is-not', link], value));
    }

    // Further down, it could be another page.
    assert.ok(!check(['url', 'starts', 'https://github.com/acme/'], 'https://github.com/acme'));
    assert.ok(!check(['url', 'ends', '/'], 'https://github.com/?next=acme'));
    assert.ok(!check(['url', 'ends', '/'], 'file:///a.html'));
});

test('combines conditions', () => {
    const yes = ['site', 'is', 'github.com'], no = ['site', 'is', 'example.org'];
    const combined = (match, ...conditions) => applies(rule(conditions, match), link('https://github.com/'), context);
    assert.ok(combined('all', yes, yes));
    assert.ok(!combined('all', yes, no));
    assert.ok(combined('any', no, yes));
    assert.ok(!combined('any', no, no));
    assert.ok(combined('none', no, no));
    assert.ok(!combined('none', no, yes));
});

test('a rule that is unfinished or can not be checked never applies', () => {
    const unfinished = ['site', 'is', ''], yes = ['site', 'is', 'github.com'], no = ['site', 'is', 'example.org'];
    const combined = (match, conditions, known = context) => applies(rule(conditions, match), link('https://github.com/'), known);
    for (const match of ['all', 'any', 'none']) {
        assert.ok(!combined(match, []), match);
        assert.ok(!combined(match, [unfinished]), match);
        assert.ok(!combined(match, [['site', 'is-not', '']]), match);
        assert.ok(!combined(match, [['running', 'is', 'two']]), match);

        // Nobody sees a blank value in the settings, and none of these is a site.
        for (const op of ['is', 'is-not']) {
            for (const [name, value] of [['site', ' '], ['site', ' , ;'], ['site', 'https://'], ['site', '*.'], ['app', ' '], ['method', ' '], ['running', ' ']])
                assert.ok(!combined(match, [[name, op, value]]), `${match} ${name} ${op} "${value}"`);
        }
        assert.ok(!combined(match, [['url', 'contains', ' ']]), match);

        // GLib can't read this expression.
        assert.ok(!combined(match, [['url', 'regex', '(']], {...context, regex: () => null}), match);
    }
    assert.ok(!combined('all', [yes, unfinished]));
    assert.ok(combined('any', [yes, unfinished]));
    assert.ok(!combined('none', [no, unfinished]));

    // Outside the Shell nobody knows the app, the keys or what is running.
    const outside = {regex: context.regex};
    for (const condition of [['app', 'is', 'a.desktop'], ['app', 'is-not', 'a.desktop'], ['keys', 'is', ''], ['running', 'is', '0'], ['running', 'less', '9']]) {
        for (const match of ['all', 'any', 'none'])
            assert.ok(!combined(match, [condition], outside), `${match} ${condition}`);
    }
});

test('reads damaged settings without failing', () => {
    for (const json of ['', 'x', 'null', '{}', '[null, 1, {}]', '[{"when":[]}]', '[{"then":{}}]', '[{"when":[{"test":"weather","op":"is"}],"then":{"do":"ask"}}]', '[{"when":[null],"then":{"do":"ask"}}]'])
        assert.deepEqual(readRules(json), [], json);
    for (const json of ['', 'null', '5', '{"do":"explode"}', '{"do":"open","browsers":[{"toString":1}]}'])
        assert.deepEqual(readOtherwise(json), {do: 'ask', browsers: []}, json);

    // These have names that every object in JavaScript has, or can't become text.
    const rule = {name: 'fine', enabled: true, match: 'all', when: [{test: 'kind', op: 'is', value: 'file'}], then: {do: 'ask', browsers: []}};
    const odd = {toString: 1};
    for (const change of [{name: odd}, {when: [{test: 'constructor', op: 'is', value: 'x'}]}, {when: [{test: odd, op: 'is', value: 'x'}]},
        {when: [{test: 'site', op: 'is', value: odd}]}, {then: {do: 'open', browsers: [odd]}}])
        assert.deepEqual(readRules(JSON.stringify([{...rule, ...change}, rule])), [rule], JSON.stringify(change));
});

test('never opens a browser by a rule that only a newer version understands', () => {
    // After an update the Shell runs the old code until the next login, but the settings window is new at once.
    const known = {test: 'site', op: 'is', value: 'github.com'};
    const newer = [
        {when: [{test: 'weather', op: 'is', value: 'sunny'}]},
        {when: [{...known, op: 'sounds-like'}]},
        {when: [{...known, except: 'github.com/acme'}]},
        ...['kind', 'short'].flatMap(test => ['is', 'is-not'].map(op => ({when: [{test, op, value: 'new'}]}))),
        {when: [known], until: '2027-01-01'},
        {when: [known], then: {do: 'print', browsers: ['work']}},
    ];
    const cases = [...newer.flatMap(change => ['all', 'any', 'none'].map(match => ({match, ...change}))), {match: 'most', when: [known]}];
    for (const uri of ['https://github.com/acme', 'https://bit.ly/x', 'file:///a.html']) {
        for (const change of cases) {
            const rules = readRules(JSON.stringify([{then: {do: 'open', browsers: ['work']}, ...change}]));
            const {ask} = decide(link(uri), {browsers, rules, otherwise: {do: 'ask'}}, context);
            assert.ok(ask, `${uri} ${JSON.stringify(change)}`);
        }
    }
});

test('keeps rules as they were stored', () => {
    const values = {kind: ['file', 'web'], short: ['yes', 'no']};
    const conditions = Object.entries(TESTS).flatMap(([test, ops]) => ops.flatMap(op => (values[test] ?? ['', 'x']).map(value => ({test, op, value}))));
    const stored = ['all', 'any', 'none'].flatMap(match => ACTIONS.flatMap(action =>
        conditions.map((condition, i) => ({name: 'Work', enabled: i % 2 === 0, match, when: [condition], then: {do: action, browsers: ['x']}}))));
    assert.deepEqual(readRules(JSON.stringify(stored)), stored);
});

const browsers = [
    {id: 'firefox', app: 'firefox.desktop'},
    {id: 'chrome', app: 'chrome.desktop'},
    {id: 'work', app: 'chrome.desktop'},
    {id: 'web', app: 'web.desktop'},
];
const outcome = (action, {running = ['chrome.desktop'], list = browsers, method, rules = [], uri = 'https://github.com/', otherwise = action} = {}) => {
    const {ask, browsers: chosen} = decide(link(uri), {browsers: list, rules, otherwise},
        {...context, method, runningApps: new Set(running)});
    return `${ask ? 'ask' : 'open'} ${chosen.map(browser => browser.id)}`;
};

test('carries out every action', () => {
    assert.equal(outcome({do: 'ask'}), 'ask firefox,chrome,work,web');
    assert.equal(outcome({do: 'ask-running'}), 'ask chrome,work');
    assert.equal(outcome({do: 'ask-running'}, {running: []}), 'ask firefox,chrome,work,web');
    assert.equal(outcome({do: 'ask-running'}, {running: ['web.desktop']}), 'open web');
    assert.equal(outcome({do: 'favourite'}), 'open firefox');
    assert.equal(outcome({do: 'running'}), 'open chrome');
    assert.equal(outcome({do: 'running'}, {running: []}), 'open firefox');
    assert.equal(outcome({do: 'open', browsers: ['work']}), 'open work');
    assert.equal(outcome({do: 'open', browsers: ['web', 'work']}), 'open web,work');
    assert.equal(outcome({do: 'ask-these', browsers: ['web', 'work']}), 'ask web,work');
    assert.equal(outcome({do: 'ask-these', browsers: ['web']}), 'open web');
    assert.equal(outcome({do: 'default'}), 'ask firefox,chrome,work,web');
});

test('copes with browsers that are gone', () => {
    assert.equal(outcome({do: 'open', browsers: ['gone']}), 'ask firefox,chrome,work,web');
    assert.equal(outcome({do: 'open', browsers: ['gone', 'web']}), 'open web');
    assert.equal(outcome({do: 'ask-these', browsers: ['gone']}), 'ask firefox,chrome,work,web');
    assert.equal(outcome({do: 'ask'}, {list: browsers.slice(0, 1)}), 'open firefox');
    for (const action of ACTIONS)
        assert.match(outcome({do: action, browsers: ['x']}, {list: []}), /^(ask|open) $/, action);
});

test('the first rule that applies wins', () => {
    const rules = readRules(JSON.stringify([
        {enabled: false, when: [{test: 'site', op: 'is', value: 'github.com'}], then: {do: 'open', browsers: ['web']}},
        {when: [{test: 'site', op: 'is', value: 'docs.github.com'}], then: {do: 'default'}},
        {when: [{test: 'site', op: 'is', value: 'github.com'}], then: {do: 'open', browsers: ['work']}},
        {when: [{test: 'url', op: 'contains', value: 'github'}], then: {do: 'ask'}},
    ]));
    const otherwise = {do: 'running'};
    assert.equal(outcome(null, {rules, otherwise}), 'open work');
    assert.equal(outcome(null, {rules, otherwise, uri: 'https://docs.github.com/'}), 'open chrome');
    assert.equal(outcome(null, {rules, otherwise, uri: 'https://example.org/'}), 'open chrome');
    assert.equal(outcome(null, {rules, otherwise, method: 'ask'}), 'ask firefox,chrome,work,web');
    assert.equal(outcome(null, {rules, otherwise, method: 'favourite'}), 'open firefox');
    assert.equal(outcome(null, {rules, otherwise, method: 'open'}), 'open work');
    assert.equal(outcome(null, {rules, otherwise, method: 'constructor'}), 'open work');
});

test('remembers a choice without getting in the way of other rules', () => {
    const stored = (name, [test, op, value], action = 'ask', enabled = true) =>
        ({name, enabled, when: [{test, op, value}], then: {do: action, browsers: ['work']}});
    const choice = stored('', ['site', 'is', 'github.com'], 'open');
    const add = (...rules) => JSON.parse(remember(JSON.stringify(rules), {...choice, name: 'new'},
        link('https://github.com/acme'), {...context, keys: 'shift'})).map(({name}) => name);

    const shift = stored('while holding Shift', ['keys', 'is', 'shift']);
    const mine = stored('mine', ['site', 'is', 'github.com'], 'open');
    assert.deepEqual(add(), ['new']);
    assert.deepEqual(add(shift), ['while holding Shift', 'new']);
    assert.deepEqual(add(shift, mine), ['while holding Shift', 'new', 'mine']);
    assert.deepEqual(add(stored('from Mail', ['app', 'is', context.app])), ['new', 'from Mail']);
    assert.deepEqual(add(stored('from Chat', ['app', 'is', 'org.example.Chat.desktop'])), ['from Chat', 'new']);
    assert.deepEqual(add(stored('one browser runs', ['running', 'is', '1'])), ['new', 'one browser runs']);
    assert.deepEqual(add(stored('switched off', ['site', 'is', 'github.com'], 'ask', false)), ['switched off', 'new']);
    // It replaces what it remembered before, and leaves alone what it doesn't understand.
    assert.deepEqual(add(choice, shift, {name: 'odd', when: 5}), ['while holding Shift', 'odd', 'new']);
    assert.deepEqual(JSON.parse(remember('{', choice, link('https://github.com/'), context)), [choice]);
});
