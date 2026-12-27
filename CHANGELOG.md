# Changelog

## 0.8.8 - 2026-12-27

- По умолчанию OBS открывает клип напрямую. Если до начала показа возникает ошибка, локальный сервер Desk пробует передать то же видео только текущему источнику OBS.
- Перед установкой плагина полностью закройте OBS. Уже настроенный отдельный источник клипов OBS (1280 × 720) менять не нужно.
- Перед показом Desk проверяет доступность видео коротким запросом первых байтов. Клип не сохраняется на диск и не перекодируется. Если сам Desk не может получить видео по сети, резервный способ не поможет.
- Очередь сохраняется. Как и раньше, сообщение о запуске приходит в чат только после начала показа. Плеер не запускает уже начавшийся клип заново.
- В диагностике видны причина ошибки, проверенный домен CDN, путь воспроизведения (прямой или через локальный сервер) и код HTTP, если сервер ответил. URL и ключи в отчёт не попадают. Отправка только вручную через «Настройки → Диагностика».
- В настройках «Бейджики» есть справочник команд и список «Разрешённые ники» для модераторов.

## 0.8.7 - 2026-12-26

- Если клип не запускается, плеер сам обновит ссылку на видео и попробует более низкое качество (720p или 480p, если доступны). Повторные попытки возможны только до начала показа и помогают не во всех случаях.
- Перед установкой плагина полностью закройте OBS.
- При случайном выборе плеер попробует запасной ролик, если есть другой подходящий клип. Клип по точному названию или месту в топе не подменяется. Если показ уже начался, плеер не запускает видео заново.
- Сообщения об ошибках стали подробнее. В отчёте видны причина сбоя, качество видео и число попыток. Отправка только вручную через «Настройки → Диагностика», без ссылок и переписки. В событиях клипа идентификаторы ролика и ника обезличены.
- Для клипов нужен отдельный источник OBS 1280×720. В настройках «Бейджики» есть справочник команд и список разрешённых ников модераторов.

## 0.8.6 - 2026-12-22

- В настройках выберите последнюю категорию рейдера или известные категории за эфир. Список может быть неполным. По умолчанию сообщения выключены.
- Если до ближайшей сотни не хватает от 1 до 9 фолловеров, можно дописать их число и остаток к сообщению о категориях. Отдельного сообщения не будет.
- В редакторе бейджиков сортируйте стримеров по дате добавления или нику. Наведите курсор на ник, чтобы увидеть дату.
- При подключении через Streamer.bot обновите связку. При прямом входе в Twitch этого не требуется.
- Перед установкой полностью закройте OBS.

## 0.8.5 - 2026-12-20

- Turn on "Raid category in chat" to share the raider's last category. When only 1 to 9 followers are missing from the next hundred, the message also includes the current count and the gap. Works independently of automatic shoutouts. Streamer.bot users need to update the bridge.

## 0.8.4 - 2026-12-19

- Sort streamers in the badge editor by date added (newest or oldest first) or nickname. Hover over a nickname to see when it was added.

## 0.8.3 - 2026-12-17 (local)

- Fixed custom HTML/CSS badges going blank in OBS on consecutive appearances. Existing designs and source URLs need no changes.
- Late avatar downloads no longer affect a newer badge.

## 0.8.2 - 2026-12-17 (local)

- Random clips now remember the last five different clips for each streamer across restarts. Other streamers no longer push them out of the list.
- When recent clips would repeat, the all-time top ten is checked first. Exact title and rank requests are unchanged. No setup is needed.

## 0.8.1 - 2026-12-07 (local)

- Clips can now skip unwanted words in their titles. Open Badges → Clips in OBS to edit the list; “стрик” and “серия” are included by default. Clear the list to turn filtering off.
- Matching ignores letter case and includes parts of words. The filter applies to tests, raids, commands and exact clip requests, including clips waiting to play. Existing styles, history and OBS links are preserved.
- Update DOMPurify and WebSocket dependencies with security fixes.

## 0.8.0 - 2026-11-28 (local)

