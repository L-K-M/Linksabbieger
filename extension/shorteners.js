/** Finds out where short links lead. */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {isShort, parseLink} from './lib/links.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

const MAX_STEPS = 5;

/**
 * Asks a link shortener for the address behind a link. Only shorteners are
 * asked, never the site the link leads to.
 *
 * @param {object} link from parseLink()
 * @param {Gio.Cancellable} cancellable
 * @returns {Promise<object>} the link it leads to, or the same one if that is unknown
 */
export async function expand(link, cancellable) {
    const session = new Soup.Session({timeout: 5});
    for (let i = 0; i < MAX_STEPS && isShort(link); i++) {
        const message = Soup.Message.new('HEAD', link.uri);
        message.add_flags(Soup.MessageFlags.NO_REDIRECT);
        await session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable);
        const location = message.response_headers.get_one('Location');
        const next = location && parseLink(GLib.Uri.resolve_relative(link.uri, location, GLib.UriFlags.ENCODED), GLib.hostname_to_ascii);
        if (!next || next.scheme === 'file')
            break;
        link = next;
    }
    return link;
}
