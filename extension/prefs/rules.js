/** The page with the rules, and the page that edits one. */

import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {findApp, loadBrowsers} from '../desktop.js';
import {ACTION_NAMES, describeAction, describeConditions, isFinished, KEY_NAMES, OP_NAMES, TEST_NAMES} from '../lib/describe.js';
import {ACTIONS, readOtherwise, readRules, TESTS} from '../lib/rules.js';
import {appIcon, button, chooseApp, makeMovable, nameForReaders, StoredList} from './widgets.js';

/** What a condition starts with when the user chooses what it looks at. */
const FIRST_VALUES = {site: '', url: '', app: '', keys: 'shift', running: '1', kind: 'file', short: 'yes', method: ''};

const PLACEHOLDERS = {
    site: 'example.org, github.com/work',
    contains: 'part of the address',
    starts: 'https://example.org/',
    ends: '.pdf',
    is: 'https://example.org/page',
    'is-not': 'https://example.org/page',
    like: 'https://*.example.org/*',
    regex: 'https://.*\\.example\\.org/.*',
    method: 'name',
};

const appName = id => findApp(id)?.get_name() ?? id;

export const RulesPage = GObject.registerClass(
class LinksabbiegerRulesPage extends Adw.PreferencesPage {
    constructor(window, settings) {
        super({title: 'Rules', icon_name: 'view-list-symbolic'});
        this._window = window;
        this._settings = settings;
        this._list = new StoredList(settings, 'rules', () => readRules(settings.get_string('rules')));
        this._list.onReplaced = () => {
            window.pop_subpage();
            this._refresh();
        };

        this._group = new Adw.PreferencesGroup({description: 'The first rule that applies to a link decides.'});
        this.add(this._group);
        const change = new Adw.PreferencesGroup();
        const add = new Adw.ButtonRow({title: 'Add Rule', start_icon_name: 'list-add-symbolic'});
        add.connect('activated', () => this._addRule());
        change.add(add);
        this.add(change);

        this._otherwise = new Adw.PreferencesGroup();
        this.add(this._otherwise);
        this._rows = [];
        this._refresh();
        this._showOtherwise();
        settings.connect('changed::browsers', () => {
            this._refresh();
            this._showOtherwise();
        });
    }

    /** Rebuilds the rows. The keyboard stays in the row that the user worked with. */
    _refresh(focused = -1) {
        this._rows.forEach(row => this._group.remove(row));
        const browsers = loadBrowsers(this._settings).filter(({app}) => findApp(app));
        const browserName = id => browsers.find(browser => browser.id === id)?.name ?? '';
        const {items} = this._list;
        this._rows = items.map((rule, index) => {
            const conditions = describeConditions(rule, appName);
            const action = isFinished(rule) ? describeAction(rule.then, browserName) : 'Unfinished, so it never applies';
            const row = new Adw.ActionRow({
                title: rule.name || conditions,
                subtitle: rule.name ? `${conditions}\n${action}` : action,
                use_markup: false,
                activatable: true,
            });
            row.connect('activated', () => this._edit(rule));
            const enabled = new Gtk.Switch({active: rule.enabled, valign: Gtk.Align.CENTER, tooltip_text: 'Use This Rule'});
            enabled.connect('notify::active', () => {
                rule.enabled = enabled.active;
                this._list.save();
            });
            row.add_suffix(enabled);
            const menu = makeMovable(row, {
                index,
                count: items.length,
                onMove: (from, to) => {
                    this._list.move(from, to);
                    this._refresh(to);
                },
                actions: [
                    ['Edit…', () => this._edit(rule)],
                    ['Delete', () => this._delete(rule)],
                ],
            });
            this._group.add(row);
            if (index === focused)
                menu.grab_focus();
            return row;
        });
    }

    _addRule() {
        const rule = {name: '', enabled: true, match: 'all', when: [{test: 'site', op: 'is', value: ''}], then: {do: 'open', browsers: []}};
        this._list.items.push(rule);
        this._list.save();
        this._refresh();
        this._edit(rule);
    }

    _delete(rule) {
        const {items} = this._list;
        const index = items.indexOf(rule);
        items.splice(index, 1);
        this._list.save();
        this._refresh();
        const toast = new Adw.Toast({title: 'Rule deleted', button_label: 'Undo'});
        toast.connect('button-clicked', () => {
            this._list.items.splice(index, 0, rule);
            this._list.save();
            this._refresh(index);
        });
        this._window.add_toast(toast);
    }

    _edit(rule) {
        this._window.push_subpage(new RulePage(this._window, rule, loadBrowsers(this._settings), {
            onChanged: () => {
                this._list.save();
                this._refresh();
            },
            onDelete: () => {
                this._window.pop_subpage();
                this._delete(rule);
            },
        }));
    }

    _showOtherwise() {
        this.remove(this._otherwise);
        this._otherwise = new Adw.PreferencesGroup({title: 'All Other Links'});
        const action = readOtherwise(this._settings.get_string('otherwise'));
        addActionRows(this._otherwise, action, loadBrowsers(this._settings), ACTIONS.filter(name => name !== 'default'), () => {
            this._settings.set_string('otherwise', JSON.stringify(action));
        });
        this.add(this._otherwise);
    }
});