- Add an explicitly migrated shared local profile for desktop and OBS: one authoritative database supplies people, history and badge/clip styles. Preserve both originals, OAuth and separate OBS source URLs. Never merge obsolete secondary history over the selected source.
- Serialize automatic processing across the two products and protect shared queues from a standby instance. Preserve cooldowns when ownership changes.
- Add save/discard/continue confirmation, persistent save actions and focused validation in the browser editor. Stale editors cannot overwrite newer settings. Browser tab closing retains native unsaved-change protection.

## 0.7.9 - 2026-11-28 (local)

- Extend default clip selection to 60 days for commands, tests and automatic raid clips; preserve exact modifier periods, all-time fallback and repeat protection.
- Send explicit dates to both connections, including existing Streamer.bot bridges. Update bridge fallback, command reference and regression tests.
- Ranking remains based on views. Helix does not provide clip likes; the website reaction query rejects anonymous access. No unsupported ranking or extra authentication is introduced.

## 0.7.8 - 2026-11-28 (local)

- Double clip title text size and reserve space for its two-line white bubble in the OBS source and editor preview. Keep the title centered on the bottom video edge without clipping, including compact sources.

## 0.7.7 - 2026-11-28 (local)

- Add authorized `!srs -stop` without a nickname; stop only the active clip immediately while preserving badges and queued clips.
- Avoid the last five clips for random selection, reserve queued choices and persist started history per broadcaster. Small pools reuse the least recent clip; exact rank/title requests remain exact.
- Add full-title selection with `!srs @nickname [Full clip title]`, case/space tolerance, complete-catalog lookup and a specific no-match reply.
- Add a compact white title bubble straddling the bottom-left video edge and extend the command reference, preview and regression tests. Keep source URLs, profile and saved styles.

## 0.7.6 - 2026-11-28 (local)

- Replace the Twitch iframe with native video, autoplay with sound, no player controls, landscape media validation and the existing frame/neon name. Public playback metadata is requested anonymously; unavailable media fails without credential forwarding or access-control bypass.
- Confirm playback in chat only after the owning OBS source reports video playing. Release failed/finished playback, preserve both source URLs, queues, version recovery and one audio owner.
- Add `-all`, `-topN` and `-topN-days` command modifiers. Rank by total views; paginate large catalogs by date instead of silently stopping at Twitch's result cap. Preserve default random top-ten behavior, mentions, permissions and invisible-suffix handling.
- Preserve saved styles and profiles. Streamer.bot users must re-run bridge setup. Add public resolver, pagination, playback lifecycle, reconnect and live-video checks.

## 0.7.5 - 2026-11-27 (local)

- Accept clip commands with the invisible U+034F suffix appended to repeated chat messages. A captured command with two spaces and this marker previously became three arguments and was silently ignored.
- Trim only the trailing marker and whitespace; keep visible extra arguments, login validation, permissions, message-ID deduplication and the five-second cooldown unchanged.
- Add captured-message regression tests for mentions, bare logins, custom commands and Streamer.bot payloads. Verify first-command clip delivery and one notice after an actual source-page reload with the invisible suffix.
- Preserve profiles, source URLs, both-source recovery and the 80 px streamer name.

## 0.7.4 - 2026-11-27 (local)

- Start queued clips only when a current source polls. A remembered browser page that was closed or reloaded can no longer take the first clip from its replacement.
- Keep FIFO order, one playback owner and one chat notice per clip; browser previews do not take clips from a connected OBS source.
- Double the base neon streamer-name size from 40 to 80 px, with room above the player and automatic fitting for long names. Keep the source at 1280 x 720.
- Preserve profiles, source URLs and both-source recovery. Add a real browser reload regression test using one command and no live Twitch requests.

## 0.7.3 - 2026-11-27 (local)

- Post one chat notice when a clip is dispatched to its owning, current OBS source. Waiting clips, previews, stale sources and repeated polls do not announce playback; failed messages are not retried.
- Add a large neon streamer name above the video, outside the official Twitch iframe so autoplay remains unobstructed. Preserve the 1280 x 720 source and 16:9 video.
- Keep the official Twitch clip player and its standard auto-hiding controls. The delivery notice does not claim confirmed playback, which the clip iframe API does not expose.
- Preserve both source URLs, recovery, profiles, themes and people. Streamer.bot users should re-run bridge setup for the new chat notice.

