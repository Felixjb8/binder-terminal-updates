# Binder Terminal updates

Update files for the Binder Terminal Mac app. The app checks `latest.json` here a minute after it starts and every
6 hours. When it lists a newer version, the app offers an UPDATE button, downloads the files in `app/`, checks each
one against its SHA-256 checksum in `latest.json`, and only then replaces its own files (then signs itself again
with macOS's built-in `codesign` and reopens).

- `latest.json`: the newest version, the Electron engine it needs, what is new, and a checksum per file
- `app/`: Binder Terminal's own files for that version

If `engine` differs from the engine on the Mac, the app asks for the full installer instead.
The source code lives in a separate private repository; these files are written by `mac-app/dev/publish_update.py` there.
