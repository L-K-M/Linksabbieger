/** The settings window. */

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {BrowsersPage} from './prefs/browsers.js';
import {OverlayPage} from './prefs/overlay.js';
import {RulesPage} from './prefs/rules.js';

export default class LinksabbiegerPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(680, 760);
        window.add(new BrowsersPage(window, settings));
        window.add(new RulesPage(window, settings));
        window.add(new OverlayPage(settings));
    }
}
