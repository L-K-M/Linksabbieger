/**
 * Rules: which browser opens a link, or which ones to offer.
 *
 * This module knows nothing about GNOME, so the tests run it with Node.
 */

import {isShort, parseLink, portOf, siteOf} from './links.js';

/** What a rule can look at, with the comparisons that make sense for it. */
export const TESTS = {
    site: ['is', 'is-not'],
    url: ['contains', 'starts', 'ends', 'is', 'is-not', 'like', 'regex'],
    app: ['is', 'is-not'],
    keys: ['is', 'is-not'],
    running: ['is', 'is-not', 'less', 'more'],
    kind: ['is', 'is-not'],
    short: ['is', 'is-not'],
    method: ['is', 'is-not'],
};

/** All values that these conditions can have. */
const VALUES = {kind: ['file', 'web'], short: ['yes', 'no']};

/** How many of its conditions a rule needs. */
export const MATCHES = ['all', 'any', 'none'];

/** What can happen to a link. The last two come with a list of browsers. */
export const ACTIONS = ['ask', 'ask-running', 'favourite', 'running', 'default', 'open', 'ask-these'];

/** Methods of x-linksabbieger links that skip the rules. Rules can test for any other. */
const DIRECT_METHODS = ['ask', 'ask-running', 'favourite', 'running'];

/**
 * Reads the stored rules. One with anything in it that this version doesn't know
 * is left out, because half a rule could open the wrong browser.
 */
export function readRules(json) {
    const isKnown = ({test, op, value, ...unknown}) =>
        TESTS[test].includes(op) && (VALUES[test]?.includes(value) ?? true) && !Object.keys(unknown).length;
    return readList(json, ({name, enabled, match = 'all', when, then, ...unknown}) =>
        then && MATCHES.includes(match) && when.every(isKnown) && !Object.keys(unknown).length && {
        name: String(name ?? ''),
        enabled: enabled !== false,
        match,
        when: when.map(({test, op, value}) => ({test, op, value: String(value ?? '')})),
        then: readAction(then),
    });
}

/** Reads the stored action for links without a rule. */
export function readOtherwise(json) {
    try {
        return readAction(JSON.parse(json));
    } catch {
        return readAction({});
    }
}

function readAction(action) {
    return {
        do: ACTIONS.includes(action.do) ? action.do : 'ask',
        browsers: (action.browsers ?? []).map(String),
    };
}

/**
 * Reads a stored list. Entries that make no sense are left out, because a
 * damaged setting must not stop links from opening.
 *
 * @param {string} json the stored text
 * @param {(entry: object) => object|false} [read] returns the entry as it should
 *     be. It may fail or return nothing if the entry makes no sense.
 */
export function readList(json, read = entry => entry) {
    let list;
    try {
        list = JSON.parse(json);
    } catch {
        return [];
    }
    return (Array.isArray(list) ? list : []).map(entry => {
        try {
            return read(entry);
        } catch {
            return null;
        }
    }).filter(Boolean);
}

/** Compares a text with a pattern in which ? stands for one character and * for any number. */
export function like(text, pattern) {
    // Not a regular expression: those can take ages on a hostile address.
    let t = 0, p = 0, star = -1, mark = 0;
    while (t < text.length) {
        if (pattern[p] === '*') {
            star = p++;
            mark = t;
        } else if (pattern[p] === '?' || pattern[p] === text[t]) {
            p++;
            t++;
        } else if (star >= 0) {
            p = star + 1;
            t = ++mark;
        } else {
            return false;
        }
    }
    while (pattern[p] === '*')
        p++;
    return p === pattern.length;
}

/** The addresses in a list of sites such as "example.org, github.com/work". */
function readSites(sites) {
    return sites.split(/[\s,;]+/)
        .map(entry => entry.replace(/^(\w+:\/\/)?(\*\.)?/, ''))
        .filter(address => parseLink(`https://${address}`));
}

