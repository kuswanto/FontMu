# dmgbuild settings for the FontMu disk image. Used by the release build script:
#
#   dmgbuild -s scripts/dmg-settings.py -D app=path/to/FontMu.app FontMu out.dmg
#
# dmgbuild writes the window layout straight into the image. Tauri's own DMG step scripts
# Finder instead, which loses the layout when the volume opens as a tab of an open window.
# Background, sizes and positions come from bundle.macOS.dmg in the Tauri config.
import json
import os

tauri = os.path.join(os.getcwd(), "src-tauri")
with open(os.path.join(tauri, "tauri.conf.json")) as f:
    layout = json.load(f)["bundle"]["macOS"]["dmg"]

app = defines["app"]  # noqa: F821 (provided by dmgbuild)
app_name = os.path.basename(app)

format = "UDZO"
filesystem = "HFS+"
files = [app]
symlinks = {"Applications": "/Applications"}
# No hide_extensions: it adds a Finder flag to the app that fails codesign --verify --strict.
# Finder already shows the app as "FontMu".
icon = os.path.join(tauri, "icons", "icon.icns")

background = os.path.join(tauri, layout["background"])
window_rect = ((200, 400), (layout["windowSize"]["width"], layout["windowSize"]["height"]))
default_view = "icon-view"
show_toolbar = show_status_bar = show_tab_view = show_pathbar = show_sidebar = False
arrange_by = None
icon_size = 128
text_size = 15
icon_locations = {
    app_name: (layout["appPosition"]["x"], layout["appPosition"]["y"]),
    "Applications": (layout["applicationFolderPosition"]["x"], layout["applicationFolderPosition"]["y"]),
}
