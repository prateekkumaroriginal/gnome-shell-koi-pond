UUID := koi-pond@prateekkumaroriginal.github.io
ZIP := dist/$(UUID).shell-extension.zip
NOTES ?= ../notes

.PHONY: validate page pack install

validate:
	node --check extension/extension.js
	node --check extension/renderer/renderer.js
	glib-compile-schemas --strict --dry-run extension/schemas

# Rebuild the wallpaper page from the pond sources in the notes repo.
page:
	python3 scripts/build-page.py $(NOTES)/fable-pond extension/renderer/pond.html

pack: validate
	mkdir -p dist
	gnome-extensions pack --force --out-dir=dist --extra-source=icons --extra-source=renderer extension
	unzip -t $(ZIP)

install: pack
	gnome-extensions install --force $(ZIP)
