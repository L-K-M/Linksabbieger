import assert from 'node:assert/strict';
import {test} from 'node:test';

import {ACTION_NAMES, describeAction, describeCondition, describeConditions, isFinished, OP_NAMES, TEST_NAMES} from '../extension/lib/describe.js';
import {parseLink} from '../extension/lib/links.js';
import {ACTIONS, applies, TESTS} from '../extension/lib/rules.js';

const appName = id => ({'mail.desktop': 'Mail'})[id] ?? id;
const say = (name, op, value) => describeCondition({test: name, op, value}, appName);

test('has a name for everything a rule can contain', () => {
    assert.deepEqual(Object.keys(TEST_NAMES).sort(), Object.keys(TESTS).sort());
    assert.deepEqual(Object.keys(ACTION_NAMES).sort(), [...ACTIONS].sort());
    for (const op of Object.values(TESTS).flat())
        assert.ok(OP_NAMES[op], op);
});

test('describes conditions', () => {
    assert.equal(say('site', 'is', 'github.com, gitlab.com'), 'github.com, gitlab.com');
    assert.equal(say('site', 'is-not', 'github.com'), 'Not github.com');
    assert.equal(say('site', 'is', ' '), 'Site is …');
    assert.equal(say('url', 'contains', 'x y'), 'Address contains “x y”');
    assert.equal(say('app', 'is', 'mail.desktop'), 'From Mail');
    assert.equal(say('app', 'is-not', 'mail.desktop'), 'Not from Mail');
    assert.equal(say('keys', 'is', 'ctrl+shift'), 'While holding Ctrl+Shift');
    assert.equal(say('keys', 'is', ''), 'While holding no key');
    assert.equal(say('keys', 'is-not', 'alt'), 'Not while holding Alt');
    assert.equal(say('running', 'is', '1'), '1 browser running');
    assert.equal(say('running', 'more', '2'), 'More than 2 browsers running');
    assert.equal(say('kind', 'is', 'file'), 'HTML file');
    assert.equal(say('kind', 'is-not', 'file'), 'Web address');
    assert.equal(say('short', 'is', 'yes'), 'Short link');
    assert.equal(say('short', 'is-not', 'yes'), 'Not a short link');
    assert.equal(say('method', 'is', 'work'), 'Method is “work”');
});

test('joins conditions', () => {
    const when = [{test: 'site', op: 'is', value: 'github.com'}, {test: 'app', op: 'is', value: 'mail.desktop'}];
    assert.equal(describeConditions({match: 'all', when}, appName), 'github.com and from Mail');
    assert.equal(describeConditions({match: 'any', when}, appName), 'github.com or from Mail');
    assert.equal(describeConditions({match: 'none', when}, appName), 'None of: github.com; from Mail');
    assert.equal(describeConditions({match: 'all', when: []}, appName), 'No conditions');
});

test('describes actions', () => {
    const browserName = id => ({work: 'Work', web: 'Web', fox: 'Firefox'})[id] ?? '';
    assert.equal(describeAction({do: 'open', browsers: ['work', 'web']}, browserName), 'Open in Work and Web');
    assert.equal(describeAction({do: 'open', browsers: ['gone']}, browserName), 'Ask, because no browser is chosen');
    assert.equal(describeAction({do: 'ask-these', browsers: ['work', 'web']}, browserName), 'Ask, with Work and Web');
    assert.equal(describeAction({do: 'ask-these', browsers: ['work', 'gone', 'web', 'fox']}, browserName), 'Ask, with Work, Web and Firefox');
    assert.equal(describeAction({do: 'ask-these', browsers: []}, browserName), 'Ask, with all browsers');
    assert.equal(describeAction({do: 'favourite', browsers: []}, browserName), 'Open in the favourite browser');
});

test('knows when a rule is unfinished', () => {
    const done = {test: 'site', op: 'is', value: 'a.example'}, open = {test: 'site', op: 'is', value: ' '}, keys = {test: 'keys', op: 'is', value: ''};
    assert.ok(isFinished({match: 'all', when: [done, keys]}));
    assert.ok(!isFinished({match: 'all', when: [done, open]}));
    assert.ok(isFinished({match: 'any', when: [done, open]}));
    assert.ok(!isFinished({match: 'none', when: [done, open]}));
    assert.ok(!isFinished({match: 'all', when: []}));
});

test('a rule that the settings call unfinished never applies', () => {
    const link = parseLink('https://a.example/'), context = {app: 'mail.desktop', keys: '', running: 1, regex: () => true};
    for (const [name, ops] of Object.entries(TESTS)) {
        for (const op of ops) {
            for (const value of ['', ' ', ',', ' ; ', '*.', 'http://']) {
                for (const match of ['all', 'any', 'none']) {
                    const rule = {match, when: [{test: name, op, value}]};
                    assert.ok(isFinished(rule) || !applies(rule, link, context), `${match} ${name} ${op} "${value}"`);
                }
            }
        }
    }
    assert.equal(say('site', 'is-not', ' , '), 'Site is not …');
});