## 0.7.2 - 2026-11-25 (local)

- Split the existing badge URL (560 x 560) and a new clip URL (1280 x 720) into independent OBS sources and queues. Position and scale sources in OBS; remove the shared scene position/size controls without deleting saved themes or legacy layout data.
- Protect both sources with independent heartbeats, version reloads and bounded recovery. The plugin can refresh only its matching active browser inputs through the native OBS API after a 20-second grace period, at most once a minute and three times per five minutes per source.
- Show only the clip for manual clip tests and the configured clip command. Missing clips no longer substitute a badge; command notices stay in chat, test notices stay in the app. Raid badges and separate badge tests are unchanged.
- Draw the configurable clip frame outside the player instead of over it. The previous overlay layer triggered Twitch's style-visibility check and prevented autoplay despite autoplay=true and muted=false.
- Add a browser visibility regression check and an opt-in, unauthenticated live Twitch playback check that verifies advancing video, unmuted audio and decoded audio packets without interaction.

## 0.7.1 - 2026-11-25 (local)

- Keep sticker raid details on the lower colored body, clear of the angled nickname. Preserve existing palettes and custom HTML/CSS.
- Add whole-badge scaling from 10 to 180 percent and adjustable clip corner radius, border width and color; the default frame is mint. Existing source URLs, positions and badge sizes are retained.
- Add a clip-test button per streamer in the dock and badge editor. Tests use the same clip selection as the chat command without posting chat messages or changing shoutout history/cooldowns.

## 0.7.0 - 2026-11-25 (local)

- The existing browser-source URL now provides a Full HD 1920 x 1080 canvas. Configure badge size/position and clip width/position independently in the badge editor.
- Add the vertical light-mint portrait with animated avatar ring, raid category/viewer count in built-in designs, and opt-in `{{game}}` / `{{viewers}}` template variables. Preserve custom themes and descriptions.
- Add broadcaster/allowlist-only `!srs login`, with configurable command and optional automatic clips on raid (off initially). Pick from the top ten clips in 30 days, falling back to all-time top ten.
- Use the standard landscape Twitch clip embed. The API does not report the original broadcast aspect ratio or interactive clip playback state; original portrait broadcasts cannot be filtered reliably and the clip closes after its duration plus a short load allowance.
- Add optional chat-write authorization for no-clips replies without invalidating old shoutout tokens. Show reauthorization in the dock when that additional permission is missing. Streamer.bot users can re-run setup to update the bridge.
- Preserve existing profiles, source tokens and imported settings. This build is local only.

## 0.6.2 - 2026-11-11

- The dock pauses startup for an ambiguous or missing profile. Review paths and record counts in the dock without interrupting OBS. Current and portable OBS profiles remain separate from the desktop app.
- Restore a selected database copy only when the destination is absent and there are no orphan journals. Existing databases are never replaced.
- Include personal descriptions and designs in channel export/import; prefer current badge settings on conflicts.

## 0.6.1 - 2026-11-09

- Require a recent compatible source heartbeat before starting any badge design, not only custom HTML. Expire disconnected renderers after 12 seconds and retain fresh queued badges for up to two minutes.
- Reload outdated version-aware pages without dispatching to them. Keep stable source URLs, people, descriptions, history and Twitch cooldowns unchanged.
- Verify source disconnect/reconnect, old-open-page reload, queue limits and profile preservation with isolated tests.

## 0.6.0 - 2026-11-08

- Add a seventh badge mode: custom HTML/CSS with a live preview, variable reference, starter template and copyable AI brief.
- Support common and per-streamer templates, inline style blocks and optional empty-field hiding. Keep all six preset designs and their palettes.
- Sanitize HTML with DOMPurify and render in a sandbox without scripts or same-origin access. External resources are blocked; validated Twitch avatars are embedded by the trusted renderer.
- Add source-build checks. Keep custom badges queued until a compatible source connects and reload outdated version-aware pages before display.
- Preserve the separate plugin profile, people, descriptions, source URL, history, cooldowns and authorization. No database migration.
- Fully restart OBS after updating from 0.5.0 or older so its legacy browser page loads the new version-aware renderer.