/** Adds rows to a group that edit what happens to a link. */
function addActionRows(group, action, browsers, choices, onChanged) {
    const row = new Adw.ComboRow({title: 'Action', model: Gtk.StringList.new(choices.map(name => ACTION_NAMES[name]))});
    row.selected = choices.indexOf(action.do);
    group.add(row);

    const rows = browsers.map(({id, app, name}) => {
        const check = new Gtk.CheckButton({active: action.browsers.includes(id), valign: Gtk.Align.CENTER});
        check.connect('toggled', () => {
            action.browsers = action.browsers.filter(other => other !== id);
            if (check.active)
                action.browsers.push(id);
            onChanged();
        });
        const info = findApp(app);
        const choice = new Adw.ActionRow({title: name, subtitle: info ? '' : 'Not installed', use_markup: false, activatable_widget: check});
        choice.add_prefix(appIcon(info));
        choice.add_prefix(check);
        group.add(choice);
        return choice;
    });
    const update = () => rows.forEach(choice => {
        choice.visible = ['open', 'ask-these'].includes(action.do);
    });
    row.connect('notify::selected', () => {
        action.do = choices[row.selected];
        update();
        onChanged();
    });
    update();
}

const RulePage = GObject.registerClass(
class LinksabbiegerRulePage extends Adw.NavigationPage {
    constructor(window, rule, browsers, {onChanged, onDelete}) {
        super({title: 'Rule'});
        this._window = window;
        this._rule = rule;
        this._onChanged = onChanged;

        const page = new Adw.PreferencesPage();
        const view = new Adw.ToolbarView({content: page});
        view.add_top_bar(new Adw.HeaderBar());
        this.child = view;

        const conditions = new Adw.PreferencesGroup({title: 'When'});
        const matches = ['all', 'any', 'none'];
        this._match = new Adw.ComboRow({
            title: 'Applies when',
            model: Gtk.StringList.new(['All conditions are met', 'Any condition is met', 'No condition is met']),
            selected: matches.indexOf(rule.match),
        });
        this._match.connect('notify::selected', () => {
            rule.match = matches[this._match.selected];
            onChanged();
        });
        conditions.add(this._match);
        const add = new Adw.ButtonRow({title: 'Add Condition', start_icon_name: 'list-add-symbolic'});
        add.connect('activated', () => {
            rule.when.push({test: 'site', op: 'is', value: ''});
            onChanged();
            this._showConditions();
            this._rows.at(-1).focusValue();
        });
        this._add = add;
        this._group = conditions;
        this._rows = [];
        page.add(conditions);
        this._showConditions();

        const action = new Adw.PreferencesGroup({title: 'Then'});
        addActionRows(action, rule.then, browsers, ACTIONS, onChanged);
        page.add(action);

        const general = new Adw.PreferencesGroup();
        const name = new Adw.EntryRow({title: 'Name (optional)', text: rule.name});
        name.connect('changed', () => {
            rule.name = name.text.trim();
            onChanged();
        });
        general.add(name);
        page.add(general);

        const end = new Adw.PreferencesGroup();
        const remove = new Adw.ButtonRow({title: 'Delete Rule', css_classes: ['destructive-action']});
        remove.connect('activated', onDelete);
        end.add(remove);
        page.add(end);
        this.connect('shown', () => this._rows[0]?.focusValue());
    }

    _showConditions() {
        this._rows.forEach(row => this._group.remove(row));
        if (this._add.get_parent())
            this._group.remove(this._add);
        const {when} = this._rule;
        this._match.visible = when.length > 1 || this._rule.match === 'none';
        this._rows = when.map((condition, index) => {
            const row = new ConditionRow(this._window, condition, this._onChanged, () => {
                when.splice(index, 1);
                this._onChanged();
                this._showConditions();
            });
            this._group.add(row);
            return row;
        });
        this._group.add(this._add);
    }
});

