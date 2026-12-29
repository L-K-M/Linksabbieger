/**
 * Rules in words, for the settings.
 *
 * This module knows nothing about GNOME, so the tests run it with Node.
 */

export const TEST_NAMES = {
    site: 'Site',
    url: 'Address',
    app: 'App',
    keys: 'Keys held',
    running: 'Running browsers',
    kind: 'Leads to',
    short: 'Short link',
    method: 'Method',
};

export const OP_NAMES = {
    'is': 'is',
    'is-not': 'is not',
    'contains': 'contains',
    'starts': 'starts with',
    'ends': 'ends with',
    'like': 'looks like',
    'regex': 'matches',
    'less': 'less than',
    'more': 'more than',
};

export const ACTION_NAMES = {
    'ask': 'Ask, with all browsers',
    'ask-running': 'Ask, with running browsers',
    'ask-these': 'Ask, with these browsers',
    'favourite': 'Open in the favourite browser',
    'running': 'Open in the first running browser',
    'open': 'Open in these browsers',
    'default': 'Treat like all other links',
};

export const KEY_NAMES = {ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', super: 'Super'};

/** Whether a condition says enough to be checked. */
function isComplete({test, value}) {
    return test === 'keys' || value.trim() !== '';
}

/** Whether a rule has the conditions it needs to ever apply. */
export function isFinished({match, when}) {
    return when.length > 0 && (match === 'any' ? when.some(isComplete) : when.every(isComplete));
}

/**
 * A condition in a few words.
 *
 * @param {{test: string, op: string, value: string}} condition
 * @param {(id: string) => string} appName the name of an app
 */
export function describeCondition({test, op, value}, appName) {
    if (!isComplete({test, value}))
        return `${TEST_NAMES[test]} ${OP_NAMES[op]} …`;

    const not = op === 'is-not';
    switch (test) {
    case 'site':
        return `${not ? 'Not ' : ''}${value.trim().split(/[\s,;]+/).join(', ')}`;
    case 'app':
        return `${not ? 'Not from' : 'From'} ${appName(value)}`;
    case 'keys': {
        const keys = value.split('+').map(key => KEY_NAMES[key]).filter(Boolean).join('+') || 'no key';
        return `${not ? 'Not while' : 'While'} holding ${keys}`;
    }
    case 'running': {
        const amount = {'is': '', 'is-not': 'Not ', 'less': 'Less than ', 'more': 'More than '}[op];
        return `${amount}${value} ${value === '1' ? 'browser' : 'browsers'} running`;
    }
    case 'kind':
        return (value === 'file') === not ? 'Web address' : 'HTML file';
    case 'short':
        return (value === 'yes') === not ? 'Not a short link' : 'Short link';
    default:
        return `${TEST_NAMES[test]} ${OP_NAMES[op]} “${value}”`;
    }
}

/** All conditions of a rule in one line. */
export function describeConditions({match, when}, appName) {
    if (!when.length)
        return 'No conditions';
    const [first, ...others] = when.map(condition => describeCondition(condition, appName));
    // Names keep their capitals; only the words that this file adds change in the middle of a line.
    const rest = others.map(text => text.replace(/^(Not|From|While|Address|Method|Less|More|Web|Short|HTML file)\b/,
        word => word === 'HTML file' ? word : word.toLowerCase()));
    if (match === 'none')
        return `None of: ${[first, ...rest].join('; ')}`;
    return [first, ...rest].join(match === 'any' ? ' or ' : ' and ');
}

/**
 * What a rule does, in a few words.
 *
 * @param {{do: string, browsers: string[]}} action
 * @param {(id: string) => string} browserName the name of a browser, or '' if it isn't in the list
 */
export function describeAction(action, browserName) {
    const chosen = action.browsers.map(browserName).filter(Boolean);
    const names = [chosen.slice(0, -1).join(', '), chosen.at(-1)].filter(Boolean).join(' and ');
    if (action.do === 'open')
        return names ? `Open in ${names}` : 'Ask, because no browser is chosen';
    if (action.do === 'ask-these' && names)
        return `Ask, with ${names}`;
    return ACTION_NAMES[action.do === 'ask-these' ? 'ask' : action.do];
}
