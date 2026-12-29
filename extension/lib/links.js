/**
 * Links as text: which site they lead to, and how to show them.
 *
 * This module knows nothing about GNOME, so the tests run it with Node.
 */

/** Services whose links only lead on to another address. */
const SHORTENERS = new Set([
    'amzn.eu', 'amzn.to', 'bit.ly', 'buff.ly', 'cutt.ly', 'dlvr.it', 'flic.kr',
    'goo.gl', 'maps.app.goo.gl', 'ift.tt', 'is.gd', 'j.mp', 'lnkd.in', 'ow.ly',
    'rb.gy', 'rebrand.ly', 'shorturl.at', 'spr.ly', 't.co', 't.ly', 'tiny.cc',
    'tinyurl.com', 'trib.al', 'v.gd',
]);

/** Letters that browsers and GLib convert differently. GLib even drops U+1806, so one site would look like another. */
const DISPUTED = /[\u0345\u03f2\u03f9\u1806\u1c80-\u1c88\u1f80-\u1fff\u{1d6a8}-\u{1d7cb}]|\p{Script=Cherokee}/u;

const DEFAULT_PORTS = {http: '80', https: '443'};

/** Drops what browsers drop: spaces and control characters around an address, tabs and line breaks in it. */
function clean(uri) {
    // Not a regular expression for the end: with many spaces in the middle that would take ages.
    let end = uri.length;
    while (end > 0 && uri.charCodeAt(end - 1) <= 0x20)
        end--;
    return uri.slice(0, end).replace(/^[\0-\x20]+|[\t\r\n]/g, '');
}

/**
 * The name of a site as browsers read it, in ASCII. If that can't be found
 * out, it keeps its other characters, and describeLink() shows them encoded.
 */
function readHost(name, toAscii) {
    let host = name;
    try {
        host = decodeURIComponent(name); // For browsers, %67ithub.com is github.com.
    } catch {
        // Not encoded properly: no browser opens this.
    }
    // They don't open names with an encoded slash and the like either.
    if (/[\0-\x20#%/:<>?@[\\\]^|\x7f]/.test(host))
        host = name;

    host = host.replace(/(?![\u200c\u200d])\p{Default_Ignorable_Code_Point}/gu, '')
        .replaceAll('Σ', 'σ').toLowerCase(); // toLowerCase() makes the last Σ of a word a ς
    return (DISPUTED.test(host) ? host : toAscii(host) ?? host).replace(/\.$/, '');
}

/** Browsers resolve /a/../b to /b, so a rule for /a must not apply to it. */
function resolveDots(path) {
    const parts = [];
    const segments = path.split('/').slice(1);
    segments.forEach((segment, i) => {
        const dots = segment.replace(/%2e/gi, '.');
        if (dots === '..')
            parts.pop();
        if (dots !== '.' && dots !== '..')
            parts.push(segment);
        else if (i === segments.length - 1)
            parts.push('');
    });
    return `/${parts.join('/')}`;
}

/**
 * Takes an address apart the way browsers do. Rules rely on this: the site of
 * `https://github.com@evil.example` and of `https://evil.example\@github.com`
 * is evil.example, whatever the text looks like.
 *
 * @param {string} uri the address
 * @param {(host: string) => string|null} toAscii turns bücher.example into xn--bcher-kva.example
 * @returns {{uri: string, scheme: string, host: string, port: string, path: string}|null}
 *   null if this isn't a web address or a file
 */
export function parseLink(uri, toAscii = host => host) {
    const text = clean(uri);
    const scheme = /^(https?|file):/i.exec(text)?.[1].toLowerCase();
    if (!scheme)
        return null;

    if (scheme === 'file') {
        const path = text.replace(/^file:(\/\/[^/]*)?/i, '');
        return path.startsWith('/') ? {uri: text, scheme, host: '', port: '', path} : null;
    }

    const rest = text.replace(/^https?:[/\\]*/i, '');
    const end = rest.search(/[/\\?#]/);
    const authority = end < 0 ? rest : rest.slice(0, end);
    const [, name, digits] = /^(\[[^\]]*\]|[^:]*)(?::(\d*))?$/.exec(authority.replace(/^.*@/s, '')) ?? [];
    if (!name)
        return null;

    const port = digits ? String(Number(digits)) : '';
    const path = end < 0 ? '' : rest.slice(end);
    return {
        uri: text,
        scheme,
        host: readHost(name, toAscii),
        port: port === DEFAULT_PORTS[scheme] ? '' : port,
        path: path.replace(/^[^?#]*/, part => resolveDots(part.replace(/\\/g, '/'))),
    };
}

/**
 * Reads `x-linksabbieger://METHOD/URL`, the form for bookmarklets and scripts.
 * Any web page can offer such a link, so only web addresses may follow.
 *
 * @param {string} uri the address
 * @returns {{method: string, uri: string}|null} null if it isn't such a link
 */
export function parseCall(uri) {
    const [, method, rest] = /^x-linksabbieger:\/*([\w.-]+)\/(.+)$/is.exec(uri.trim()) ?? [];
    if (!method)
        return null;

    let target = rest;
    if (/^https?%3a/i.test(rest)) {
        try {
            target = decodeURIComponent(rest);
        } catch {
            return null;
        }
    }
    return /^https?:/i.test(target) ? {method: method.toLowerCase(), uri: target} : null;
}

/** Whether the link belongs to a service that only leads on to another address. */
export function isShort(link) {
    return SHORTENERS.has(link.host);
}

/** The port that a browser connects to. */
export function portOf(link) {
    return link.port || DEFAULT_PORTS[link.scheme];
}

/** The site as a person would write it in a rule. */
export function siteOf(link) {
    return link.host.replace(/^www\.(?=.*\.)/, '') + (link.port && `:${link.port}`);
}

/**
 * Encodes everything but letters, digits and ASCII. Characters that are
 * invisible or change the direction of the text could disguise an address.
 * Some letters are invisible, too.
 */
export function encodeInvisible(text) {
    return text.replace(/[^\x21-\x7e\p{L}\p{N}]|\p{Default_Ignorable_Code_Point}/gu, encodeURIComponent);
}

/** The address in two parts for display: the site, which has to stand out, and the rest. */
export function describeLink(link) {
    if (link.scheme === 'file') {
        let name = link.path.replace(/[?#].*/s, '').split('/').at(-1);
        try {
            name = decodeURIComponent(name);
        } catch {
            // Not encoded properly: show the name as it is.
        }
        return {site: name.split(' ').map(encodeInvisible).join(' '), rest: ''};
    }
    return {
        // A letter that isn't ASCII by now could pass for another one.
        site: siteOf(link).replace(/[^\x21-\x7e]/gu, encodeURIComponent),
        rest: link.path === '/' ? '' : encodeInvisible(link.path),
    };
}