/** One condition: what it looks at, how it compares, and with what. */
const ConditionRow = GObject.registerClass(
class LinksabbiegerConditionRow extends Adw.PreferencesRow {
    constructor(window, condition, onChanged, onRemove) {
        super({activatable: false, title: 'Condition'});
        this._window = window;
        this._condition = condition;
        this._onChanged = onChanged;

        this._box = new Gtk.Box({spacing: 6, margin_top: 8, margin_bottom: 8, margin_start: 12, margin_end: 6});
        this.child = this._box;
        const tests = Object.keys(TESTS);
        const test = dropDown('What to look at', tests.map(name => TEST_NAMES[name]), tests.indexOf(condition.test), selected => {
            condition.test = tests[selected];
            [condition.op] = TESTS[condition.test];
            condition.value = FIRST_VALUES[condition.test];
            onChanged();
            this._showRest();
        });
        this._box.append(test);
        this._rest = [];
        this._remove = button('user-trash-symbolic', 'Remove Condition', onRemove);
        this._box.append(this._remove);
        this._showRest();
    }

    _showRest() {
        this._rest.forEach(widget => this._box.remove(widget));
        const {test, op} = this._condition;
        const ops = TESTS[test];
        const names = test === 'short' ? ['yes', 'no'] : ops.map(name => OP_NAMES[name]);
        const comparison = dropDown('How to compare', names, ops.indexOf(op), selected => {
            this._condition.op = ops[selected];
            this._onChanged();
            this._showRest();
        });
        const value = this._makeValue();
        value.hexpand = true;
        this._rest = [comparison, value];
        this._box.insert_child_after(comparison, this._box.get_first_child());
        this._box.insert_child_after(value, comparison);
    }

    focusValue() {
        this._rest.at(-1).grab_focus();
    }

    _set(value) {
        this._condition.value = value;
        this._onChanged();
    }

    _makeValue() {
        const {test, op, value} = this._condition;
        switch (test) {
        case 'app': {
            const label = value ? appName(value) : 'Choose…';
            const choose = new Gtk.Button({label, halign: Gtk.Align.START});
            choose.connect('clicked', () => chooseApp(this._window, info => {
                choose.label = info.get_name();
                this._set(info.get_id());
            }));
            return choose;
        }
        case 'keys': {
            const box = new Gtk.Box({css_classes: ['linked'], halign: Gtk.Align.START});
            const toggles = Object.entries(KEY_NAMES).map(([key, label]) => {
                const toggle = new Gtk.ToggleButton({label, active: value.split('+').includes(key)});
                toggle.connect('toggled', () => this._set(toggles.filter(([, {active}]) => active).map(([name]) => name).join('+')));
                box.append(toggle);
                return [key, toggle];
            });
            return box;
        }
        case 'running': {
            const spin = nameForReaders(TEST_NAMES[test], Gtk.SpinButton.new_with_range(0, 20, 1));
            spin.value = Number(value);
            spin.halign = Gtk.Align.START;
            spin.connect('value-changed', () => this._set(String(spin.get_value_as_int())));
            return spin;
        }
        case 'kind': {
            const kinds = ['file', 'web'];
            const choice = dropDown('Kind', ['HTML file', 'Web address'], Math.max(0, kinds.indexOf(value)), selected => this._set(kinds[selected]));
            choice.halign = Gtk.Align.START;
            return choice;
        }
        case 'short':
            return new Gtk.Box();
        default: {
            const entry = nameForReaders(TEST_NAMES[test], new Gtk.Entry({
                text: value,
                placeholder_text: PLACEHOLDERS[test] ?? PLACEHOLDERS[op],
                input_purpose: Gtk.InputPurpose.URL,
            }));
            const check = () => {
                const isBroken = op === 'regex' && !isRegex(entry.text);
                entry.css_classes = isBroken ? ['error'] : [];
                entry.tooltip_text = isBroken ? 'This is not a valid regular expression' : null;
            };
            entry.connect('changed', () => {
                check();
                this._set(entry.text);
            });
            check();
            return entry;
        }
        }
    }
});

function dropDown(name, choices, selected, onSelected) {
    const widget = nameForReaders(name, Gtk.DropDown.new_from_strings(choices));
    widget.selected = selected;
    widget.valign = Gtk.Align.CENTER;
    widget.connect('notify::selected', () => onSelected(widget.selected));
    return widget;
}

function isRegex(pattern) {
    try {
        return GLib.Regex.new(pattern, 0, 0) !== null;
    } catch {
        return false;
    }
}
