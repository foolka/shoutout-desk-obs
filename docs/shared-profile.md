# Shared Local Profile

Desktop 0.10.0 and OBS 0.8.0 support an explicitly prepared common profile at
`%LOCALAPPDATA%\FermionaPlay\ShoutoutDesk`. The `shared.json` marker opts normal
installed launches into `shoutouts.sqlite`. Portable and isolated test profiles
remain independent. A broken marker/database stops startup rather than creating
an empty common database.

Migration chooses exactly one authority. `createSharedProfile` copies its
SQLite database with committed WAL records, checks integrity and logical hashes,
and refuses an existing destination. Secondary people, history and styles are
never merged automatically. Both original profile directories remain intact.

Common: streamer list, attempts, Twitch-confirmed history, badge themes and
descriptions, clip configuration, cooldowns and recently played clips.
Separate: OAuth files, provider/account selection, product preferences, update
cache and OBS source tokens. Existing source URLs do not change.

The first authenticated runtime owns automatic processing. The second can view
and edit common data but cannot duplicate effects or cancel the owner's queue.
Its status names the active product; manual tests must run there. Opening OBS
first retains the plugin as the active runtime for existing plugin sources.
On owner exit the remaining connected product can claim processing. A live
owner is never displaced just because it is temporarily busy.

Both editor surfaces offer explicit save/discard/continue choices and a fixed
save row. Desktop window close and application quit wait for this decision.
External browser tab close uses the browser's native unsaved-change warning;
the editor's own close button uses the custom dialog. Invalid fields are focused
and highlighted. Revision checks reject stale writes from another editor without
discarding the local draft.

Rollback requires closing both products and preserving the entire shared
directory before removing its opt-in marker. Old binaries use their untouched
original profiles, which do not include subsequent shared edits. Never replace
either original database with a file copied from a running SQLite connection.
