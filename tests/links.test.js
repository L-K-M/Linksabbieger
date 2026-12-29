import assert from 'node:assert/strict';
import {test} from 'node:test';

import {describeLink, isShort, parseCall, parseLink, siteOf} from '../extension/lib/links.js';

const host = uri => parseLink(uri)?.host;

test('finds the site that a browser would go to', () => {
    assert.equal(host('https://github.com/a/b?c#d'), 'github.com');
    assert.equal(host('HTTPS://GitHub.COM'), 'github.com');
    assert.equal(host('  https://github.com/\n'), 'github.com');
    assert.equal(host('https://git\thub.com/'), 'github.com');
    assert.equal(host('https://github.com\x01'), 'github.com');
    assert.equal(host('https://github.com./x'), 'github.com');
    assert.equal(host('https:github.com/x'), 'github.com');
    assert.equal(host('https:////github.com/x'), 'github.com');
    assert.equal(host('https://github.com?x=/y'), 'github.com');
    assert.equal(host('http://[::1]:8080/x'), '[::1]');
});

test('is not fooled by addresses that look like another site', () => {
    assert.equal(parseLink('https://example.org/company/../evil?a=/../b').path, '/evil?a=/../b');
    assert.equal(parseLink('https://example.org/company/%2e%2E/./evil/..').path, '/');
    assert.equal(parseLink('https://example.org/a/b/..').path, '/a/');
    assert.equal(parseLink('https://example.org:0443/').port, '');
    assert.equal(host('https://github.com@evil.example/'), 'evil.example');
    assert.equal(host('https://github.com:443@evil.example/'), 'evil.example');
    assert.equal(host('https://a@github.com@evil.example/'), 'evil.example');
    assert.equal(host('https://evil.example\\@github.com/'), 'evil.example');
    assert.equal(host('https://evil.example/@github.com/'), 'evil.example');
    assert.equal(host('https://evil.example?@github.com/'), 'evil.example');
    assert.equal(host('https://evil.example#@github.com/'), 'evil.example');
});

test('keeps ports and paths', () => {
    assert.deepEqual(parseLink('http://localhost:3000/a\\b?c\\d'),
        {uri: 'http://localhost:3000/a\\b?c\\d', scheme: 'http', host: 'localhost', port: '3000', path: '/a/b?c\\d'});
    assert.equal(parseLink('https://example.org:443/').port, '');
    assert.equal(parseLink('https://example.org:80/').port, '80');
    assert.equal(parseLink('https://example.org').path, '/');
    assert.equal(parseLink('https://example.org?q').path, '/?q');
});

test('takes files, and nothing else', () => {
    assert.equal(parseLink('file:///home/me/a%20b.html').path, '/home/me/a%20b.html');
    assert.equal(parseLink('file:/home/me/a.html').path, '/home/me/a.html');
    for (const uri of ['', 'https://', 'https:///', 'https://:80/', 'javascript:alert(1)', 'data:text/html,x', 'mailto:a@example.org', 'about:blank', '/etc/passwd', '--version'])
        assert.equal(parseLink(uri), null, uri);
});

test('uses the given function for international names', () => {
    const toAscii = name => name === 'bücher.example' ? 'xn--bcher-kva.example' : null;
    assert.equal(parseLink('https://Bücher.example/', toAscii).host, 'xn--bcher-kva.example');
    assert.equal(parseLink('https://other.example/', toAscii).host, 'other.example');
});

test('reads calls from bookmarklets', () => {
    assert.deepEqual(parseCall('x-linksabbieger://ask/https://example.org/?a=b#c'), {method: 'ask', uri: 'https://example.org/?a=b#c'});
    assert.deepEqual(parseCall('x-linksabbieger://Work/https%3A%2F%2Fexample.org%2F%3Fa%3Db'), {method: 'work', uri: 'https://example.org/?a=b'});
    assert.deepEqual(parseCall('x-linksabbieger:ask/http://example.org'), {method: 'ask', uri: 'http://example.org'});
});

test('refuses calls with anything but web addresses', () => {
    for (const uri of ['x-linksabbieger://ask/file:///etc/passwd', 'x-linksabbieger://ask/javascript:alert(1)', 'x-linksabbieger://ask/', 'x-linksabbieger://ask',
        'x-linksabbieger://ask/x-linksabbieger://ask/https://example.org', 'x-linksabbieger://ask/https%3A%2F%2F%E0', 'https://example.org/'])
        assert.equal(parseCall(uri), null, uri);
});

