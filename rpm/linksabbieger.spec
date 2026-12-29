# The .rpm carries the files of the .deb. scripts/build-rpm.sh passes their
# directory as payload and the version as deb_version.
Name:           linksabbieger
Version:        %{deb_version}
Release:        1
Summary:        Choose which browser opens a link
License:        Unlicense
URL:            https://github.com/L-K-M/Linksabbieger
# No upper limit: with a newer GNOME, handler.js still opens links.
Requires:       gnome-shell >= 50
Requires:       /usr/bin/gjs
# Without it the desktop doesn't know who opens x-linksabbieger:// links.
Requires:       desktop-file-utils

%description
Linksabbieger stands in for the default browser. When an app opens a link, it
shows your browsers in an overlay at the pointer, or opens the link right away
if one of your rules says where it belongs.

%install
mkdir -p %{buildroot}
cp -a %{payload}/. %{buildroot}/

%files
%{_datadir}/gnome-shell/extensions/linksabbieger@lkmc.ch
%{_datadir}/applications/ch.lkmc.Linksabbieger.desktop
%{_datadir}/dbus-1/services/ch.lkmc.Linksabbieger.service
%{_datadir}/icons/hicolor/scalable/apps/ch.lkmc.Linksabbieger.svg
%{_datadir}/metainfo/ch.lkmc.Linksabbieger.metainfo.xml
%dir %{_datadir}/doc/linksabbieger
%doc %{_datadir}/doc/linksabbieger/README.md
%doc %{_datadir}/doc/linksabbieger/CHANGELOG.md
%license %{_datadir}/doc/linksabbieger/copyright
