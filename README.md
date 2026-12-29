# Linksabbieger

> [!IMPORTANT]
> LLM disclosure: This codebase was written with substantial help from large language models: AI coding agents working from the [`AGENTS.md`](AGENTS.md) brief in this repo.

**Version:** v<!-- version -->0.1.1<!-- /version --> · [Releases](https://github.com/L-K-M/Linksabbieger/releases)

Linksabbieger is a GNOME Shell extension that asks which browser opens a link, or decides it by your rules. It's made after [Choosy](https://choosy.app/) for macOS.

GNOME Shell itself draws the overlay, so it isn't a window. Tiling extensions such as PaperWM don't move anything for it.

![A message with a link to github.com. The overlay is open at the pointer and offers Firefox, Work, Private, Chromium and Web. Below them are the address and "Remember for github.com".](docs/overlay.png)

*Linksabbieger* is German for a driver who turns left. *Links* are also links, and like that driver, you wait a moment and then choose a direction.

## What it does

- **Asks at the pointer.** Your favourite browser is right under it, so clicking once more opens the link there. You can also press the number of a browser, or use the arrow keys and Enter. Esc or a click elsewhere closes the overlay.
- **Knows profiles and private windows.** They can be in the list like browsers of their own: profiles of Firefox, Chrome, Chromium, Brave, Edge and Vivaldi. That includes Flatpaks, and the Snaps of Firefox and Chromium. Any other app can be in the list too.
- **Follows rules.** A rule can look at the site or address, the app a link comes from, the keys you hold, how many browsers are running, and more. It then opens one or several browsers, or asks about a selection. The first rule that applies decides.
- **Remembers.** Tick "Remember for github.com" while you choose, and the next link to that site opens without asking. Rules further up go on working, such as one that asks while you hold Shift.
- **Shows where a link leads.** The site stands out, characters that could disguise an address are shown encoded, and a click shows the whole address. If you allow it, Linksabbieger asks bit.ly and similar services where a short link leads.
- **Doesn't lose links.** If you open several, it asks about one after the other. Questions wait while a password dialog is open or the screen is locked. Firefox and Chromium forget links that come while they start, so Linksabbieger holds those back for a moment. When a new GNOME version doesn't run the extension yet, links open in your favourite browser.

## Install

You need GNOME 50 or 51, so Fedora 44 or 45, for example, or Ubuntu 26.04 or 26.10. Download the file for your system from the [latest release](https://github.com/L-K-M/Linksabbieger/releases/latest) and run its command in the same folder:

| System | Command |
| --- | --- |
| Fedora | `sudo dnf install ./linksabbieger-*.noarch.rpm` |
| openSUSE | `sudo zypper install --allow-unsigned-rpm ./linksabbieger-*.noarch.rpm` |
| Ubuntu | `sudo apt install ./linksabbieger-*.deb` |
| Others | `gnome-extensions install --force linksabbieger-*.zip` |

Then log out and back in. After installing the ZIP, also run `gnome-extensions enable linksabbieger@lkmc.ch`, which adds Linksabbieger to the app grid.

Open Linksabbieger from the app grid and click "Turn On" and "Make Default", whichever appears. Your former default browser comes first in the list, and all others that are installed follow. "Choose Browsers…" adds profiles and private windows.

To update, delete the old file, download the newer one and run the same command. Then log out and back in, because GNOME uses the old version until then.

If you had another link chooser, such as Junction, remove it. Junction makes itself the default browser again whenever it starts.

To get rid of Linksabbieger, remove the package. Links then open in another browser. You can choose which one in GNOME's settings under Apps, Default Apps. If you installed the ZIP, run this instead:

```sh
gnome-extensions uninstall linksabbieger@lkmc.ch
rm ~/.local/share/{applications,dbus-1/services,icons/hicolor/scalable/apps}/ch.lkmc.Linksabbieger.*
```

Also do that before you change from the ZIP to a package. GNOME prefers the ZIP, even if it's older.

## Rules

| A rule can look at | Example |
| --- | --- |
| Site | `example.org, github.com/work` also covers subdomains and everything below `/work` |
| Address | contains, starts with, ends with, looks like `https://*.example.org/*`, or matches a regular expression. Expressions have to match the whole address. |
| App | the app that the link comes from |
| Keys held | exactly these of Ctrl, Alt, Shift and Super. Most terminals open links with Ctrl and a click, so there Ctrl is always held. |
| Running browsers | how many browsers from your list have a window |
| Leads to | a web address or an HTML file |
| Short link | whether the link belongs to a known shortener such as bit.ly |
| Method | the name in a call from a bookmarklet, see below |

A rule can open the link in the browsers you name, in your favourite, or in the first browser that's running. It can also ask, with all browsers, the running ones, or those you name. If no browser is running, your favourite opens, or all are offered. If there's only one to offer, it opens without asking.

## Bookmarklets and scripts

Links that start with `x-linksabbieger://` work from everywhere. This bookmarklet opens the current page in another browser:

```js
javascript:location.href='x-linksabbieger://ask/'+location.href
```

| Method | What happens |
| --- | --- |
| `ask` | asks, with all browsers |
| `ask-running` | asks, with the running browsers |
| `favourite` | opens your favourite browser |
| `running` | opens the first browser that's running |
| any other | your rules decide, and they can look at the method |

In a terminal, use `xdg-open "x-linksabbieger://ask/https://example.org"`.

## Good to know

- It has been tried with Firefox 162, Chrome 159, Chromium 159, Brave 1.101, Vivaldi 8.3 and GNOME Web 51, with the Flatpaks of Firefox and Brave, and with the Snaps of Firefox and Chromium. Edge should work the same way, but nobody has tried it yet.
- Linksabbieger keeps no history. Only looking up short links uses the network, and that's off at first.
- A browser counts as running when it has a window. Profiles of the same browser count as one.
- A browser without a profile in its entry opens the profile that was used last. That's how Firefox and Chromium do it.
- Links inside a browser stay in that browser. Use the bookmarklet to move a page.

## Development

```sh
npm test                                 # the parts that don't need GNOME
tests/gnome/run.sh                       # settings and overlay, in a GNOME session of their own without a screen
scripts/build.sh                         # packages in dist/
tests/gnome/container.sh ubuntu:26.04    # installs the package in a container and tests it there
```

[`AGENTS.md`](AGENTS.md) explains the structure and what to watch out for.

## License

Linksabbieger's own code is released under the [Unlicense](LICENSE). It contains no code from others.