/** Whether the link belongs to one of the sites in a list. Subdomains and deeper paths belong to them too. */
export function onSite(link, sites, toAscii) {
    return readSites(sites).some(address => {
        const site = parseLink(`https://${address}`, toAscii);

        // 443 is no port of its own for https, but the user may have written it.
        const port = site.port || parseLink(`http://${address}`, toAscii).port;
        const host = siteOf({...site, port: ''});
        const path = site.path.replace(/\/$/, '').toLowerCase();
        const linkPath = link.path.toLowerCase();
        return (link.host === host || link.host.endsWith(`.${host}`)) &&
            (!port || portOf(link) === port) &&
            linkPath.startsWith(path) && /^([/?#]|$)/.test(linkPath.slice(path.length));
    });
}

/** Whether a condition says enough to be checked. The settings call it unfinished otherwise. */
export function isComplete({test, value}) {
    // "No keys" is the only value that is complete although it is empty.
    return test === 'keys' || (test === 'site' ? readSites(value).length > 0 : value.trim() !== '');
}

/**
 * Whether a condition holds: true, false, or null if that can't be known. An
 * unfinished condition can't be checked, and outside the Shell nobody knows
 * which app is in front or which keys are held.
 */
function holds({test, op, value}, link, context) {
    if (op === 'is-not') {
        const opposite = holds({test, op: 'is', value}, link, context);
        return opposite === null ? null : !opposite;
    }

    if (!isComplete({test, value}))
        return null;

    switch (test) {
    case 'site':
        return onSite(link, value, context.toAscii);
    case 'url':
        return compareAddress(op, link.uri, value, context);
    case 'kind':
        return (link.scheme === 'file') === (value === 'file');
    case 'short':
        return isShort(link) === (value === 'yes');
    case 'method':
        return (context.method ?? '') === value.toLowerCase();
    case 'running': {
        const number = Number(value);
        if (context.running === undefined || !Number.isInteger(number))
            return null;
        return {is: context.running === number, less: context.running < number, more: context.running > number}[op];
    }
    default: // app, keys
        return context[test] === undefined ? null : context[test] === value;
    }
}

function compareAddress(op, address, value, context) {
    // Browsers open https://example.org as https://example.org/, and apps pass
    // on either. So an address without a path counts in both spellings.
    const [, site, rest] = /^(https?:\/\/[^/\\?#]+)\/?($|[?#].*)/is.exec(address) ?? [];
    const spellings = site ? [`${site}/${rest}`, site + rest] : [address];
    if (op === 'regex') {
        const results = spellings.map(spelling => context.regex(value, spelling));
        return results.includes(null) ? null : results.includes(true);
    }

    const b = value.toLowerCase();
    return spellings.map(spelling => spelling.toLowerCase()).some(a => ({
        is: () => a === b || a === `${b}/`,
        contains: () => a.includes(b),
        starts: () => a.startsWith(b),
        ends: () => a.endsWith(b),
        like: () => like(a, b),
    })[op]());
}

/** Whether a rule applies to a link. A rule without conditions never does. */
export function applies(rule, link, context) {
    const results = rule.when.map(condition => holds(condition, link, context));
    if (!results.length)
        return false;
    if (rule.match === 'any')
        return results.includes(true);
    return results.every(result => result === (rule.match !== 'none'));
}

/**
 * Decides what happens to a link. The first rule that applies wins.
 *
 * @param {object} link from parseLink()
 * @param {object} config
 * @param {{id: string, app: string}[]} config.browsers the browsers to choose from, favourite first
 * @param {object[]} config.rules from readRules()
 * @param {object} config.otherwise the action for links without a rule
 * @param {object} context what is known about the moment
 * @param {string} [context.app] desktop file ID of the app the link comes from
 * @param {string} [context.keys] modifier keys held, for example "ctrl+shift"
 * @param {Set<string>} [context.runningApps] desktop file IDs of the browsers that are running
 * @param {string} [context.method] the method of an x-linksabbieger link
 * @param {(pattern: string, text: string) => boolean|null} context.regex null if nobody can read the pattern
 * @param {(host: string) => string|null} [context.toAscii]
 * @returns {{ask: boolean, browsers: object[]}} the browsers to open, or to offer
 */
export function decide(link, {browsers, rules, otherwise}, context) {
    const isRunning = browser => context.runningApps?.has(browser.app) ?? false;
    const known = {...context, running: context.runningApps?.size};

    let action = DIRECT_METHODS.includes(context.method) ? {do: context.method}
        : rules.find(rule => rule.enabled && applies(rule, link, known))?.then ?? otherwise;
    if (action.do === 'default')
        action = otherwise;

    const chosen = (action.browsers ?? []).map(id => browsers.find(browser => browser.id === id)).filter(Boolean);
    const running = browsers.filter(isRunning);
    const offer = list => ({ask: list.length !== 1, browsers: list});

    switch (action.do) {
    case 'favourite':
        return {ask: false, browsers: browsers.slice(0, 1)};
    case 'running':
        return {ask: false, browsers: [running[0] ?? browsers[0]].filter(Boolean)};
    case 'ask-running':
        return offer(running.length ? running : browsers);
    case 'open':
        // If none of them is installed any more, asking is better than guessing.
        return chosen.length ? {ask: false, browsers: chosen} : offer(browsers);
    case 'ask-these':
        return offer(chosen.length ? chosen : browsers);
    default:
        return offer(browsers);
    }
}

/**
 * Adds a rule that remembers a choice. It goes to the place where the link is
 * decided while no key is held. The rules ahead of that didn't apply and go on
 * working when they do, such as one that asks while Shift is held.
 *
 * @param {string} json the stored rules
 * @param {object} rule the new one
 * @param {object} link the link that the user chose a browser for
 * @param {object} context as for decide()
 * @returns {string} the rules to store
 */
export function remember(json, rule, link, context) {
    // It replaces the one from an earlier time, but none that the user has named.
    const list = readList(json)
        .filter(({name, when, then}) => name || then?.do !== 'open' || JSON.stringify(when) !== JSON.stringify(rule.when));
    const known = {...context, keys: '', running: context.runningApps?.size};
    const place = list.findIndex(entry => {
        const [other] = readRules(JSON.stringify([entry]));
        return other?.enabled && applies(other, link, known);
    });
    list.splice(place < 0 ? list.length : place, 0, rule);
    return JSON.stringify(list);
}
