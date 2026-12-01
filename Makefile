UUID := koi-pond@prateekkumaroriginal.github.io
ZIP := dist/$(UUID).shell-extension.zip
NOTES ?= ../notes

.PHONY: validate page pond-icons pack install

validate:
	node --check extension/extension.js
	node --check extension/taskbar.js
	node --check extension/power.js
	node --check extension/appmenu.js
	node --check extension/deskmenu.js
	node --check extension/icons.js
	node --check extension/tint-icons.js
	node --check extension/splash.js
	node --check extension/prefs.js
	node --check extension/renderer/renderer.js
	glib-compile-schemas --strict --dry-run extension/schemas

# Rebuild the wallpaper page and the fish button's glyph from the pond sources in the notes repo.
page:
	python3 scripts/build-page.py $(NOTES)/fable-pond extension/renderer/pond.html extension/icons

# Draw the pond's hand-drawn icons, the main part of its icon theme.
pond-icons:
	python3 scripts/build-icons.py extension/pond-icons

pack: validate
	mkdir -p dist
	gnome-extensions pack --force --out-dir=dist --extra-source=icons --extra-source=renderer --extra-source=taskbar.js --extra-source=power.js --extra-source=appmenu.js --extra-source=deskmenu.js --extra-source=desktop-menu.css --extra-source=icons.js --extra-source=tint-icons.js --extra-source=splash.js --extra-source=pond-icons extension
	unzip -t $(ZIP)

install: pack
	gnome-extensions install --force $(ZIP)