## 0.5.0 - 2026-11-03

- Give incoming raids priority over queued chat shoutouts, including when the guest message arrives first. Recheck priority before direct Twitch delivery.
- Allow a new raid to bypass the app's personal timeout. Keep Twitch's two-minute channel gap and sixty-minute target cooldown, including observed cooldown timestamps and after a local timeout reset.
- Keep a raid waiting for Twitch for up to two hours instead of dropping it after three rate-limit responses or thirty minutes. A new confirmed shoutout can satisfy that raid without a duplicate.
- Add Terminal, Ticket and Portrait alongside Air, Pass and Sticker, each with its own editable palette.
- Add badge width, background/shadow opacity, shadow blur/offset, border style, avatar shape/outline, text weights, captions, label switches and stamp X/Y/opacity controls.
- Preserve existing people, history, descriptions, palettes, source URLs, authorization and installation identity. New style defaults are applied on read without rewriting old settings; no database schema migration.
- Verify legacy profiles, queue races, long names, all six themes, mobile editors and source reconnection using isolated data. Close OBS before replacing the plugin so its browser source starts with the updated renderer.

## 0.4.0 - 2026-10-15

- Add local OBS shoutout badges with a centered avatar, a one-line nickname and an optional personal description.
- Open the badge editor from the dock or a person's row; test a badge without sending a real Twitch shoutout.
- Include three designs (Air, Pass and Sticker), each with independent editable colors and common or per-streamer themes.
- Add global/per-streamer display switches, a copyable persistent source URL and the default 560 x 560 source size.
- Customize padding, border, corners, gradients, fonts, text sizes, avatar size, spacing and display duration.
- Choose entrance and exit animations independently from ten effects each, with reduced-motion support.
- Add a floating textured stamp with editable text, color, corner, angle and size, without shifting other badge content.
- Fit long nicknames on one line, enlarge and wrap descriptions, and refine Sticker's overlapping header and stamp. Sticker no longer shows a redundant address label.
- Coalesce duplicate Twitch confirmations and ignore failed, uncertain and stale events. Test badges leave history and cooldowns unchanged.
- Preserve badge descriptions, themes and the source token in the same local profile across restarts and in-place upgrades. No database migration is introduced.

## 0.3.4 - 2026-10-06

- Optional diagnostic reports: last hour, 24 hours or 7 days, sent only after confirmation.
- A separate diagnostic helper can prepare a report even when the main worker is unavailable.
- Reports are private to the fermionaplay.win owner and automatically expire after 30 days.
- Allowlisted connection/queue events and per-report pseudonyms; no tokens, chat text or people database.
- Existing profiles, history, cooldowns and authorization are preserved.

## 0.3.3 - 2026-10-06

- Include previously stored Twitch-confirmed events in visible history, including shoutouts made by other tools. Do not label them as sent by this plugin.
- Hide duplicate Twitch confirmation rows for a locally confirmed successful attempt. Keep exports and the underlying database schema unchanged.
- Checkpoint committed SQLite WAL data into the main database on each heartbeat and clean shutdown, without blocking active readers.
- Includes the queue and worker recovery improvements from 0.3.2.

## 0.3.2 - 2026-10-06

- Preserve pending shoutouts across temporary disconnects within the same broadcast; discard them when the broadcast or account changes.
- Retry temporary failures before a shoutout request is sent, without consuming a personal cooldown. Never blindly resend an uncertain request.
- Bound Twitch preflight and reconnect waits; stop cancelled retries from delaying unrelated people.
- Show the next person and minimum waiting time in the dock, with outcome reasons visible in history.
- Recover a crashed or unresponsive local worker with bounded retries, preserving the current pause state and queue.
- Diagnose missing runtime files and profile access/database errors, with small local logs that contain no tokens or raw server responses.
- Back up malformed version metadata instead of letting it prevent startup. Keep database schema 3 and existing people, history and authorization.