test('names a site as people do', () => {
    assert.equal(siteOf(parseLink('https://www.example.org/x')), 'example.org');
    assert.equal(siteOf(parseLink('https://www.com/')), 'www.com');
    assert.equal(siteOf(parseLink('http://localhost:3000/')), 'localhost:3000');
});

test('shows addresses without disguises', () => {
    const show = uri => describeLink(parseLink(uri));
    assert.deepEqual(show('https://www.example.org/'), {site: 'example.org', rest: ''});
    assert.deepEqual(show('https://example.org/a/ü?b=c'), {site: 'example.org', rest: '/a/ü?b=c'});
    assert.deepEqual(show('https://example.org/a\u202eb c\u200b'), {site: 'example.org', rest: '/a%E2%80%AEb%20c%E2%80%8B'});
    assert.deepEqual(show('https://example.org/a\u3164b'), {site: 'example.org', rest: '/a%E3%85%A4b'}); // an invisible letter
    assert.deepEqual(show('https://bank\u1806.example/'), {site: 'bank%E1%A0%86.example', rest: ''}); // GLib would drop it
    assert.deepEqual(show('https://bank\u2063.example/'), {site: 'bank.example', rest: ''}); // browsers drop it
    assert.deepEqual(show('file:///home/me/My%20page.html'), {site: 'My page.html', rest: ''});
    assert.deepEqual(show('file:///home/me/a%E2%80%AEb.html'), {site: 'a%E2%80%AEb.html', rest: ''});
    assert.deepEqual(show('file:///home/me/100%.html'), {site: '100%.html', rest: ''});
    assert.deepEqual(show('file:///home/me/evil.html?a#/invoice.html'), {site: 'evil.html', rest: ''});
});

test('knows short links', () => {
    assert.ok(isShort(parseLink('https://bit.ly/3x')));
    assert.ok(!isShort(parseLink('https://notbit.ly/3x')));
});

test('agrees with a real browser parser about the site', () => {
    const parts = ['a.example', 'B.example', '/', '//', '\\', '@', ':', ':80', ':443', ':0', ':x', '?', '#', '.', ' ', '\t', '\n', '%', '%40',
        '%2f', '%67', '%2e', '%C3%BC', '%c3%9f', '%', '[', ']', '[::1]', 'user', ';', '&', '=', '|', '"', '<', '\u00a0', '\u3002', '1.2.3.4', '127.1',
        '\0', '-', '_', '*', '!', '/a', '/..', '/.', '%2E', '..', ':080', ':00443', 'ü', 'Ü', 'ß', 'Σ', 'ς', 'ｇ', 'а', '字', '😀', 'e\u0301', '\u00ad'];
    // Like GLib's function: it knows international names, but doesn't decode %67.
    const toAscii = name => {
        try {
            return name.includes('%') ? name : new URL(`http://${name}`).hostname;
        } catch {
            return null;
        }
    };
    let seed = 7;
    const random = () => { // mulberry32
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
        t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    };
    const pick = list => list[Math.floor(random() * list.length)];
    const compared = new Set();
    for (let i = 0; i < 100_000; i++) {
        const uri = pick(['http:', 'https:', 'HTTPS:']) + pick(['//', '/', '', '\\\\', '///']) +
            Array.from({length: 1 + i % 6}, () => pick(parts)).join('');
        let expected;
        try {
            expected = new URL(uri);
        } catch {
            continue; // A browser would not open it either.
        }
        const link = parseLink(uri, toAscii);
        // Browsers also encode some characters in the path. That makes no difference to rules.
        const path = link && new URL(`https://x.example${link.path}`);
        assert.deepEqual([link?.host, link?.port, path?.pathname, path?.search, path?.hash],
            [expected.hostname.replace(/\.$/, ''), expected.port, expected.pathname, expected.search, expected.hash], JSON.stringify(uri));
        compared.add(uri);
    }
    assert.ok(compared.size > 20_000, `only ${compared.size} different addresses`);
});

test('stays fast with hostile addresses', () => {
    const start = Date.now();
    for (const character of ' \t.:/@[%?#\\'.split('')) {
        const run = character.repeat(200_000);
        for (const uri of [`https://${run}x`, `https://example.org/${run}x`, `x-linksabbieger://ask/https://${run}x`]) {
            parseCall(uri);
            const link = parseLink(uri);
            if (link)
                describeLink(link);
        }
    }
    assert.ok(Date.now() - start < 3000);
});
