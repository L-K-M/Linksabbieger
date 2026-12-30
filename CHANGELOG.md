# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Fixed

- After the screen had been locked a few times, links could stop opening until it was locked and unlocked again.
- The helper could miss links that come while it still waits for a browser.

## [0.1.1] - 2026-12-30

### Fixed

- Because of [a fault in GNOME](https://gitlab.gnome.org/GNOME/gjs/-/issues/696), the desktop can freeze in rare cases. Each link raised the risk about as much as a notification does. Linksabbieger no longer adds to it.

## [0.1.0] - 2026-12-29

### Added

- Overlay at the pointer that asks which browser opens a link. It is drawn by GNOME Shell, so tiling extensions such as PaperWM leave it alone.
- Browsers in an order of your choice, with profiles of Firefox and Chromium's relatives, private windows and any other app.
- Rules for sites, addresses, the app a link comes from, held keys, running browsers, HTML files, short links and calls from bookmarklets.
- "Remember" in the overlay, which adds a rule for the site.
- A helper that opens links while the extension is switched off or doesn't know a new GNOME version yet.
- Packages for Fedora and openSUSE, for Ubuntu, and for `gnome-extensions install`.

[0.1.1]: https://github.com/L-K-M/Linksabbieger/releases/tag/v0.1.1
[0.1.0]: https://github.com/L-K-M/Linksabbieger/releases/tag/v0.1.0