## 0.3.1 - 2026-09-30

- Recover automatically from temporary network, rate-limit and Twitch server errors without requesting login.
- Persist rotated single-use tokens before validation and serialize concurrent refreshes.
- Distinguish saved identity from verified authorization and expose the sign-in button when authorization is invalid.
- Show a non-blocking OBS warning for confirmed invalid authorization even with the dock hidden; open settings or dismiss until next launch.
- Keep people, history, cooldowns and the existing database schema unchanged.

## 0.3.0 - 2026-09-30

- Optional incoming-raid shoutouts after at least 20 seconds, including raiders outside the saved list.
- Observed Twitch shoutouts from other bots cancel queued duplicates; personal cooldowns and Twitch limits still apply.
- Automatic, non-blocking update checks with a visible release banner. No automatic downloads or installation.
- Import and migrate the earliest local SQLite databases, preserving people, history and cooldowns.
- Prominent English, Ukrainian and Russian legacy-import instructions; refreshed localized screenshots.
- Database schema 3: version backups are created before migration. Use a backup when downgrading.

## 0.2.0 - 2026-09-28

- Add direct Twitch / Streamer.bot connection selection and one-button local bridge setup.
- Keep the desktop bridge separate and protect bot connection secrets with Windows DPAPI.
- Add a ZIP installer for portable OBS with a separate profile under its config directory.
- Expand all three READMEs with control-by-control instructions and offline UI screenshots.
- Preserve people, history, sign-in and cooldowns during updates.

## 0.1.4 - 2026-09-28

- Add a self-contained Windows EXE installer in English, Ukrainian and Russian.
- Detect OBS, check OBS/Qt compatibility, and block installation/removal while OBS is running without closing it automatically.
- Support in-place upgrades and Windows uninstallation while retaining local people, history, cooldowns and encrypted sign-in.
- Verify the complete package manifest before compiling the installer and publish separate SHA-256 checksums.
- Document EXE installation, updates and removal in all three READMEs; keep ZIP installation available.

## 0.1.3 - 2026-09-28

- Toggle the panel between docked and floating instead of only docking it.
- Update the button icon and localized tooltip when the dock state changes.
- Preserve the previous dock area when reattaching, without unlocking other OBS docks.

## 0.1.2 - 2026-09-28

- Accept legacy Voice history IDs when importing a desktop database, without losing records or cooldowns.
- Preserve cooldown reset markers when importing SQLite as well as JSON.
- Enable auto-shoutouts on every OBS launch and after sign-in; manual pause lasts until the next launch.
- Keep cooldowns and require fresh chat messages after launch; imports still pause the current session.

## 0.1.1 - 2026-09-28

- Show sign-in restoration during startup instead of briefly offering a new login.
- Resume unfinished device authorization from a Windows DPAPI-protected pending login.
- Add a Dock in OBS button without unlocking unrelated docks.
- Add opt-in cooldown reset after OBS has been closed for more than 60 minutes.
- Add manual cooldown reset with a default-No confirmation; preserve people and history.
- Keep Twitch rate limits, cancel queued requests after reset, require fresh chat messages.
- Preserve reset state across restarts and data export/import.

## 0.1.0 - 2026-09-28

Initial public preview.

- Native OBS dock with compact people chips, history, filters and local settings.
- Direct Twitch device login for the broadcaster's own channel only.
- Local SQLite, Windows DPAPI, consistent migration/import backups.
- Per-person cooldowns, serialized queue and observation of external official shoutouts.
- Token-free export and merge import from Shoutout Desk desktop.
- English, Ukrainian and Russian interface and README files.
- Versioned installer packages, checksums and on-demand GitHub update checks.

Known limits: Windows x64 only; no cloud sync; no guarantees across independent bot instances; real OAuth/live shoutout acceptance pending for the initial preview. Desktop and cloud auto-shoutouts must not run on the same channel simultaneously.
