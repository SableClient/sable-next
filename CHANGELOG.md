# Sable Changelog

## 27.1.0 (2027-01-02)

### Features

* The desktop app can connect through an HTTP or SOCKS5 proxy with a username and password, set from the sign-in screen or Settings.
* Share your live location in a room for 15 minutes, 1 hour or 8 hours while the app is open, and follow the people sharing theirs on a map. The homeserver needs to support sticky events.
* Make pinned menu a panel on desktop
* Matrix 2.0 calls follow the current specification and also work with Element Call.

### Fixes

* An invite you already accepted no longer raises an alert or an inbox entry in the room you joined.
* Blocking a server with /acl in a room that had no server list no longer blocks every server.
* Notifications for new messages appear without an extra request to the server.
* On Android, sending, playing, saving or sharing a large video no longer crashes the app.
* On Android, turning the screen or changing the theme while the app is starting no longer crashes it.
* Bookmarks added or removed on another device show up without restarting.
* Fixed CPU use climbing on desktop and web as you visited more rooms, because rooms you had left kept updating in the background.
* Themes that set their colors on `:root` now apply in dark mode, including the ones a homeserver publishes.
* Building the search index writes far less to the disk.
* Profile pictures, names, mentions and links in forum threads now open the same way as in a normal room.
* An iPhone call that was already answered or declined no longer rings a second time.
* Custom emoji and inline images no longer turn into broken images after the desktop or mobile app has been open for a while.
* The bridge badge now appears in the room list even when the bridge details arrive after the room does.
* Moving the pointer off a message no longer fails on older Android web views.
* Reloading Sable during a call on mobile no longer leaves the old call running.
* Personas whose alternate avatars another app saved incorrectly are no longer lost.
* `sable-server hash-password` keeps spaces at the end of a piped password.
* Portrait cameras in calls are no longer cropped on desktop.
* Changing several members' roles quickly no longer undoes the earlier changes.
* Leaving a room quickly marks that room as read instead of sending the receipt to the next one.
* Unread messages in a replaced room no longer keep the tab icon and app badge marked as unread.
* Opening a room on the web no longer fails or misses reactions when many updates arrive while it loads.
* Scrolling up while a room is still loading no longer jumps back to the latest message.
* The lines shown around a search result are now always messages, not room changes such as someone joining, unless you search for those changes.
* Search now finds older encrypted messages once their keys arrive, for example after restoring a key backup.
* Fixed the self-hosted server using more CPU over time, because browser tabs you had closed or reloaded kept updating on the server.
* Copying several messages from the same person no longer adds their name and the time above the text.
* Moving rooms to the front of a space many times now keeps them in the right order.
* Muting or unmuting from the phone's own call screen now stays in step with Sable.
* An unanswered call no longer leaves Android ringing in the background, which blocked the volume keys and paused media in other apps.
* Encrypted calls no longer play audio or video that someone sends without encryption, and show who sent it.
* Someone connected to a call without being listed in it is now marked as an unknown participant.
* Creating an encrypted room or starting a direct message no longer hangs when the homeserver domain does not answer.
* Matrix 2.0 calls only send media keys to devices their owner has verified.
* Call widgets now see people joining and leaving calls that use sticky events.

## 26.12.5 (2026-12-27)



## 26.12.4 (2026-12-27)

### Features

* Room abbreviations can carry a link, so clicking a defined term opens its page while hovering still shows the definition.
* Changes to guest access, who can join and who can read the history now show as readable lines in the timeline instead of raw state events.
* Add mobile swipe menu to PMP Picker
* Show long tasks, like the first sync and slow room joins, in the alert list
* Leave a call cleanly on Android when the app is swiped away from recent apps.
* Show the system back-to-home animation on Android when there is nothing left to go back to.
* Keep attachment uploads going on Android after you leave the app, with a progress notification.
* The phone apps can lock behind biometrics or the device passcode when they open or come back after a chosen delay, and hide their content in the app switcher.
* Audio files now have the same playback speed control as voice messages, so bridged recordings sent as plain audio can be sped up too.
* Bookmarked messages now show a bookmark next to their time, so you can spot them after jumping to one.
* React in calls with an emoji and a sound, the same reactions Element Call and Element X use, so everyone in the call sees and hears them whichever of these apps they use. You can also upload your own reaction sounds in sound settings, Sable plays them for everyone and Element Call falls back to its own sound.
* Copying a selection that spans several messages in the timeline gives clean text with a sender and time header per message, custom emoji as shortcodes, and none of the reactions, receipts or buttons.
* Sending an @room mention in a room with more than 50 members asks for confirmation first.
* Add clear cache and reset app data recovery options to the crash screen, and warn once when browser storage may be evicted or is nearly full.
* Added an advanced option to the create room form that sends the invites as direct message invites.
* Upload your own message notification sound or turn it off on web and desktop.
* Date and time pickers, like the one for calendar events, now show the time apart from the date.
* The Windows jump list and the macOS dock menu in the Electron app offer Open settings, Jump to room and Switch to another account.
* New mobile sessions include the device model in their name, for example Sable on Pixel 9 (Android) or Sable on iPad (iOS).
* The avatar of the rooms in the "Find or Join" dialog, in the "JoinBefore" and in the room directory are now openable.
* On desktop, double-clicking the plus button in the composer opens the file picker straight away.
* The phone emoji sheet shows what was just added, keeps recent emoji in place while it is open, and a setting closes it after each pick.
* On desktop the emote and sticker picker can now be dragged taller from its top edge, as well as wider.
* Fix hovering a topic in dms being different from a status
* A forum thread card's menu can copy or share the link in its first post when there is exactly one.
* Describe an image before sending it, for people who can’t see it. Descriptions are read by screen readers, shown in the media viewer, and shown under images when “Always show image descriptions” is on. They follow the draft proposal MSC4581, so other apps may not show them yet.
* The room open on an iPhone or iPad is offered through Handoff as its matrix.to link.
* iOS notifications for mentions, keywords and direct messages are now time sensitive, and those from low priority rooms are delivered quietly.
* The /join command opens a preview of the room before joining it.
* The Jump to time dialog has a Beginning button that opens the room at its first message.
* The jump to latest button now uses the accent colour and shows how many unread messages are waiting below.
* Opening Jump to room on mobile brings up the keyboard right away.
* The display stays awake during a call on desktop and in browsers that support screen wake locks.
* A popup above the composer lets you keep Matrix links as written instead of converting them to matrix: links.
* Share a location by searching for a place or moving the map under a centred pin, with the address filled in
* Joins, leaves and other member changes with nothing in between now fold into one group even when they happened on different days.
* On mobile the emoji sheet stays open after you pick an emoji or custom emote, so you can add several in a row. Stickers and GIFs still close it.
* Jump to a room or open settings from the home screen icon long-press menu on Android.
* Add a setting to colour names in mentions and the typing indicator like they are in messages.
* Open devices list directly from the related button
* Looping GIF videos and tapped-to-play GIFs now pause while scrolled out of view and resume when you scroll back.
* Choose Sable's language per app from the Android and iOS system settings.
* The profile card's message button now says Open DM when you already have a DM with that person and Start DM when you don't.
* The quick switcher now lists unread rooms first, labels the active scope, and matches look-alike and fullwidth characters.
* On mobile, double tapping a space in the rail opens the room you were last in there.
* On desktop the threads panel stays open when you switch rooms or restart Sable, until you close it or open the member list.
* Removed the Legacy call mode. Calls now join in Compatibility or Matrix 2.0 mode, and members still on the oldest-member SFU are reached on their own SFU. A saved Legacy setting switches to Auto.
* Find or join can open a room's details page and expand a long topic. The room preview page has a collapsed Room details section with the room ID, aliases, encryption, join rule and room version.
* Screen readers now hear a short summary of each message covering replies, edits, attachments, threads, reactions and security warnings, and repeated new-message announcements are spoken again.
* Links to Matrix rooms, users and messages from matrix.to, link.sable.moe or your custom link host are sent as matrix: links so other clients can open them.
* Clicking an invite in the room list opens it in the inbox and highlights it.
* Room and space banners in the sidebar now use a 16:9 shape by default, and dragging their edge still sets a custom height.
* Show the space banner at the top of the space lobby and hide it from the sidebar while that lobby is open.
* Themes and Quick CSS can target stable data-sable hooks on the main regions and controls, listed in a new theming guide and kept in place by a test.
* Streamer mode hides Matrix IDs, email addresses, room addresses and device IDs and quiets notifications and sounds, and it turns on by itself while you share your screen in a call or run OBS or another capture app on desktop.
* Hold or swipe up on the composer's + button to pick an action
* Uploading attachments shows the combined progress on the taskbar or dock icon, and a failed upload flashes the error state.
* Room and space topics written in markdown show as plain text in the room header, room list, invites and space pages instead of their raw markdown.
* Room aliases in room topics and calendar event descriptions and locations are now links you can click to open the room.
* Links can ask before opening, with an Always trust option and a list of trusted domains in settings, and a link whose text names a different site than its target always shows where it really goes.
* Hovering or tapping a standard emoji in a message now shows its shortcode, like custom emoji do.

### Fixes

* On Android, Back no longer closes the app and its call when Sable was opened from a notification, a share or a link.
* Report why Android ended the previous run of the app, such as low memory, to crash reporting when it is enabled.
* On Android the keyboard returns to letters with a capital after sending, instead of staying on the symbols layer.
* On Android, Sable no longer reloads, and sometimes freezes until the system closes it, after the wallpaper colours change.
* On Android, a screen share returns to its place when you come back from picture-in-picture instead of staying small in the top left corner.
* On Android, short uploads no longer crash the app, and uploads work on Android 7.
* The web app has a description for search results and link previews.
* Turning off Autoplay animated images now also stops looping GIF videos, such as those bridged from Telegram, from playing until you tap them.
* Made / show all available commands.
* Fixed message spacing in the bubble layout.
* In the bubble layout with your messages on the right, your own pokes, hugs and other actions sit on the right too.
* In the bubbles layout, the encryption warning on your own right-aligned messages now sits on the same row as the message, in the same column as everyone else's.
* Someone who joins an encrypted call no longer receives the key used before they joined.
* Starting a call again soon after the previous one ended rings the room again on homeservers with sticky events.
* A call that someone ends for everyone now closes quietly instead of saying it could not connect.
* Starting a call in a room where you cannot open one now says you lack permission instead of failing to connect.
* Replies to an image, video, audio file or file with a formatted caption quote the caption without its markdown symbols.
* On mobile the read receipts sheet no longer shows a scrollbar before it is expanded.
* Made the collapsed sidebar’s header icons larger and easier to click.
* Centered event icons beside compact reply previews.
* The composer leaves an edit or reply as soon as it is sent instead of waiting for the server, and returns to it with your text if sending fails.
* Made status emoji sizing consistent and moved the picker before the status input.
* Copying several messages keeps media captions and separates table cells.
* Images, videos, audio and files whose caption was edited now show the "(edited)" marker, including when the caption was added or removed.
* On desktop, right-clicking a link or selected text outside the timeline, such as in a profile card, now offers Copy Link and Copy.
* Stop the microphone and camera settings from hanging on Linux desktops whose camera portal never answers (#2570)
* Open links from inside an embedded player in the system browser on Android instead of navigating the whole app away.
* The sender name in a /me message is no longer cut off at its last letter.
* Empty list messages are styled more consistently across the app.
* Marked forums as experimental.
* A reply or edit that fails to send after you switch rooms comes back in its own room instead of the one you are in.
* The filter and the sort doesn't overlap anymore.
* Removed the Explore public rooms button from the Find or join dialog.
* Large images now fit in the viewer.
* Fix double slash in authentication fallback URLs.
* Fixed the integration manager 404.
* The Flathub build no longer has access to the host keyring. Logins and keys are kept in the Secret portal only, so anyone who has not opened Sable since 26.12.0 needs to sign in again.
* A forum post edit that fails to send keeps the text and title you typed.
* A forum thread list no longer shows its loading spinner forever after switching rooms.
* The forum post list now honors the setting to hide the count on single reactions.
* Editing a forum post keeps its title instead of sending it empty
* Forum post titles are larger, bolder and in the full text colour so they stand out from the preview below them.
* Long reactions now show more text on hover and full text in the reactions dialog.
* GIF videos you already downloaded can be played again when autoplay is off.
* HEIC photos sent with another image type are shown instead of appearing broken.
* Hiding an animated image now stops it on a still frame instead of letting it keep flashing under the blur.
* Hid server ACL events in read-only rooms.
* Fixed hidden call controls responding to taps.
* Copying a large image now shows progress until it is on the clipboard.
* The inbox no longer lists room state changes such as topic edits or joins as messages.
* Tapping inside the inline message editor on touch devices no longer opens the message menu.
* Restored mid-screen swipes to open the room list on iOS.
* iOS calls ring through CallKit when Sable is closed, and silent pushes no longer show "New message".
* Record the app's memory use on iOS memory warnings and search sharing changes, so crash reporting shows what led up to a low memory kill.
* iOS loads the app model from downloaded bytes, and the "Unable to load the app" screen shows the error behind it.
* On iOS, direct messages no longer break through Focus as time sensitive, only mentions and keywords do.
* Sable on iOS is less likely to be closed by the system in the background when its databases are slow to close.
* The jump to latest and jump to mention buttons stay readable over messages on themes with see-through accent colours such as Catppuccin
* Images and videos you scroll past are now kept ready to show again in rooms full of media instead of reloading.
* On mobile the keyboard also returns to letters after adding a notification keyword or a room address.
* Keywords no longer notify when they appear inside a longer word written in a non-Latin script.
* SVG images over 1 MB now wait for a click before they load, so a huge one no longer freezes Sable in Firefox.
* Messages with a link preview wait at most a second for its images instead of up to eight, and go out without the ones that are not ready. Preview images now upload several at a time.
* Notifications on Linux show characters such as < and & as written instead of dropping or formatting the text.
* Linux system audio in a screen share is opened at 48 kHz, as Vesktop does.
* Screen share audio on Linux no longer distorts when PipeWire runs above 48 kHz.
* In a space lobby on a phone, the Ask to join button stays on the same row as the room name instead of dropping below it.
* The topic of the rooms in the lobby are now buttons that show the full topic if clicked.
* Location map controls and footer are displayed correctly on Safari
* A location sent right after moving the pin no longer carries the name of the previous place.
* Quitting the iPad app on a Mac no longer ends with a crash report.
* The macOS app's icon on versions prior to Tahoe is no longer square.
* On macOS, Safari and apps that play sound from helper processes now appear in the screen share audio picker.
* On touch screens, interacting with the location map no longer triggers message swipe actions.
* Marking a whole section or space as read no longer pushes recently opened rooms out of the timeline cache.
* Added `/markasdm` and `/markasroom` aliases.
* Load images in the desktop and mobile apps from a URL the app serves instead of an in-memory copy, which iOS never freed and which could close the app after scrolling through many images.
* Joins and requests to join raise an alert again when your push rules ask for it.
* Bumped message grouping time limit to 5 minutes.
* The warning for links that show another address now also catches addresses with invisible characters or a trailing dot.
* A link to a message that itself starts with a message link now shows that inner link as the room name instead of the raw address.
* The Nix flake builds on macOS again, since its pnpm dependencies now hash the same there as on Linux.
* Removing a device and the account settings work again on homeservers that answer the OAuth discovery request with an error page.
* The offline and connection banner no longer slides under the iOS status bar on the mobile layout.
* Room search finds Cyrillic and Greek names whatever the case you type.
* PDF previews open again on older Android WebViews and iOS versions before 18.4.
* Keep consecutive spaces in plain messages sent with a per-message profile
* The persona swipe menu no longer opens together with the persona picker sheet.
* Jumping to an old edited message, such as from the pinned list, shows its latest edit instead of an older one.
* Pinned messages that failed to load are loaded again once the connection is back.
* Fix link previews of posts losing their images when the message is sent before the images finish uploading.
* Stop putting back an old status message over one set from another client on servers without the newer presence support.
* Ask about sharing online status only once in a DM, about the other person, instead of first about the room and then about them.
* Kept uncommon file extensions when saving attachments.
* Rooms open faster on Android, because showing pronouns no longer recalculates the page layout for every message.
* A room set to notify for everything no longer sends a notification when its name, topic or members change.
* Custom call reaction sounds are no longer downloaded when their volume is zero, and the download stops once a sound passes 1 MB.
* A room you leave right after its newest messages come into view is now marked as read.
* Deleted message lines now name who deleted it by display name instead of Matrix ID. Hover the line to see the Matrix ID.
* The View content toggle on deleted messages is now a small link like Show content on hidden events, and revealed content no longer repeats a caption above it.
* Removed the `/bugreport` command.
* Remove "New chat" button behaving in the same way as "Find or join"
* The app no longer crashes when the reply banner closes while its mute button tooltip is showing.
* Stickers sent as a reply inside a thread are no longer marked as a reply fallback, and scheduling a message while replying keeps the reply.
* Resetting the app data now also clears settings, custom sounds, notification data and caches, and says when an account could not be removed.
* Starting the app no longer reopens a room you left on another device, it opens the room list instead.
* The "Find or join" dialog display a badge with the room kind (Forum, Space, Calendar, Voice) next to the room name, just like in the "Explore rooms & spaces" tab.
* A link to a room you have not joined opens it inside its space instead of Home.
* Opening rooms is smoother when many rooms update at once, because the room list no longer looks through every room again for each space.
* Unread counts no longer jump up when you open a room after the app was offline.
* Switching rooms quickly no longer waits for the previous room to finish opening.
* On phones, the back arrow on a search opened from a room now returns to that room instead of opening the room list.
* The button to accept a room's rules no longer keeps loading after the rules change or you open another room.
* Scheduled attachments keep the reply and thread they were written in, and editing a scheduled reply no longer turns it into a plain message.
* The desktop app no longer shows a main process error when the window reloads while you share screen audio.
* Fix the search index crawler stopping at a page of history the server returned empty, which left older encrypted messages unindexed until the next restart.
* Sending messages and opening rooms take priority over the search crawler, which also gets through often-edited messages much faster.
* The search crawler waits less between requests on a slow homeserver, so older messages get indexed faster.
* Fix messages missing from search when the server returned an empty page while a gap in the history was being filled.
* Search uses less CPU while you open a room or send a message: new messages are indexed afterwards, and only once per room.
* Starting the app uses less CPU: search waits up to 15 seconds for the first sync to settle, and no longer processes deleted messages again on every start.
* Settings search now accepts English names in any language.
* Room badges update as soon as you read a room instead of waiting for the next sync, and replies to long reply chains no longer crash the app.
* Images that fail to load in the desktop and mobile apps are tried again, and offer a retry when they still fail.
* Signing in to a Sable server works with a username or password containing characters such as € or Cyrillic letters.
* On Android, focusing a field in settings no longer makes the keyboard open and close in a loop in landscape.
* Dragging a phone sheet taller follows the finger smoothly, even with many animated emotes on screen.
* Shift+Enter now always inserts a line break, also when Enter is set to start a new line.
* Fixed sender names reordering message text in sidebar previews.
* Desktop notifications on macOS and Windows stay silent when the notification sound is set to none or its volume to zero.
* Removed the redundant message search heading.
* The avatar of the rooms that appear in the lobby are now openable.
* Room setup and settings changes no longer raise a "sent a message" alert when a room notifies every event.
* Your status message comes back when you share your presence again, and an update that failed is sent with the next one.
* Notifications on iOS and Android no longer show room names, sender names or pictures when streamer mode hides notification details.
* Streamer mode now also hides the recovery key shown after resetting your identity, and room addresses in the directory and join screens.
* Web push notifications follow streamer mode: they leave out room and sender names when details are hidden, and nothing is shown when notifications are suppressed.
* System notifications play their sound through the OS, so Do Not Disturb, Focus and the sound settings for Sable now silence them on macOS, Windows and Linux.
* On iPhone and iPad, the bottom bar's highlight no longer jumps back and slides twice when you leave the Messages tab.
* Thread messages that aren't replies now point their reply fallback at the latest message in the thread instead of the thread root, so clients without thread support show the right context.
* Stickers get animated thumbnails from the server, and thumbnails already downloaded are no longer downloaded again.
* Opening a notification or a linked message no longer loads up to ten extra pages of newer messages when they arrive a moment after the server answers.
* The timeline preview in settings now shows the chosen message spacing the same way rooms do.
* On touch screens the room list no longer shows a menu button on every row. Press and hold a room to open its menu.
* Rooms open faster on phones, because buttons only prepare their tooltip once a keyboard focuses them.
* Unify the height of the rooms buttons in the replaced rooms section
* Upload progress shows again in the taskbar and in the Android upload notification.
* Signing out or switching accounts during an upload no longer leaves its progress behind.
* Retry a video a few times after a playback error before saying its format can't be played.
* Voice suppression for others no longer mangles screen share audio from iOS, which arrives mixed into the microphone.
* On Wayland, copying an image now says it wasn’t copied when you switch away from Sable before the copy finishes, instead of claiming it worked.
* A web notification no longer disappears straight away when it arrives before the open tab has synced its message.
* Web notifications on Synapse servers no longer close as soon as they appear.

## 26.12.3 (2026-12-05)

### Features

* Swipes and double tap on a message can be set to any message action.
* Double click a voice room in the room list to open it and join its call.
* Remove the reason from a deleted message.
* Joining a call while in another offers to leave the current one.
* Thread list has a toggle that filters unread threads.

### Fixes

* Add missing padding to the room mentions controls.
* The composer only suggests admin commands, developer commands and GIFs when they are available and enabled.
* Close the room details drawer when jumping to a pinned message, notification or attachment.
* Don't animate mobile drawer position when changing between its tabs.
* An unsent edit is kept when you switch rooms.
* Developer settings detect delayed events from the stable homeserver flag.
* Invites in the room list show the inviter's Matrix ID under their name.
* On iOS the room list opens from the screen edge only, so scrolling a room no longer drags it open.
* Room permission settings show the right level for joining calls.
* Links typed in the composer keep their parentheses.
* On macOS the System clock format follows the 24-hour setting.
* Permission changes apply to an open room without reopening it.
* Mutual rooms on a profile and the room settings header show the right avatar.
* The View button on a rules update stays on one line.
* Reduce lag when switching rooms on slower machines.
* Calls fall back to the `.well-known` call server when the homeserver lists no MatrixRTC transports.
* Timeline images are sharper on high density screens.
* On the web, tabs left open across an update reload in the background.
* Sync no longer stalls after the app is backgrounded while the server is slow.
* Thread mentions stay in the inbox after the main timeline is read and show under their room in the sidebar.
* Hovering a voice room with people in the call no longer cuts its name short.
* Widgets fill the widgets panel again.

## 26.12.2 (2026-12-03)

### Features

* Android can connect through an HTTP or SOCKS5 proxy with a username and password, set from the sign-in screen or Settings.
* Calls show when another participant has deafened themselves, instead of only showing them as muted.
* Add a compact embeds setting.
* The desktop app can be switched to touch or mouse controls in Settings when it detects the wrong one.
* Click "(edited)" on a message to open its version history on desktop.
* Emoji packs can be searched: images inside a pack, and room packs by room, pack or image name.
* A sound plays when someone else in the call starts or stops sharing their screen.
* Each space keeps its own room sorting, synced across your devices.

### Fixes

* A large image shared to Sable on Android while it is already open is no longer lost.
* In bubble layout, an edited right-to-left paragraph lines up on the right again.
* New calls start in the mode Element Call uses by default, so Element X can join them again on servers with sticky events.
* Collapsed room sections stay collapsed after a reload.
* The collapsed sidebar offers room sorting in its header menu.
* The collapsed sidebar separates the space header from the room list, and its menu is named List space options inside a space.
* Maths that contains backticks keeps its formatting when sent from the composer.
* The copy link menu items now say whether they copy a Matrix link or an external link.
* The room header shows the message search button on desktop again.
* A tapped emoji card closes when you scroll or touch elsewhere.
* Closing the formatting toolbar no longer throws it sideways into the message box while it slides away.
* Deleting a forum thread says so: the menu reads Delete thread and the dialog names the thread it removes with its replies.
* Hidden events no longer squeeze their text into a narrow column on small screens.
* The iOS app icon no longer keeps a notification badge after its messages were read elsewhere.
* On iPad a mouse wheel or trackpad scrolls in landscape, and the iOS share sheet fills the screen width again.
* The restart button after an update relaunches the app on macOS again.
* Reopening a room no longer fetches its member list again when older history arrives.
* On phones, the Messages tab is marked current again on the rooms list.
* On phones, text rooms in spaces show the call and unread Threads buttons in the room header again.
* The threads, mentions, media, files and links tabs of the mobile room details scroll smoothly again.
* On Android and iOS, call video no longer draws over the call controls or past the edge of the call.
* The Android notification reply field says which profile the reply goes out as.
* A zoomed PDF can be dragged to pan, every part of it can be scrolled to, and zooming keeps the point under the cursor in place.
* Messages a server stripped because the room hides history from before you joined read as not available instead of deleted, and fold into the messages sent before you joined.
* Pressing Enter in the reaction picker reacts with the emoji or emote whose shortcode you typed, like `sob` or `:sob:`, and sends the text otherwise.
* The read receipts dialog and bottom sheets no longer show a second scrollbar that scrolls into empty space.
* A deleted message keeps its View content button and read receipts on the same line as the deletion notice.
* Screen readers announce the room details drawer by the room name.
* The presence dot in a direct message room header is back to its normal size.
* Calls find their server through the MatrixRTC transports endpoint only, as MSC4143 now specifies, and no longer read the obsolete `.well-known` call server entry.
* Keeping the search index metrics open in settings no longer stalls message history indexing on the web.
* The spoiler icon fits inside narrow images again.
* Scrolling a room diagonally on Android no longer drags the room list open.
* Closing a thread opened from the threads panel returns the sidebar to the members panel instead of closing it.
* TikTok short links embed again, with the post they redirect to resolved by the embed service.
* The Select button in the message toolbar selects the message again.
* Voice messages in narrow timelines wrap their controls instead of pushing the timeline sideways.
* The voice room chat and options buttons no longer overlap the room name in the narrow room list.
* The welcome screen shows a code icon for View source instead of the GitHub logo.
* A widget that changes while its permission prompt is open dismisses the prompt instead of keeping it for the old widget.

## 26.12.1 (2026-12-01)

### Fixes

* The Linux desktop app builds again after the Secret portal change.

## 26.12.0 (2026-12-01)

### Features

* Call diagnostics now show the step a join failed or got stuck on, its error and a timeline of the join, and a stuck join is reported.
* Rooms inside a space can be sorted by recent activity, unread or name from the sort button in the space header, with the space order as the default.

### Fixes

* Android no longer asks for notification permission unless you allow notifications.
* "Show message text" can now be turned on for in-app banners while system alerts are off.
* Mention pills in the biography editor are no longer oversized.
* Links in calendar event descriptions are now clickable.
* A failed call can copy its diagnostics, and its buttons and debug panel no longer look broken.
* The emote, sticker and GIF search is now cleared after you pick an item.
* Server themes from the Sable well-known now apply when they are scoped to the remote theme class.
* The desktop app no longer offers a stable or nightly update channel. Each edition updates itself, so install Sable Nightly separately to try nightly builds.
* Link previews now follow the links in an edited message.
* Use the camera portal in the Linux Flatpak and stop device lists from hanging when it never answers.
* The Linux tarball now includes the desktop file, AppStream metadata and icons, and the Flatpak asks for fewer permissions.
* The Flatpak build now keeps its login keys in the Secret portal and moves existing ones over from the host keyring so nobody has to log in again.
* Sable releases its storage before iOS suspends it, even when the sync is slow to stop.
* Room names in the space lobby stay on one line on narrow screens, with the Suggested label moved under the name.
* Long homeserver addresses no longer stretch the sign-in card.
* Switching accounts no longer occasionally crashes with "Cannot read properties of null".
* The members invite button shows in every room you can invite to, and inviting someone to a direct message keeps it a direct message.
* Long menus stay inside the window instead of adding a scrollbar to the page.
* Signing in to a different server no longer sends you to the sign-in page of a signed-out account.
* Room links in messages now open in Home when Home shows all rooms and you are browsing Home.
* Scheduling a message is only offered when your homeserver supports scheduled sends (MSC4140), and no longer in encrypted rooms.
* Setting names next to switches can be selected, the chat background title no longer opens the picture picker, the composer buttons row has a link, and the profile picker can be toggled with the other composer buttons.
* Tables with emoji no longer show a vertical scrollbar in Firefox.
* On Windows, system audio in a screen share now comes from the browser loopback that leaves Sable out, the same capture other Chromium apps use.

## 26.11.6 (2026-11-30)

### Features

* Settings → About has a copy button next to the homeserver version.
* In a call's focus view, the participant strip can be hidden so a screen share fills the space, with anyone speaking still shown over it.
* On Android and iOS, calls can use push to talk: hold the talk button in the call to speak.
* On Android and iOS, leaving the app while a call shows someone's video keeps that video playing in a floating window.
* On Android and iOS, sharing your screen in a call can include the sound playing on your device, where the device supports it.
* On Android and iOS, the camera and screen sharing quality settings are available and apply to calls.
* A watched screen share in a call can be zoomed and panned.
* A room's general settings can mark it as a direct message.
* A message can be edited while it is still sending, from the hover toolbar, the context menu or a long press.
* Emoji and emote search ignores underscores, so `neofoxbox` finds `:neofox_box:`.
* Hold Shift while pointing at a message to show all of its actions in the hover toolbar, or turn on "Show all message actions" to always show them.
* The message hover toolbar shows your three most recent reactions.
* New join requests show as a dot on the members button and as a card above the member list, with approve and deny buttons. A space shows the same card in the sidebar.
* Adds splash text to the loading screen underneath "Petting {animal}"
* Recent reactions in the message hover toolbar grow on hover and show their name in a tooltip. A setting hides them from the toolbar.
* The persona chosen for your account or a room is also stored as an MSC4461 default profile, so other clients that support it pick it up.
* Report a problem now opens the issue command in the support room instead of a form that needed an account on the issue tracker.
* Ctrl+Alt+Up and Down move to the previous or next sidebar destination: Home, Rooms, Direct messages or a space.
* Android has a "Sync on notification" setting, off by default. When a notification arrives while Sable runs in the background, it syncs for a few seconds so the conversation is ready when you open it.
* Sync on notification also works after Android has closed Sable.
* The clock format and first day of the week follow the system settings by default.

### Fixes

* On Android, a call with video keeps playing in picture-in-picture when you leave the app.
* On Android, sharing to Sable while it is already open in the background shows the Share to sheet instead of a black screen.
* On iOS, the call's microphone button offers a list of microphones to pick from when the phone lists them.
* Call media keys from devices their owner has not cross-signed are ignored.
* A call member whose latest membership event is malformed or carries only its sticky key is treated as having left the call.
* On Android and iOS, deafening in a call stops receiving the other people's audio instead of only silencing it, as on desktop.
* On Android and iOS, changing echo cancellation, noise suppression, automatic gain or the microphone volume applies right away during a call, and the microphone volume setting is now shown.
* On Android and iOS, the other people in an encrypted call keep hearing and seeing you after the call key changes, for example when someone leaves and rejoins.
* On Android and iOS, the call highlights whoever is speaking, as on desktop.
* On Android and iOS, a call spread over several servers reconnects to a server that drops during the call instead of losing the people on it.
* Calls apply the same membership rules to unstable MatrixRTC events as to stable ones: a member must say it joined and its slot must be open.
* A call participant who can't be heard because their device isn't verified is marked in the call.
* Shift+Enter in a collapsible section's title moves to its body.
* "Convert to group chat" is now "Convert to room", matching `/converttoroom`.
* In the developer tools, each event type in the state, account data and push rule lists can be collapsed from its header, and the room state list starts collapsed.
* Forum posts loaded from the server show their title instead of their text.
* Message previews such as linked-message quotes and notification snippets no longer cut an emoji or accented letter in half before the ellipsis.
* Deletions, reactions and edits in encrypted rooms no longer leave a stale "Encrypted message" entry in the notifications inbox.
* On the iPhone Duo's inner screen and on tablets, the app no longer leaves empty bands at the top and bottom, and the room header stays clear of the status icons.
* On iOS, message notifications no longer break through Focus as time sensitive. Direct messages still get through a Focus that allows their sender.
* The header of the app installed on the iOS home screen is no longer blurred under the status bar.
* Search results on iOS keep the matched words highlighted.
* On iOS, sharing a link opens the share sheet for a link, with options like Safari and Reading List, instead of the one for plain text.
* On iPad, the emoji and sticker picker opens above the composer instead of behind the keyboard.
* Spaces in Jump to room are listed by their most recently active room instead of by name.
* Screen shares and cameras sent with hardware H.264 encoding on Linux no longer show a black screen to viewers.
* On narrow screens, room names in a space lobby and the unread count above the timeline no longer break one letter per line when the button next to them has a long label.
* On narrow screens, a long button label moves under the text beside it instead of squeezing it, in the space lobby headers, the current device card, another user's device list, emote settings, the composer error, a room's parent spaces and undo toasts.
* Notifications show the sender's avatar in group chats, and the avatar you set for someone with a nickname.
* Custom emotes in reply previews, thread summaries, the room list and notifications appear where they were sent.
* Custom emoji in quick reactions are centred vertically.
* Screen share audio is sent in stereo again.
* Copying search history from another device is fast again.
* Settings section headings use the main text colour so they stay readable.
* Signing in works on servers that serve Sliding Sync without advertising it, such as famedly.de, instead of stopping with "the server doesn't support Sliding Sync".
* Per-space pronouns, names, avatars and colours in a room come from the parent space the room names, so everyone in that space sees the same ones. Adding a room to a space that isn't invite-only sets it as the room's parent when you have the rights, and removing it clears that.
* The rules section now show the icon you set for a space on this device.
* The New and Rules actions in a space no longer pop in late and push the room list down.
* A picture picked for a space profile is kept and saved instead of reverting to the global one.
* The spoiler icon doesn't overflow anymore in small images.
* The spoiler icon doesn't stick anymore after interacting with an image.
* Scrolling down from an old message or a long unread stretch keeps loading newer messages when a batch holds only reactions, edits or hidden events, instead of stopping until you use the jump-to-latest button.
* A message starting with a slash that is not a Sable command, such as a bot's `/new`, is sent as typed instead of being refused.

## 26.11.5 (2026-11-27)

### Features

* Matrix links can be shared on matrix.to, link.sable.moe or a custom host, and links on the chosen host open in the app, turn into mentions when pasted, and work from widgets, /join, bot command arguments and plain text mode.
* Added support for additional creators when creating rooms and spaces.
* Added a saturation slider to Appearance settings.
* You can set a chat background, a picture or a colour shown behind the messages, for every room under Appearance in settings or for one room under "Your look in this room". It is private to you and follows your account to your other devices.
* Added wrapping and line number controls for code blocks and the file viewer.
* Sable asks for confirmation before giving someone a role equal to your own, since you cannot lower it again yourself.
* A room's menu can convert it to a direct message, like `/converttodm` does.
* On a Sable whose host set a branding theme, Settings > Appearance has a switch to turn that theme off and use the Sable default.
* Developer settings are split into Overview, Data, Notifications and Logs tabs. Account data, push rules and room state open in a filterable list beside a highlighted JSON editor, with encrypted account data shown decrypted and a delete button. Logs read like a console with search and filters, status sits in compact tables, and IDs copy on click.
* Stable releases include a FreeBSD bundle that runs on the system Electron (`pkg install electron45`).
* Sable runs on Intel Macs. Download the x64 DMG from the release page or install it with Homebrew.
* The sidebar message preview shows who sent the message, using their per-message profile name when they spoke as one, and labels images, voice messages, files, stickers, locations and polls instead of showing their file name.
* The mobile apps can now join calls in Matrix 2.0 and Compatibility mode, and the Call mode setting applies on mobile. Before, the iOS and Android apps always joined in Legacy mode and could not join a call started in Matrix 2.0 mode.
* On a homeserver with the MSC4563 `direct_message` push rule, group and bridged direct chats follow your direct message alert default.
* Added multi-message selection and batch actions.
* Added a toggle to hide the encryption status icon in the room header.
* Made room list sorting a sort icon.
* Message search keeps its index in an encrypted SQLite database, finds messages from offline gaps, missed edits and redactions, calendar events, forum titles and links behind text, and the index is rebuilt once after updating.
* Add an Invite option to the menu at the top of a space's room list.
* Added a Rules tab beneath Lobby for spaces with rules set.
* Revamped the thread experience with sidebar pinning, surfaced recent active threads, and thread unread indicators.
* Keyboard shortcuts can be removed from the keyboard settings page.
* The unread dot of a room can now be set to Default, Show or Hide from the room menu, and rooms with a hidden dot are marked in the room list.
* Server admins can view deleted messages in rooms they don't moderate (MSC2815) when developer tools are enabled.

### Fixes

* Accepting an invitation to a room that belongs to one of your spaces now opens it inside that space instead of the unsorted rooms list.
* Clicking the room that is already open no longer drops the homeserver's theme, branding and settings until the app restarts.
* On the desktop and mobile apps, changing your password, deleting your account, removing a session and approving an identity reset for an account that signs in through the browser now open your browser, so you no longer have to sign in again.
* A room set to All messages rings for its messages again, as legacy did, and stays silent for bridge delivery reports, deleted messages and room setting changes. Pick All messages again on rooms that already have it.
* On Android, Sable no longer crashes when it is sent to the background right after launch.
* On Android, attaching a photo, video or file no longer crashes Sable when camera access was revoked, the permission prompt was interrupted, or the picker or camera app returned nothing.
* Text selection handles on Android use the app's purple accent instead of teal.
* The AppImage starts again when Sable relaunches itself.
* Added an Apply space settings button to the Members tab.
* Backspace on the empty line after a quote in the composer now removes that line instead of adding lines to the quote.
* Setting up recovery no longer asks to replace, or deletes, a server backup this device can still read. If key backup was turned off for your account, it asks before turning it back on.
* A ban or kick that removes a member's messages now hides only what they sent since they last joined, left or changed their profile, and also hides their other events. Unbanning them or letting them back in no longer brings the hidden messages back.
* The call control dock floats over the call instead of taking up space. On Android it is no longer hidden behind camera video, the pin, full screen and volume buttons on a tile are no longer covered by the top bar, and tapping a call after its controls hide no longer moves Stop watching under the call status.
* Voice and video settings say when no microphone is found or it stays unnamed after allowing access, and call diagnostics include device counts and microphone permission.
* Calls work with Element X on homeservers that advertise only a LiveKit URL. If your server has no LiveKit service URL, people on older Sable versions can't see or hear you until they update.
* A closed folder in the space sidebar shows its custom icon instead of a blank tile.
* A collapsible section stays open in the composer while you write it, and the cursor starts in its title.
* The sender avatar is centred in the compact timeline layout again.
* Exported emote packs write their `pack.json` without padding, so it is smaller to store and to paste elsewhere.
* Page Up and Page Down in the message composer now scroll the timeline instead of shifting the whole app up.
* Cropping or rotating a HEIC photo saves it as a JPEG unless it has transparency, instead of a PNG several times its size.
* The timeline no longer crashes when a custom reaction notice changes while its tooltip is open.
* Deafening now stays silent when someone unmutes after you deafened. Before, their voice could come through.
* Room settings no longer list a space that removed the room among its parent spaces.
* Ctrl+Q quits Sable and Ctrl+W closes the window again on Linux and Windows.
* Dialogs, bottom sheets and the screen share audio dialog scroll only their list on short windows and at larger text sizes.
* Deleted messages can no longer be viewed by the people in a direct chat on servers that keep deleted content for moderators.
* Starting a message with `//` to send a literal slash no longer drops its formatting, so spoilers and other markdown in the rest of the message are kept.
* The double tap reaction picker sits right below the double tap to react switch in the Timeline settings.
* A draft synced from another device no longer replaces text you typed on this one, and turning draft syncing back on picks up drafts written while it was off.
* A call that drops plays the leave sound, so you can hear that you are no longer in it.
* The (edited) marker stays on the last line of a message that ends in subtext or a paragraph instead of dropping to a line of its own.
* A message with a link preview now shows in the timeline as soon as you send it, because its preview images are uploaded while you are still typing.
* The console warns when `embeds.serviceUrl` is missing or `config.json` is invalid.
* Signing in uses an empty, pre-created account folder instead of skipping to the next one.
* Expanded reply cards are clamped to 5 lines.
* The message field is focused after switching rooms with Alt+Up or Alt+Down.
* Folded "Add reaction" into a plus beside the quick reactions.
* In a forum, editing, voting or reacting on an older post from the list works, keeps its title and persona and shows its vote count, and a failed reaction says so. An edit or search started in one forum no longer carries over to another, and reply previews load when a thread or room is opened from a link to a message.
* Forwarding encrypted media to an unencrypted room now sends an unencrypted copy instead of the encrypted file and its key.
* Forwarded messages from public rooms now carry the room's name and avatar, and a forward from a room you are not in shows the name it carries.
* A group chat without its own picture shows up to three of its people in the room list, the most recent speaker first, as it did in the previous Sable.
* Sable wakes less while idle or in the background: it no longer scans every joined room for call invitations each second, fetches TURN servers for search sharing every minute, checks the search index size, wakes every 30 seconds with the search crawler off, probes the server while the system reports a working network, wakes its sync watchers while paused or restarts the send queue while the account is locked or paused. Search indexing saves its progress in batches instead of after every room.
* An emote or sticker pack still shows when one of its images is malformed.
* Chinese and Japanese input methods no longer freeze the keyboard, and confirming a suggestion with Enter no longer submits a field or search or moves a list selection.
* In-app notifications show custom emotes instead of their shortcodes.
* An autoplaying GIF that arrives while the window is inactive stays paused until the window is active again, when pausing animations while inactive is on.
* Added tooltips showing where matrix links lead.
* The public room directory, space lobbies and people search still load when the server returns a room or user with an invalid address.
* Past messages shared with an invite are no longer lost when the room shows up as joined before the join request finishes.
* Accepting an invite joins through the servers in the room, so old rooms whose creator left can be joined from Continuwuity.
* Inviting someone to an encrypted room no longer fails when the room’s past messages can’t be shared with them. The invite goes out, and the dialog and /invite say when the history didn’t.
* On iOS, with One alert per room on, a room alerts again once you have read it, instead of staying silent for five minutes after its last alert. Mentions and direct messages are no longer silenced by it.
* iOS notification badges count new messages while the app is closed the way the app does, following the badge settings, and drop rooms as soon as they are read elsewhere.
* Fix the adaptive Enter key sending from the iOS on-screen keyboard while iOS has the page scrolled up for the keyboard.
* On iOS, Sable no longer crashes when it is closed while the keyboard is open.
* iOS and Android notifications show the sender's avatar resolved with the message, so bridged senders keep theirs.
* iOS notifications for accounts other than the active one now show their message text instead of a generic alert.
* Sable on iOS no longer crashes after going to the background since the message search moved to SQLite.
* The Navigate list and the unread room shortcuts follow the room list's unread dots.
* Alt+Arrow room switching now opens rooms in the section the room list shows: it keeps Home selected, keeps a direct message filed under a space inside that space, and no longer jumps elsewhere from Inbox, Search or Settings.
* A new join request now appears in the inbox and room settings Requests lists as soon as it arrives.
* Galleries are laid out as in Sable legacy again: three images show one tall beside two stacked, and larger ones fill square grids instead of leaving a gap.
* Backgrounding on iOS with no signed-in account closes the stores of a sign-in in progress, logging out no longer waits on a slow server with sync running, and refreshed login tokens that failed to save are saved again.
* Screen readers announce the site name and description of a link preview, not only its title.
* Added loading indicators for link preview generation status.
* The Linux packages depend on libpulse, so calls can list and use microphones and speakers. The RPM package installs on openSUSE, where it is named libpulse0.
* On Linux, hardware video encoding is off unless you turn it on. It was switched on after the first launch, which could leave viewers of a screen share with a black picture.
* On Linux, the tray icon appears when Sable starts at login before the desktop's tray is ready.
* Fix the "browser is blocking your local network" banner appearing when the homeserver drops a single sync request, for example while rate limiting. The banner text can now be selected.
* On Android, Sable no longer shows the local network permission prompt by itself when it loses its connection. A banner explains why it would help and asks first.
* The login screen shows the colours and corner radius of a homeserver's theme once the server is picked. The full theme still applies after signing in.
* Long presses open after half a second instead of 0.6 s, and Android no longer buzzes twice for one.
* On macOS, closing the window hides Sable instead of destroying the window, so the Dock badge keeps counting. Quit with Cmd+Q.
* Fix marking a room as read leaving its unread count in place when the server already had the read receipt.
* Every copy link menu offers a matrix: URI link.
* Matrix 2.0 calls work with current Element Call. Older Sable and Element Call versions can't see or hear you in Matrix 2.0 calls that this version starts.
* The text sent with an image or gallery now stays visible when media is set not to load automatically; only the media waits for you to show it.
* The media viewer opens the GIF or video without controls you clicked instead of another image, shows a sticker's original image instead of a cached thumbnail when opening or downloading it, and hides its arrows with the rest of the controls.
* Fix unread mentions and the jump to mention button disappearing after reading part of a room on Continuwuity.
* Clicking another button while a menu is open now acts on that button straight away. Before, the first click only closed the menu, so the pinned messages list and other header buttons sometimes seemed not to respond.
* Fix a `||spoiler||` that spans a blank line being sent as plain text with the bars visible.
* Notifications, including direct chat notifications and quick replies from an Android notification, show the name and avatar of the per-message profile a message was sent with.
* Signing in again on the web no longer fails with "redirect_uri is not allowed" for accounts added before October.
* Signing in again replaces the earlier saved copy of the same account and signs its earlier device out on the server, so its notifications no longer fail to switch accounts.
* The call output volume and the volume of a participant or shared screen can be set to any percentage instead of steps of 5%.
* The people suggestions in Find or join, the invite dialog and room creation can be moved through with the arrow keys and picked with Enter.
* Bare URLs get link previews when “Format text as you type” is off.
* Images in Bluesky, Mastodon and other post previews open in the media viewer instead of the post's page.
* Sending in an encrypted room no longer waits on setting up its encryption keys, which now happens while you type.
* Custom emotes show as images in thread summaries and in room list, reply and inbox previews, inline with the text and without stray colons. They follow the media preview level set for the room and show as text when media previews are hidden.
* Link previews in private rooms no longer wait about ten seconds per link when the preview service cannot verify your homeserver, and a preview session is no longer shared between accounts.
* Direct chats you filed privately in a space are no longer published to it when you manage the space or upgrade the chat.
* Profiles now list every pronoun instead of hiding some behind a +N pill.
* QR login no longer drops its last progress steps before it finishes.
* The message menu shows your recently used reactions straight away instead of flashing the default ones first.
* Reaction emoji are no longer cut off on the left at some zoom levels, such as 110%.
* Custom emoji reactions can now be shown with a Show images button when media is set not to load automatically, like custom emoji in messages.
* The reactions dialog no longer switches to a different reaction when an earlier one is removed while it is open.
* Messages with read receipts no longer flicker between two line wraps. A receipt sits beside a long code block, and goes on its own line when it does not fit on the last line.
* Opening the attach sheet on a phone no longer asks for photo access. The recent photos row explains what it is for and asks only when you choose to turn it on, and it says so when it shows only the photos you allowed.
* Banning or removing a member with message removal reports the error when the server cannot be read, instead of redacting twice.
* A reply to an edited message now quotes the edited text even when that message is further up than the loaded timeline. Before, the reply line showed the text from before the edit.
* Fix the room list and unread badges of the previous login showing up after signing in again on an iPhone or iPad restored from a backup.
* Room mentions, copied room links, forwarded messages and bookmarks name a server to join through, so their links also work for people who are not in the room.
* The room list now reports a failure to load instead of staying empty, and timelines recover after missed updates.
* The room list no longer crashes when rooms disappear while it is scrolling or closing.
* A room you just joined or left no longer briefly flips back because of an out of date room list check.
* Room rules settings no longer crash when you leave them while the rules are still loading.
* Upgrading a room keeps it in the spaces it was listed in, even on homeservers that do not carry space links over, and no longer sometimes moves it into a space you cannot manage.
* Calls still find the homeserver's call servers when it lists one that is misconfigured.
* Right-to-left languages: the settings dialog is no longer cut off, the picture crop dialog is centred, sign-in and setup cards stay on screen, read receipts no longer cover messages, the mouse wheel scrolls the composer formatting bar, and swiping to reply or back through settings pages and threads goes the mirrored way without also opening the room list.
* An account whose saved sign-in can no longer be found or opened asks you to sign in again on the same device, instead of failing every time Sable opens.
* Search results highlight exactly the words the search matched, including misspellings.
* When copying the search index is paused while offline or on a metered connection, the alert and the search settings now say why instead of offering a retry that does nothing or pointing to a setting this device does not have.
* The filter suggestions on the empty search page are no longer oversized on touch screens.
* Search suggestions no longer break when the highlighted suggestion disappears, such as after leaving a room.
* Chinese, Japanese, Thai, Lao, Myanmar and Khmer search uses the system's word segmentation instead of a downloaded dictionary, which is deleted. A word now only matches where its characters appear together and in order, also inside a longer run of text. Japanese search no longer joins the words around a particle, so 日本語で検索 finds 検索, no longer matches a voiced kana for an unvoiced one, and highlights matches inside unspaced sentences. Searching a room on the homeserver finds edited messages the same way the local search does.
* Closing settings opened over a thread closes settings, not the thread behind it.
* Accessibility, Language & region, Sidebar and Search are now their own settings pages, and sound volumes moved into Notifications.
* The phone emoji and sticker sheet grows in place when swiped up and no longer slides up when scrolling past the end of the grid.
* The sidebar buttons below the rooms list are no longer hidden behind the Android navigation bar on tablets.
* Switching accounts no longer gets stuck, says so when it fails, stops the previous account's requests right away and keeps your search crawl settings. Signing out no longer signs other saved accounts out, fails when another saved account lost its login, or leaves an account half removed, and an account whose files cannot be deleted stays listed so removing it can be retried. A key backup download no longer shows as running forever after a switch.
* The add to space dialog and the space lobby header now show the icon you set for a space on this device.
* The space rail's scrollbar is drawn over its edge on every platform, so it no longer pushes the spaces aside.
* A room created in a space names that space as its canonical parent.
* Stop deleting emoji history and counts saved by other apps, and keep picks made offline or just before the app closes. Frequently used emoji and stickers are ranked by how often you used them over the last 30 days, and sticker history is kept per account.
* Turning off Spell check now stops the underlines in every text field, such as your display name, pronouns and status, not only in the composer.
* Scheduled sticky events reach servers on the stable delayed events API with their sticky duration.
* The spoiler, crop, options and remove buttons under an attached image no longer break their labels apart on narrow phones.
* Name colours in membership and state lines stay readable instead of fading with the rest of the line.
* A swipe that starts towards the room list no longer replies to a message when it turns back the other way.
* Fix sync staying stuck until the app was restarted after a short network drop, most often on Android. The offline banner now has a Retry button.
* A thread shows its correct reply count after you open it instead of 0, and reacting to its latest message no longer leaves it marked as unread.
* Opening a link to a forum post or a thread's first message keeps you in the thread, so you can react to it and its replies.
* Pressing a message or forum thread on a touch screen no longer flashes the desktop action buttons.
* A tweet link ending in a language code, such as `/en`, shows the translated text with a "Translated from" line under it.
* TypeScript files are no longer sent as videos.
* The unread messages banner now floats over the timeline, so it no longer pushes messages up or down when you scroll past the unread marker, and it is no longer see-through when a theme uses a translucent banner colour.
* Emoji use an updated Twemoji font.
* The emoji and sticker settings page no longer lags with packs of hundreds of images.
* Widgets now see their saved room state when they are reopened or when you come back to the room, instead of starting empty.

* Math now works in the same message as a colour or time function, and survives switching the composer between rich and plain text.

## 26.11.4 (2026-11-19)

### Features

* Bot command forms show multi-line fields where the bot asks for them, and fill in your OS, browser, Sable version and homeserver when a bot asks for that information. You can edit or clear what was filled in.

### Fixes

* An account you add no longer starts with the status message and presence of your other accounts.
* Sticker messages in the bubble timeline layout now get a bubble that fits the sticker on narrow screens instead of spanning the full width.
* An expanded composer keeps its collapse button while empty and collapses when a message is sent.
* `/converttodm` gives a chat with more than two members, such as a bridged direct message, your direct message alert level, unless the chat already has its own.
* Messages with an unknown message type, such as Element's confetti and hearts effects, now show their text instead of being dropped from the timeline.
* Starting a chat with a user that does not exist shows an error instead of creating an empty room.
* Show the local network notice in Firefox when a homeserver on your local network keeps dropping the connection, with the about:config setting that fixes it.
* GIFs and videos without controls or audio can be opened in the media viewer to view them fullscreen.
* The mobile conversations button opens Home when all rooms are shown in the sidebar.
* Tapping a notification opens its room instead of failing to switch accounts when a signed-out copy of the same account is saved.
* Pasting a matrix: link over selected text in the composer now makes the selection the link label, like other links.
* The pinned messages menu no longer gets stuck loading when a pin changes while it is open, and switching rooms with it open shows only the new room's pins.
* Starting a chat from someone's profile card opens the chat in Firefox instead of staying on the current room.
* Profiles that failed to load while offline load again once the connection returns.
* Clicking your own reaction in a room where you cannot remove it no longer makes it flicker away and come back.
* Long room names and addresses in the forward, add-existing and protect-rooms dialogs stay inside the dialog instead of overflowing to the right.
* Stop search results from dimming and showing "Searching…" every second while older history is indexed.
* Style adjustments to the room side panels and members panel.
* The space sidebar now shows a scrollbar when its spaces do not fit the window height.
* Windows installer progresses automatically.

## 26.11.3 (2026-11-18)

### Features

* Self-hosted deployments can set separate light and dark branding themes with `branding.lightThemeUrl` and `branding.darkThemeUrl`.
* Share the screen in VP8 at 1080p by default.

### Fixes

* Keep the Android keyboard open while scrolling the timeline.
* Android notifications no longer vanish right after arriving while Sable is in the background, or each time notification settings are re-applied with message previews hidden. Notifications read on another device are now cleared from your read receipt, which also stops Synapse servers from clearing every other room's notification when a push arrives.
* Voice messages and audio files keep playing on Android and iOS when Sable goes to the background or the screen turns off, with play and pause on the lock screen and in the notification shade.
* Show banners at a fixed height again, with a setting to match the image shape.
* Let the call video use the space of hidden controls.
* Add a copy matrix link button beside the external link in the message menu.
* Suggest people as you type in the Create Room invite field.
* On desktop, account pages such as removing a device, changing your password or approving a sign-in now open in your browser, so passkeys work there.
* Join calls on desktop when the call server is on a local or VPN network address.
* Use the British English dictionary for spell check on desktop with en-GB, en-IE and other non-US English locales.
* Emoji search also matches emoji tags, so typing "lol" finds 😂.
* Pad the sides of the Find or join sheet on phones.
* Keep the formatting toolbar on one scrolling row, with a fade on the side that has more buttons.
* Allow forwarding messages to the current chat.
* Rooms no longer stay unread after they have been read.
* Hide the link device option on homeservers that cannot sign in another device with a QR code.
* Open the integration manager without a "Terms not signed" error after accepting its terms.
* Invites in the inbox no longer show a wrong received date.
* Keep the Android keyboard open when cancelling a reply, removing an attachment or cancelling an inline edit.
* Keep the phone screen on during a call on Android and iOS.
* Download and favourite GIFs that are posted as links from the message menu.
* Show names in the read receipt and reaction lists in the same colour as in the timeline.
* Stop the room member settings scrolling sideways on phones.
* The mobile bottom bar highlights the account tab instead of the alerts button on the profile page.
* MSC links set to always now also link a reference ending the message. MSC references in received messages are no longer linked unless the sender linked them.
* Sable no longer adds push rules for every direct chat on its own. Rules it added this way are removed on the next launch, unless you changed them. Bridged direct chats follow the Other rooms default again, and you can set their alerts from the chat menu.
* Fix OAuth sessions showing as "Sable on Linux on Unknown device".
* Installed web apps show the system title bar again, so the window can be moved and its buttons no longer cover Sable.
* Offer QR sign-in right away instead of waiting for the account provider check.
* Keep read receipts beside a message clear of its encryption warning.
* Custom emotes now show as images in the reply line instead of their shortcodes.
* Stop the room list jumping back when scrolled quickly after tapping a room.
* Fix screen sharing with audio failing to connect in desktop calls.
* Screen readers no longer announce decorative icons in room icons, comboboxes and icon tooltips, and a profile's bio is announced separately from the profile card.
* Accept a mention pill again in commands that take a user.
* Keep the Cancel button beside an upload at its full width.
* Draw an even waveform for voice messages from other apps such as Element X.
* Let widgets ask for access to a local network address.

## 26.11.2 (2026-11-16)

### Features

* The profile card menu shows the raw profile JSON and the room member event.

### Fixes

* On Android 17, Sable asks for local network access when a signed-in session or a call can't reach a server on your home network.
* `/converttodm @user` keeps the chat named after that person, in the room list and in notifications, even when more people are in the room.
* Building the search index no longer asks your other devices for every message key it is missing. Each request made all of them send keys back, which used a lot of battery on every device signed in to the account.
* The emoji picker no longer opens with every emoji row empty.
* Images picked for an emote pack now wait in the editor so you can set each shortcode, and upload only when you save. Resetting or discarding them uploads nothing.
* Search indexing, search sharing and the inbox no longer wake the app every few seconds while it is in the background, which drained the battery on Android.
* Android and iOS notifications use the room's name as shown in the app instead of the one the server sends.
* The room list shown at launch is now saved when the app goes to the background and at most once a minute, instead of a second after every change. On large accounts that rewrote about a megabyte many times a minute while the app was open.

## 26.11.1 (2026-11-16)

### Features

* Calls settings now have a microphone volume slider to make yourself louder or quieter, from 0 to 200%. It applies right away during a call and to the microphone test.

### Fixes

* Exporting debug logs, settings, persona backups, emote packs, room keys or room data on Android and iOS now confirms the file was saved, as media downloads already did. On Android the file lands in Downloads with no dialog, so before the button seemed to do nothing.
* The speaking indicator in calls now lights up as soon as someone talks instead of a couple of seconds later.
* A direct chat that has grown past two people is now named and notified as a group instead of after one member.
* On iOS the message list no longer stays cut off halfway after the keyboard closes.
* Mentions now link with matrix: URIs so other clients show them as pills, and room mentions name at most three servers.
* In-app mention notifications no longer look see-through with themes that use a translucent accent colour.
* Saving room rules no longer locks Room Settings behind your own acceptance prompt, and the Rules page no longer shows unsaved changes when opened. Updated rules have a View button in the timeline, and rooms in a space follow its rules.
* Room settings no longer stop responding after leaving the Rules section before it finished loading.
* Opening a link to a user from a room now shows their card centred with the avatar above the name, instead of a narrow column with the avatar stuck to the side.

## 26.11.0 (2026-11-15)

### Features

* On mobile, the back button in a room shows how many notifications are waiting in your other rooms.
* Calls have a "Report a problem" action, on the failed call screen and in the call controls, that adds scrubbed call diagnostics to the bug report.
* You can now change your account password from the account settings.
* The insert sheet on iOS and Android shows your recent photos and videos, so one tap adds them to the message.
* Hovering or tapping a custom emote shows its description under the shortcode when the sender gave one.
* Forums get a search bar, a New thread button, a sort menu, a list or gallery view, and compact thread cards with a thumbnail.
* You can now crop a picture before using it as an avatar or banner, and crop images attached in the composer.
* Mentions and direct messages that arrive while the app is open show as a banner instead of a system alert. Tap it to open the room, reply from it, or swipe it away. On by default on mobile; a setting under Notifications turns it on elsewhere.
* Moderators can view the content of a deleted message when their homeserver supports MSC2815. Banning or kicking someone can also delete their messages (MSC4293), and messages from members removed that way show as deleted.
* Typing an MSC reference like MSC4444 offers to link it to msc.sable.moe once, always, or never, and MSC references in messages you read now link there too.
* Policy list rooms in spaces now show an appropriate default icon if none is set.
* Android and iOS notifications for a message sent as a profile now show the profile's name and picture, and no longer repeat its name at the start of the text.
* Rooms and spaces can now have rules (MSC4534). Admins set them in the room settings and can require members to accept them before taking part.
* Short, small videos without sound, like the MP4 GIFs from Giphy or Telegram, are sent as GIFs that autoplay and loop. The composer shows which way a staged video will go, and you can choose GIF or video yourself.
* A room with unread mentions shows a button that jumps to the next one, also on Alt+M, and after following a reply a Back button or Alt+B returns you to the message you came from. Clicking an invalid event gives an option to return to the most recent position in the timeline.
* Show Persian and Arabic text in Vazirmatn.

### Fixes

* Settings saved to your account (bookmarks, ignored users, emoji packs, profiles, presence sharing and others) are no longer overwritten when the copy on the server could not be read. Subscribing to or leaving an emoji pack also fails in that case, preserving subscriptions made on your other devices.
* With the Enter key set to adaptive, Enter now sends from a physical keyboard connected to an iPhone, an iPad or a touch browser, and still starts a new line from the on-screen keyboard. The Android app is unchanged.
* Accepting a call from the Android lock screen now asks you to unlock and then answers, without asking again inside the app.
* On Android, choosing Automatic or Native push after having used the built-in WebSocket transport now switches back to native push when it is available, so background notifications arrive again. The F-Droid build can also use Native (FCM) push on devices with microG or Google Play services. The notification troubleshooter warns when the built-in connection is selected on a phone where native push works and explains how to switch.
* On Android, a group conversation shortcut no longer takes the picture of whoever wrote last.
* On Android, the keyboard no longer covers the composer after the system reclaims the web renderer. Sable restarts instead of reloading the page in place.
* Screen shares on Android show the whole screen, letterboxed to fit the tile, instead of being cropped.
* GIF, WebP, PNG and AVIF images count as animated only when they have more than one frame: animated ones can be saved to your GIFs, and still ones no longer get a play button.
* Links to other apps, such as `discord://` or `magnet:`, are now clickable and open after you confirm them.
* In the bubble layout your own messages drop your avatar and name and keep only the time, your media and captions sit on the right, read receipts line up at the end of the timeline, consecutive bubbles sit closer together and replies no longer add a sideways scrollbar.
* Keep a participant's camera from covering the call controls on narrow phones.
* When a call server on your local network is blocked by the browser, Sable asks for local network access and says so if it is refused, instead of a generic "Could not connect to the call." Calls no longer hang on "securing" when another participant's call server is unreachable.
* A call member whose device is unknown no longer triggers a device query to the homeserver on every call refresh.
* A notification from a direct chat that has no picture of its own now shows the other person's picture as the conversation picture.
* The global microphone shortcuts warning in calls can now be dismissed.
* Share only app playback on Linux system audio, so the EasyEffects microphone no longer leaks into a screen share (#1447).
* YouTube, DeArrow and TikTok embeds and the GIF picker load through Sable's preview service, so those sites no longer see your device until you press play. Link previews in encrypted and private rooms are loaded by the app through Sable's relay, so the preview service no longer sees the full link.
* The emoji picker on phones opens at its full height again instead of showing a single row.
* The emoji and sticker name shown at the bottom of the picker now uses your chosen font.
* Fix others seeing a black camera or screen share in encrypted calls when the video codec is AV1. Those calls now use H.264 and tell you so.
* Flatpak browsers like Firefox and Chrome now show up in the app audio picker when Sable runs as a Flatpak.
* Flatpak installs only announce an update once it can be installed from Flathub or the nightly Flatpak repo. Gentoo and Nix installs no longer announce a release their repository may not carry yet.
* Keep sending messages after a room rejects an image with M_FORBIDDEN.
* Forum rooms now load older threads on their own as you scroll to the end of the list, replacing the "Load older threads" button that sometimes appeared to do nothing. You can vote on a forum thread straight from the thread list.
* Opening a notification from a forum room now shows the forum with that thread open, instead of a flat list of replies with no topics. Links to forum posts and replies also open in the forum thread view.
* Deleted forum posts no longer remain in the thread list, and deleted replies no longer appear in thread previews. A thread no longer keeps showing a deleted reply as its latest message in the room timeline.
* HEIC images now display in the desktop app, which could only show them on iOS before.
* The notifications view no longer reloads its list every time a room receives a message.
* Fix thread replies reappearing as unread in the inbox after their room was marked as read. Reading a room also clears notifications from hidden events like call memberships.
* Open the composer insert menu on release instead of on touch down (#1905).
* Custom emoji now slant when italicized, including in the rich text composer.
* Jump to room closes after you pick a room instead of needing a second Enter.
* Tapping the timeline after closing the keyboard no longer opens it again.
* Fix location links freezing the app on Android.
* Typing an account provider on the sign-in screen no longer closes the keyboard on Android, and the provider is only checked once what you typed looks like a server name. Tab moves from the server field to the username and password, also while the server is being checked.
* The jump to next mention button no longer shows for a mention that is already on screen.
* Stop the open room flashing over the room list when switching bottom tabs on phones.
* A direct chat that has its own room name keeps that name instead of showing the nickname you gave the other person.
* The iOS and Android apps can no longer be pinch zoomed, so the iPad app stops coming back from the background zoomed into a corner.
* When two people in a room share a display name, their notifications add the user ID so you can tell who wrote.
* Shortcuts that use Option with a letter, like Option+N for the next unread room, now work on macOS.
* A dialog that is still closing can no longer sit on top of a newer one and swallow its clicks. A dialog no longer closes itself when it opens right after another one was dismissed.
* Each signed-in account now keeps its own settings and custom themes, so changing them on one account no longer changes them on another or overwrites the other account's synced settings. Settings that stay on the device are still shared.
* Clicking the persona bio or banner no longer adds bold markers or removes the banner.
* Setting a status message no longer fails on homeservers without revised presence, such as Synapse.
* The "Search profiles" text in the composer profile menu no longer runs under the magnifier icon.
* The Meowlnir protected rooms picker searches your rooms and shows their avatar and space, and can protect several rooms at once.
* A quick reply sent as a profile no longer shows its shorthand in the Android notification.
* Clearing the local cache no longer fails with "Access is denied" on Windows.
* Opening a room list with hundreds of rooms no longer freezes the app, because only the rooms near the visible part of the list are drawn.
* A room that fails to open now shows the retry button after 30 seconds instead of staying blank, and one slow room no longer holds up opening the others.
* Room settings no longer scroll sideways on iPhone and iPad.
* Dropdowns now show their selected "Server default" or "None" option instead of looking empty, and room versions are listed from newest to oldest.
* Arabic mirrors the whole app from right to left. Read receipts no longer cover right-to-left messages, and the composer and text fields follow the direction of what you type.
* The Nix flake's `sable-desktop` output now builds on macOS.
* Fix still appearing in a call you left while sharing your screen.
* Android accounts saved by Sable 2.3.8 no longer fail to restore after an update with "saved login tokens could not be opened". A login whose key is gone for good now asks you to sign in again.
* The search index transfer alert only shows up when another device takes part in the copy, and names that device.
* Screen readers now follow the device confirmation step: focus moves to the heading when the step changes, waiting for the other device is announced, and the show password button no longer reads as both "hide" and "pressed".
* A very tall picture keeps a usable width in the timeline instead of shrinking to a sliver. The spoiler cover on very small images shrinks to fit instead of getting cut off.
* Opening a link that starts a chat with someone asks once, instead of asking again each time the prompt is dismissed.
* Approving a device no longer reports success when this device could not sign it, and says to enter your recovery key here first.
* See who is in a voice room before joining. Choose where participant avatars appear in the sidebar, with both displays enabled by default.
* YouTube embeds no longer make the chat wider than a narrow screen when the video has a long title.

### Notes

* Releases now use calendar versioning.

## 2.3.9 (2026-11-13)

### Features

* The alert list opens as a drawer on desktop and a bottom sheet on mobile, and shows the progress of a search index transfer from another device.
* Bridge badges can be hidden in appearance settings or moved onto a bridged space, and space admins can hide them on their rooms for every member.
* Bridged rooms get a Bridges tab in their settings listing each bridge, its network, the bridged chat with a link to it, the bridge bot and who set it up.
* Bridged rooms show their network on their room-list avatar when the bridge requests it, falling back to the network picture when no service icon is set.
* Collapse every open space folder at once from the space bar's right-click menu or a folder's menu.
* The blocked users list in settings stays collapsed until you open it, so blocked names are not shown when you scroll past.
* Themes can read the composer height from the `--composer-height` CSS variable on the room view, for example to pad a timeline drawn behind a translucent composer.
* Core failures and error codes show their causes, location, homeserver response and command in the console and reach Sentry grouped by location, and Electron respects the core console log level setting.
* Desktop notifications show the room picture, or the sender in a direct message, instead of the app icon.
* Hear yourself while testing your microphone in call settings, through the selected output and with your voice filters applied.
* A new setting, off by default, jumps to your message when you send while reading older messages.
* On desktop, closing a side panel or pressing Escape returns to the member list.
* Meowlnir management room moderators can ban someone from their profile or messages in protected rooms, without first opening the management room on that device.
* Meowlnir management rooms get a Moderation tab to choose protected rooms, ban lists and automatic protections, and view, add or remove rules that ban, take down, mute or exempt users, rooms and servers.
* Homeservers with revised presence (MSC4532) get a Busy state, a presence and status message shared across all your devices, and Busy shows up on its own while you're in a call.
* PMP bios use the same editor as your main profile, with rich text formatting or Markdown when the rich text composer is off.
* Android quick replies use your profile shorthands and the profile remembered for the room.
* GIFs from the GIF picker can be uploaded to your homeserver, so they display when it has federation disabled.
* The room header shows an open or closed encryption lock beside search, and room settings show a Not encrypted badge to members who cannot enable encryption.
* The forward picker and room autocomplete show the space each room belongs to, so rooms with the same name can be told apart.
* Animated WebP, APNG and AVIF images can be saved to your GIFs, like GIFs.
* Synced settings and scheduled messages are encrypted before upload once recovery is set up, like synced drafts.
* On homeservers that support selective presence (MSC4495), you choose who sees your online status: people on your homeserver, specific people, rooms that allow it, and blocked servers. Rooms can suggest or forbid sharing, and suggesting rooms and DMs ask you once whether to share.
* You can log out from the setup steps after signing in, for example after signing into the wrong account.
* Long pressing a link in a message offers to copy or share it, and right clicking one offers to share it where sharing is available.
* Show the latest message under room names in the sidebar, for direct messages, rooms or both.
* Hovering a room in the sidebar shows its published address.
* Give a space folder its own icon, or give any space in the bar an icon only you see. Personal space icons use MSC3015.
* Spaces show a speaker mark when someone is in a voice channel, even when you are not in the call, and call participants are listed by name in the room list.
* Emoji and custom emotes picked in the composer now count toward frequently used and sync across devices with reactions. Entries written by other apps are kept instead of being removed.
* Videos show their file size before you play them, like images and files already do.
* Press Ctrl+C or Cmd+C in the media viewer to copy the open image.
* The web app can open `matrix:` links. Turn it on from Timeline settings, or install Sable as an app in a Chromium browser.
* `/.well-known/sable` accepts most settings in `settingsDefaults` and `settingsLocked`, such as `hour24Clock`.

### Fixes

* On Android 17, Sable asks for local network access so it can reach a homeserver on your home network.
* On Android, Sable reloads its page when the system reclaims or crashes the web renderer, instead of the whole app closing.
* Android no longer fails to restore the session after upgrading to 2.3.8.
* On Android, turning off background noise filtering now also skips the phone's own microphone processing in calls, starting from the next call.
* Pausing animated emoji, stickers and avatars no longer stalls the app when the window loses focus.
* Underscores and asterisks in a pasted web address no longer turn part of it into italics.
* Edited messages no longer show their old text after the app catches up on a room it missed messages in.
* Calls keep retrying another participant's call server when it can't be reached, and say so instead of staying silent.
* Sharing to Sable while it is closed keeps what you shared and opens the share sheet, and reopening Sable on Android from a share, notification or link no longer freezes the screen.
* The create room shortcut makes the room inside the open space, like the button.
* A digit or symbol next to an emoji no longer makes the whole message large.
* Bot command forms keep what you typed across room switches, and visiting a room you cannot write in no longer deletes the next room's draft.
* The emoji board no longer freezes the app when searching or opening it at some browser zoom levels.
* A fully typed emoji shortcode is suggested first, ahead of emoji you use more often.
* A send that fails after you switch rooms goes back to the room it was for.
* Switching accounts no longer waits for the previous account's search index to save, and switching accounts or logging out no longer hangs during search history transfers or while opening a room.
* Allow Flatpak builds to detect screen readers through the accessibility bus.
* Adding a room address on another server now explains that only addresses on your own server can be added, instead of failing with a generic error.
* The formatting toolbar slides open and closed like the reply bar above the composer.
* Get reply to reactions to work even with hidden events toggle disabled
* Tenor and GIPHY link previews loop without sound or controls, and GIF preview images play in full and follow the GIF autoplay setting.
* The deafen shortcut now works while the desktop app is in the background.
* Offer a download for HEVC videos the device can't decode.
* App sounds no longer interrupt native iOS call audio, connected calls report microphone failures, and mobile apps no longer fall back to browser behavior when the platform cannot be read.
* Crash reporting works on iOS, Android reports problems from startup, mobile reports identify the platform and device, failed operations are searchable, and room IDs without server names are removed from reports.
* Notifications on iOS show the message again on accounts with a lot of synced account data, where each one fell back to "New message".
* One tap opens a room on iPad and other touch devices with a stylus or trackpad.
* A message you jump to shows the hover highlight again once its flash fades.
* The address drops a jumped-to message once you scroll back to the latest one, so a reload opens the room at the bottom.
* On phones, sending a reply keeps the keyboard open and the insert button opens with one tap while typing, while tapping the timeline or a message on Android no longer closes the keyboard.
* Klipy links show their GIF, sticker or clip with client-side previews instead of a Cloudflare page, and square GIF previews fill the card instead of shrinking to a thumbnail.
* The room list opens faster and no longer freezes the app for seconds when it changes in accounts with many rooms.
* Link previews and their images identify as Sable instead of a social media crawler, so sites that block crawlers serve the real content.
* The desktop and mobile apps ask the embed service for link previews instead of opening each linked page themselves, so the sites you see previews of no longer learn your address.
* Hardware video encoding is off by default on Linux, where some AMD GPUs sent no video in calls. You can turn it back on in settings.
* Mark as unread from here now shows the unread count in the timeline bar.
* Messages mixing right-to-left and left-to-right text are aligned correctly.
* On phones, swiping to the room list keeps the room open behind it, closing a thread no longer opens the list, and swiping down on an expanded sheet collapses it before dismissing.
* On phones, switching between the bottom tabs no longer piles up history, so Back from a tab returns to the room list you left.
* The mobile apps show a "not responding" notice when the core stops answering, and sync that cannot start or stop for over a minute is included in error reports.
* Opening a notification marks its room read once the newest message is visible, and Mark all as read clears counts left by edits, with affected rooms listed in the inbox.
* The room notifications panel shows its loading placeholder inside the list instead of over its header.
* Quoted reply text and profile name fallbacks no longer trigger keyword or name notifications.
* Signing in again no longer fails with "The supplied device was created by a different client" after the app had to register with the account provider again.
* The offline device setting now asks for your recovery key when it needs it, so the offline device can be created on a session that was verified another way.
* Exporting an emoji or sticker pack now confirms that the file was saved.
* Online status, status messages, read receipts, typing, homeserver link previews and server search settings are kept per account instead of carrying over when you switch accounts.
* Updating a PluralKit import now keeps the profile data that PluralKit does not provide.
* PMP shorthands without alternate avatars removes a prior alternate avatar selection
* Post link previews show large photos, and videos in Bluesky, fediverse and X previews keep their poster after sending and play when pressed.
* Rooms and settings load right away when the app is opened while a notification is still being decrypted, instead of waiting several seconds for sync to start.
* Signing in again no longer fails forever when the server refuses the saved device. The next attempt signs in as a new device.
* The read receipts dialog no longer shows two scrollbars, including in short windows.
* The app reconnects after switching between Wi-Fi and mobile data instead of staying stuck on the old network.
* Update Svelte, SvelteKit, Electron, localization, editor, PDF rendering and media dependencies.
* Avatars and space icons no longer stay blank after the app comes back from the background or until the media cache is cleared.
* Jumping to a message from a permalink or unread context no longer scrolls back to the bottom, thread replies load the room timeline only once, and jumps near the bottom keep following new messages.
* Sync resumes after background notifications, failed iOS storage opens are retried, slow networks no longer delay pausing sync, and reloaded pages stop their old timelines.
* On iOS, actions taken while the app resumes wait for its data, and messages no longer stay on "Waiting for this message" after a background notification.
* Room links, search results, command palette picks, notifications and calls open a room in the space highest in your sidebar.
* Sound volumes are kept after restarting.
* Leaving or forgetting a room no longer reloads every other room, and reactions on a thread root show in the thread.
* Search prefers the username you typed over a matching display name, and room searches find the named room rather than another with a similar address.
* On the web and desktop, search history copies and the search crawler now pause on metered or offline connections when "unmetered only" is on, and a copy picks up again as soon as the connection or window comes back.
* Message search now lists the newest messages first by default.
* Search results, bookmarks and notification previews no longer show "Waiting for this message" while a new device is still fetching message keys.
* Search history transfers use binary data and only copy from devices with more history, skipping devices on incompatible older versions until they update.
* The search shortcut opens the search panel beside the open room instead of the full search page.
* Starting a direct chat with yourself works on servers using room version 12.
* The Ctrl+, shortcut now opens settings over the current chat on desktop instead of jumping to the home screen.
* Two open tabs or devices on different versions no longer overwrite each other's synced settings in a loop, and an older version no longer wipes settings it does not know about.
* Profile cards show the time in the language's usual clock format, Alt-click on settings links works again, and the send button no longer grows while held when reduced motion is on.
* Profile banners from phones upload the right way up, copy buttons reset their label and say when copying fails, search fields share one look with a label for screen readers, and empty lists in developer settings use the muted text style.
* Desktop side panels and threads keep their full width, switching panels replaces them without squeezing both in, and the room header stays full width so its buttons do not move.
* Message actions appear on hover in narrow windows, and tapping a message on a phone no longer shows buttons that disappear before they can be pressed.
* Translation keys no longer replace the interface text while developer tools are turned off.
* On Android, UnifiedPush through a Matrix gateway only sends event ids, so the push server no longer sees message content and a forged push cannot show made-up text.
* Android UnifiedPush notifications keep one subscription per account and register with distributors that require VAPID, the push troubleshooter reaches distributors again, and gateway settings explain that ntfy needs no gateway address.
* Verifying this session from a device that does not sign it, such as FluffyChat without its recovery key unlocked, now reports a failure instead of a success that leaves the session unverified.
* Linux desktop builds only ship the screen audio library for their own architecture.
* Stop web notifications from showing twice while the tab is open but not focused.
* The web app now shows its version number instead of a commit hash, and its error reports are filed under the same version as the desktop and mobile apps.
* Widgets and integration managers can show alert and confirm dialogs.

### Documentation

* Self-hosting docs now list every setting accepted by `settingsDefaults` and `settingsLocked`, with JSON schemas for `config.json` and `/.well-known/sable`.

## 2.3.8 (2026-11-08)

### Features

* A setting hides the grey security shield on messages. Red warnings stay visible.
* The desktop and mobile apps now load link previews themselves with client-side embeds on, instead of going through the embed service.
* Links to posts preview as posts, with the author, text, images and videos, the quoted post, counts and content warnings. This covers X, Bluesky, the fediverse, Tumblr, Reddit, TikTok and any page that describes itself as a note. The separate Bluesky embed setting is gone.
* Devices copy search history from each other with a simpler protocol, once per launch when their last copy is over a week old. A device copies with one other device at a time and waits when the best one is busy. Settings update live and can reset what this device copied. Devices on older versions no longer copy with updated ones.

### Fixes

* Signing in on Android opens the browser again, and haptics, system bar colours and copying images work again.
* Android errors from native calls now say what went wrong instead of "Java exception was thrown".
* Animated avatars no longer show their still picture behind the animation on hover.
* Videos sent from iOS are now converted to H.264, so they play on Linux and other devices that can't decode HEVC.
* Opening an older Sable 2.2 install no longer signs every account out of Sable 2.3.
* Rooms removed from a space no longer come back when the space lobby is reopened.
* The session restore error screen can now sign an account in again when its saved login is lost.

## 2.3.7 (2026-11-08)

### Fixes

* On iOS, sending the app to the background no longer leaves work running against its closed databases.
* Image link previews no longer crash when they are cleared while on screen.
* If part of the app fails to download at startup, a retry screen shows instead of a broken app.
* Error reports leave out expected server, network and call failures, and carry the cause of the ones that remain.
* An open tab reloads into the new version when an update removes files it still needs, instead of failing to load.
* Leaving a room while typing clears the typing notice in that room.
* Closing pinned messages or the emoji picker right after scrolling no longer throws an error.

## 2.3.6 (2026-11-07)

### Features

* Show the unread count on the iOS app icon, keep message text off the Android lock screen, group Android conversations under one summary, and let direct messages and mentions break through Focus on iOS.

### Fixes

* Stop marking abbreviations inside words that continue with an accented letter.
* Keep the formatting toolbar on one scrollable row on phones with a stylus, instead of filling the screen.
* Stop flagging invites as offensive when a listed word is only part of a longer accented word.
* Leave Ctrl+Shift+T and the other call shortcuts to the browser when you are not in a call.
* Keep room icons in place when hovering them in the collapsed room list.
* Keep the composer formatting bar to a single row on phones (#1671).
* Open the devices dashboard in the browser instead of a sign-in popup window.
* Name an unnamed direct chat after its chosen direct partner, in the room list and notifications alike.
* Report messages that cannot be decrypted from the desktop app, as the other apps already do.
* Let the desktop window shrink to 400 pixels tall so it fits small screens such as 640x480.
* The desktop app restarts itself after being upgraded while running, instead of crashing on the next page load.
* Allow saving GIFs that were uploaded to a room, not only GIFs from search providers.
* Stop going offline and back online in a loop after declining an invite or forgetting a room.
* The share sheet on iPhone now opens at full width again instead of as a small popup in the corner.
* Sable can keep its keys in KWallet, which has no default collection.
* Emoji in messages are drawn larger, and single-emoji messages are bigger.
* Fix a crash when an image-only link preview, such as a GIF link, refreshed.
* Stop offering to install updates on rpm and deb installs, which belong to the package manager, and show that a new version is available instead.
* Shorten long text reactions everywhere they appear, and name custom emote reactions in replies and notifications instead of showing their media link.
* Avatars, space icons and images that fail to load keep retrying until the server answers, and load once sync reconnects, instead of staying blank until a restart.
* Describe join, leave and join request notifications instead of showing them as a sent message.
* On phones, swiping back after picking a room from the list now reopens the list over that room instead of reloading the previous one.
* Stop clearing a fresh notification for another room right after it appears.
* Open the notified room and message when a notification launches the app, instead of the last opened room.
* GIFs bridged from Discord and other video GIFs pause while the window is inactive when animations are set to pause.
* Personas now apply to messages sent while offline or right after startup, and recover on their own once the connection returns.
* Persona triggers work in rooms and spaces set to send as your account.
* Fall back to the older QR sign-in when the homeserver does not offer the 2025 one.
* Emoji in reactions are no longer cut off at the top.
* Show read receipts on the message before a collapsed group of join and leave events, instead of hiding them.
* Read receipts on join, leave and other event rows show on the message before them instead of disappearing.
* Reopening Sable now restores a room in the Home tab or space it was open from instead of always its first space.
* Return to where you were scrolled when switching back to a room, unless there are new unread messages to land on.
* Keep the composer in place when switching rooms on desktop.
* Cancelling the screen picker no longer shows an error or plays the screen share sound.
* Emoji shortcodes typed right after punctuation, such as +:x:, turn into emoji.
* No two shortcuts share a key by default, and Keyboard settings warns about any duplicate. Subscript moves to Ctrl+Shift+, and the markdown source toggle to Ctrl+Shift+L.
* The desktop app shows a single update alert instead of a second web update alert.
* Keep formatted spoiler text together so it reveals in one click and uses one placeholder in previews.
* Hide spoilers from the plain text of sent messages, so notifications and other clients no longer show them.
* Show a quoted message once it can be decrypted instead of keeping the encrypted placeholder.
* Scale tall GIFs, animated images and video previews down to fit instead of cropping them.
* Show the server's thread reply count when the local count is lower, such as after the cache was cleared.
* Keep receiving new messages while another of your devices is online, instead of only after a reload.
* The typing indicator now disappears as soon as the person sends their message.
* Cancelling the start chat prompt from a user link no longer brings it straight back.

## 2.3.5 (2026-11-05)

### Features

* Allow flagging per-message-profiles to be hidden from the profile picker

### Fixes

* Fix Android push notifications showing HTML for messages sent with Element's rich text editor.
* Announce play/pause state correctly and format seek timestamps for screen readers in the audio player.
* Bluesky embeds cached locally for faster load-times
* Show confirmation toasts when copying messages, links, and room IDs.
* Fix opening joined rooms from the Explore spaces sidebar when Home is disabled.
* Add accessible label to poll maximum selections input.
* Show unread count in inbox quick tool tooltips.
* Show the open room's banner above the room list when one is set, falling back to the space's banner otherwise (#1063).
* Add a close button to the keyboard shortcuts help dialog.
* Fix crash when a user status clears while displayed.

## 2.3.4 (2026-11-04)

### Fixes

* Load join requests for all rooms with one request instead of two per room.
* Profile a sample of sessions in Chromium-based browsers and the desktop app to find slow interface code.
* Read call state only for rooms that changed, instead of for every room on each sync update.
* Reload a room's member list once per burst of membership changes, and only for profile changes of its members.
* Read a room list picture only when it changes, instead of on every update.
* Open a room with one request for its permissions and power levels instead of two.
* Remove donation links and prompts from the iOS app.
* Allow native iPhone animations to use ProMotion refresh rates.
* Avoid reloading a room's cached history when search has already indexed its events.
* Decrypt messages whose keys arrived in the background when the app reopens.
* Fix RPM upgrades removing the Sable command from PATH.
* Speed up indexing and searching messages with pending edits.
* Fix search refresh, loading retries, keyboard navigation, and filter editing.
* Fix stale search results after message edits, deletions, restarts, and backup restores.
* Custom emoji and sticker packs load once per session and update live, instead of reloading every few minutes.
* Keep the FOSS Android APK reproducible.
* Report crashes in the core with the Rust function names where they happened.

## 2.3.3 (2026-11-04)

### Features

* Add push-to-talk and global microphone shortcuts on desktop.

### Fixes

* Improved performance when switching rooms.
* Improved performance when displaying custom reactions.
* Improved member list performance when switching rooms.
* Fix Sable's URL scheme lookup when sharing on iOS.
* Fix desktop updates hanging at 0% on Windows.

## 2.3.2 (2026-11-03)

### Features

* Share photos, videos, files, links and text to Sable from the iOS share sheet.
* Navigate rooms and messages with arrow keys, use F6 to switch focus, and hear new messages through screen readers.
* Keep filenames when pasting web images, hide spoiler uploads and fit more GIFs in wider pickers.
* Set notifications per space, manage room overrides, undo changes and create custom push rules in developer settings.
* Open room notifications from the header bell, see why they arrived and jump to the message.
* Recover offline messages with a dehydrated device and sync search indexes between verified devices.
* Choose whether the selected profile is remembered globally, per space, per room or only in the picker.
* Control hardware video encoding and decoding separately, with Auto preferring hardware encoding and falling back to H.264.

### Fixes

* Fix screen reader labels and page announcements, room focus, tab navigation and keyboard scrolling in shortcut help.
* Fix messages becoming unreadable on Android when opening the app or replying from a notification.
* Stop call buttons flickering, hide withdrawn invitations and avoid notifying everyone when someone joins an empty voice room.
* Restore desktop history shortcuts and show available updates on Flatpak and other package-managed installs.
* Announce verification steps, allow retrying unanswered requests, handle emoji comparison failures and continue setup once verified.
* Decrypt iOS notification previews while the app is closed and keep the timeline in place when foreground notifications arrive.
* Offer file storage when the previous keyring is unavailable, with sign-in required for accounts saved there.
* Fix nickname display, forwarded sender labels, emote alignment, member filter text and closing images in the media viewer.
* Correct session names and web push registration, disable web push on desktop and limit reaction notifications to your own messages.
* Fix release settings notices, keep FOSS Android APKs reproducible and translate the Sable server sign-in page.
* Fix stale rooms after account switches, remember mobile tabs' rooms, and keep room sorting and sidebar dragging stable.
* Let slow first syncs finish and resume mobile sync as soon as the network returns.

## 2.3.1 (2026-11-02)

### Fixes

* Make the FOSS Android APK reproducible again.

## 2.3.0 (2026-11-01)

### Features

* Add a Push rules section to the developer settings to turn rules on or off, edit their actions and delete custom ones. The account data editor now shows `m.push_rules` as read-only, since the homeserver manages it.
* Pick your own ntfy server for the built-in Android notification connection in Settings → Notifications.
* Encrypt the local message and key stores with a key from the system keyring. Existing stores are encrypted on the first start without signing in again, and the room list is fetched again once. Notification previews show a generic alert until the app has been opened after the update.
* Send spoilered images and videos as part of a gallery instead of splitting them into separate messages.
* The Linux desktop app can be installed with Nix from the flake as `sable-desktop`.
* Send and show rich room topics (MSC3765). Plain topics are no longer read as markdown (#1398).
* Seal saved logins with a key kept in the system keyring, the Android Keystore or the iOS Keychain. On a desktop without a usable keyring, such as Linux with no Secret Service, the key is kept in a file only you can read instead.
* Search finds messages with small typos, so searching delegate also finds deligate (#1420).
* On desktop, themes and tweaks imported from a file reload when the file changes (#1440).
* Accept ISO 8601 dates in `$[unixtime …]`, like `$[unixtime 2026-11-01T14:30+01:00]` (#1070).

### Fixes

* Settings › About shows the folder the desktop app keeps its data in (#1302).
* Add a setting to show the time on every message, including grouped ones (#1434).
* Fix linking a new device from Android failing while the approval page is open.
* Keep the tall composer layout while the Android keyboard is open (#1460).
* Keep saving images on Android once many share the same name (#1441).
* Shared audio files have a volume control that remembers its level (#1432).
* Say that you are banned, with the reason given, when joining a room you were banned from (#1458).
* Stop embedding a bridged video or image a second time from the link in its caption.
* Stop the app from freezing when rejoining a call with incoming voice isolation on, and play a voice at its own volume when its audio element was last used for a screen share.
* Fix someone in a call staying silent until you rejoin.
* End the call when you sign out or switch accounts, close the screen sound picker when a call ends, and stop device errors from a finished call showing up afterwards.
* Close the open chat from the room menu or with Alt+W (#1433).
* The Replaced rooms list in the sidebar can be collapsed (#1281).
* Desktop sign-in opens your browser and returns to Sable through a local loopback redirect, so SSO no longer lands in another app or a second Sable window (#1312).
* Add open at sign-in, start hidden, native unread badges, taskbar flashing and zoom shortcuts to the desktop app.
* Stop the draft sync setting from claiming drafts are always unencrypted (#1486).
* Stop writing per-room push rules for direct chats and remove the ones already on the account, so notifications follow the standard two-member rule like other Matrix clients.
* Keep Linux screen share audio out of the mic when EasyEffects is running (#1447).
* Fix screen share audio and device lists hanging in the Linux Flatpak when camera access was denied (#1491).
* Show a forum topic's title at the top of the topic instead of its first message (#1476).
* Default screen sharing to H.264 and enable hardware video encoding and decoding in the desktop app.
* Open Home on launch when it is enabled in the sidebar (#1488).
* Add a Threads filter to the inbox, mark thread replies, and count a reply as read once you read its thread (#1451).
* Play the notification sound on iOS for messages that ask for one (#1443).
* Fix joining big spaces by alias failing with a URL too long error.
* Click the message shown above the composer while replying or editing to jump back to it (#1246).
* Keep GIF thumbnails on video link previews still when GIF autoplay is off (#1493).
* Include core log lines and event details in debug log exports from the Android and iOS apps, and send Android core logs to logcat.
* Keep the encryption store out of Android and iOS backups, as restoring one broke decryption. You now sign in again after a restore.
* Bind numpad keys separately from the main keyboard row (#1426).
* Keep the Apply bar of your own emoji packs in view while you edit them (#1464).
* The profile picker shows your account name and avatar instead of "No profile" (#1116).
* Keep the persona name, pronouns and account name from leaving a gap or running into the timestamp on narrow screens (#1461, #1462).
* Settings › Per-message profiles can be searched (#1487).
* Add direct messages to spaces privately. Only you see the link, no space admin rights are needed, and the chat uses the space's emoji and abbreviations (#1384).
* Disable the profile change propagation setting on homeservers without MSC4466, which apply name and avatar changes to every room (#1425).
* Open device approval on Android as a sheet over Sable, so it closes on its own once the new device is linked.
* Fix the login screen staying up after signing in with a QR code.
* Drop the automatic migration from Sable v1, so v1 accounts now sign in again.
* Make the FOSS Android APK reproducible again.
* The forward and add-existing-room dialogs show each room's published address, so rooms with the same name can be told apart (#1287).
* Choose whether a room loads media for you from its appearance settings, synced with other clients through MSC4278 (#1346).
* Seal the saved web session with a browser key that page scripts cannot export. The browser keeps that key in its profile, so the web app still relies on the device being protected. Safari cannot keep such a key in the background worker, so there the session stays unsealed.
* Keep keys in files instead of the system keyring with `--password-store=basic` or `SABLE_SECRET_STORE=files`. Logins saved in the keyring need signing in again.
* Stop hidden pronoun pills from cutting a few pixels off a sender name that just fits.
* Stop a sent message from coming back as a draft when the app is closed right after sending (#638).
* List new settings and changed defaults on the home page (#1478).
* Keep the short composer on one row on narrow phones until the text wraps.
* Show unjoined subspaces in the space lobby so they can be joined (#1211).
* Publish a GPG-signed `SHA256SUMS` file with every release.
* Add a setting to hide the count on reactions only one person sent (#1471).
* Add a setting to open the member list when swiping left on a message, as in Sable 1 (#1437).
* Load the original image when a thumbnail would not help or the homeserver cannot serve one, so images stop failing on servers without thumbnails.
* Keep tooltips, menus and popovers from opening behind the custom title bar.
* Device verification opens the camera only when you choose to scan (#1356).
* Use a reverse-domain Wayland app id on Linux, `moe.sable.client` and `moe.sable.next.electron.Nightly` for nightly (#1453). Launchers pinned to the old entry need pinning again.
* Fix the desktop app looking overbright on SDR monitors on Windows when an HDR monitor is connected (#1367).

* Account settings layout adjustment

* Emoteboard custom emotes layout adjustment

## 2.2.3 (2026-10-30)

### Fixes

* Fix Android SSO and QR approval pages not opening. Show an error if a QR approval page cannot be opened.
* Use popups for OAuth and QR login on desktop and web, and in-app browsers on mobile. Add automatic closure and a desktop browser fallback.
* Open profile avatars and banners in the media viewer throughout the app.
* Notify room members about calls on homeservers without sticky events.
* Open the existing DM when a chat link is opened during startup.
* Stop overwriting downloads with the same name in the desktop app.
* Turn off emoticon-to-emoji conversion by default; it stays available in Composer settings.
* Update Flatpak builds to the Freedesktop 26.08 runtime and use its desktop-file-utils.
* Make the FOSS Android APK reproducible regardless of the build directory.
* Fix the Android keyboard closing when swipe-deleting text up to a mention in the composer.
* Ring incoming calls on iOS when the App Store region is unknown.
* Fix the iOS app crashing when a page reloads while it is still waiting for an answer from the app.
* An alternate avatar picked in the persona picker is no longer reset when you send a message, including messages using a persona shorthand.
* Adding a second account no longer wipes your installed and selected themes.
* Fix Android and iOS crash and error reports never reaching Sentry. Report undecryptable messages from the Android and iOS apps.
* Starting a verification from a dialog no longer cancels it or sends you back out of the settings section.
* Keep per-message profiles that share an ID or a PluralKit name instead of deleting one on the next save.
* Fix the message field shrinking to a single row between the buttons when the keyboard opens on some Android phones.
* Start QR camera previews sooner and allow retrying failed camera startup.
* Fix reaction history tracking, rank by usage over 30 days, and remove expired or duplicate entries. Move history and picker selection rules into Rust.
* Stop saving text reactions in reaction history and remove ones already saved.
* Show rooms removed from a space in the rooms without a space.
* A private room that is not a direct message no longer shows the invited person's avatar as its icon.
* Fix missing incoming call notifications and ringing across web, desktop, Android, and iOS.
* Fix server-mode sign-outs on startup errors and revoke disabled users right away.
* Keep spoiler images and videos hidden while uploading.
* Place timeline day dividers by the time zone chosen in settings.
* Fix YouTube embeds failing with error 153 in the desktop app.

* Room topics now show spoilers, tables and math the way messages do, and bare links in them stay clickable.

## 2.2.2 (2026-10-29)

### Fixes

* Reload the account avatar after returning from a long background session.
* Support Java 25 for Android builds.
* Fix Android crashing on launch after updating to 2.2.1.
* Build unsigned Android release APKs when no keystore is configured.
* Fix conflicting device verification badges and stale verification warnings.
* Convert emoticons such as `<3` and `:)` to emoji by default, with a Composer setting to turn it off.
* Support iOS 15.4.
* Fix blank screen shares in fullscreen on iOS.
* Keep removed link previews hidden when editing a message.
* Keep reply mentions when editing messages.
* Support bundled link previews with encrypted thumbnails and preserve preview choices when editing messages.
* Open device approval inside Sable on Android and iOS. Give background sync a three-second grace period and discard outdated pause requests.
* Use `Sable/<version>` as the User-Agent for native and Electron HTTP requests.
* Fix room icons, profile pictures, and chat images failing to load in server mode.
* Fix thread loading, links to replies, and thread actions. Keep reply counts, previews, forum activity order, and unread status up to date.

## 2.2.1 (2026-10-28)

### Fixes

* Fix Electron notification clicks and keep room messages visible when a notification's message is unavailable.
* Keep Chromium locale files needed for video menu labels on Linux and Windows.
* Fall back to the user ID when a display name has no visible text.
* Move donator badge styling to account settings
* When your homeserver sends pushes itself, as Continuwuity does, the notification troubleshooter now checks the push service and sends a test push.
* Alerts now clear when their rooms are read on another device.
* Only another Sable device in use keeps notifications quiet; other Matrix apps, bots and bridges being online no longer silence them.
* Add a self-hosted server mode with persistent Matrix stores and Docker deployment.
* Slightly change context menu layout, spacing and truncating.
* The notification troubleshooter says when the push gateway could not pass the test push on to your push service.

## 2.2.0 (2026-10-26)

### Features

* Keep other devices quiet while you are using Sable, until you have been away for a chosen time. Receiving a push no longer shows you as online.
* Add an option to remember approved widget permissions.

### Fixes

* Keep persona changes synchronized across devices without overwriting newer edits (#1393).
* Fix the account page showing another account's saved status message.
* Fix background Android calls with hidden previews (#1309).
* Copy images to the Android clipboard (#1167).
* Stop Android alerts for filtered notifications (#872).
* Fix Android notifications ignoring nicknames and showing invisible names.
* Share audio from selected apps on macOS and from several apps at once on Windows. Keep audio capture from blocking the app.
* Fix faded edges on the active sign-in card on narrow screens.
* Show bookmark previews on the first visit (#1027).
* Fix bridge bot notices showing part of their text as the sender name (#1374).
* Fix calls ending after a short network loss instead of reconnecting.
* Download the Chinese search dictionary on demand on desktop and web too, keeping it out of the app bundle.
* Fix Chinese message search and download its dictionary on demand on Android and iOS.
* Clarify bulk emoji pack subscriptions (#1329).
* Fix right-click showing no edit menu in desktop text fields.
* Add CSP to web builds and block framing and base URL injection.
* Restore desktop image sharing actions (#1272).
* Require separate device permissions for embedded sites and reject unsafe download filenames in Electron.
* Fix controls overlapping the system status area on iPhone Duo.
* Fix long emoji shortcodes overflowing the picker preview.
* Fix Explore and voice control alignment (#1296).
* Speed up touchpad pinch zoom (#1347).
* Add Ukraine, Palestine, and Cuba app icons and donor badges.
* Keep bold, italic, strikethrough and links on text that contains inline code.
* Improve user profile card elements and style.
* Let the sign-in and setup pages scroll on iOS.
* Fix iOS alerts for encrypted messages excluded by notification rules.
* Fix iOS notifications ignoring custom nicknames.
* Fix crashes when reopening the iOS app after it was in the background.
* Fix rooms missing from spaces after the iOS app returns from a long time in the background.
* Fix saving emote and sticker packs whose shortcodes were made by other clients.
* Keep long subspace names from widening the space lobby on phones.
* Fix composer formatting shortcuts in Markdown mode (#1366).
* Fix MAS device management after legacy SSO login and restore the devices dashboard (#1250).
* Fix accounts migrated from Sable v1 taking a long time or failing to load on a slow connection.
* Save mobile images with one tap (#1139).
* Dismiss the mobile keyboard when scrolling the message timeline (#1321).
* Fix switching spaces on mobile to restore the last visited room.
* Keep oversized messages in the composer with an error (#1334).
* Sign in to homeservers that enable Sliding Sync per user instead of reporting it as unsupported.
* Keep phones compact in landscape (#1215).
* Fix the desktop window exceeding the available screen area on Phosh and other small displays.
* Keep saved personas when the catalog reloads (#1136).
* Keep rooms and subspaces visible when the local space child list is incomplete (#1211).
* Keep your sidebar space order when returning to the iOS app (#1391).
* Fix quoting selected lines and toggling quotes with a trailing empty paragraph (#1365).
* Fix rooms opened at the latest message staying unread.
* Make the FOSS Android APK reproducible from the release tag, and ship it without Sentry.
* respect 24 hour format in profile cards
* Restore the room title after closing settings (#1333).
* Wrap checkable menu option labels to avoid a missing text-node crash (#1341).
* Fix dropdown control alignment with text fields and spacing around wrapped options.
* Show push notification content after an app update. Fix profiles, room versions and web push on servers that send both profile capability names. Stop offering Founder as an assignable role.
* Preserve saved sessions after temporary storage and token-refresh failures. Fix Electron crashes during shutdown and when its terminal closes.
* Fix sidebar items bouncing when hovered near their edges.
* Bring back the sidebar hover nudge without the bounce near item edges (#1282).
* Sign the RPM packages so dnf can install them from the package registry (#1311).
* Fix returning to the default light and dark themes with settings sync enabled.
* Close tombstoned rooms without a replacement (#1161).
* Offer a download when a video can't be played on this device instead of showing a blank player.
* Fix missing thumbnails when sending videos individually or in galleries.
* View room images and your own profile images at full size (#1377).
* Fix invisible display names showing instead of the user ID.
* Keep all composer formatting controls reachable on narrow desktop displays (#1209).
* Fix YouTube embeds failing with error 153 in the desktop apps.

## 2.1.6 (2026-10-23)

### Fixes

* Install Binaryen automatically for FOSS Android builds.
* Fix Android incoming calls ignoring silent mode and make background call alerts repeat (#1309).
* Fix the missing unread dot in the Electron Linux tray (#1315).
* Enable PipeWire camera support by default on Linux in the Electron app (#468).
* Fix raw HTML in notifications from Element's rich text editor (#1320).
* Add an optional macOS App Sandbox build with Hardened Runtime (#1306).
* Open Matrix links in Sable, including room joins and direct chats with confirmation. Register the matrix: scheme in native builds and support matrix.to links in Android's supported-link settings.
* Block external images in messages to prevent IP address leaks.
* Wrap room notification option labels to avoid a missing text-node crash (#1319).
* Restore screen-share audio selection on Windows build 20348+: share one app or system audio, excluding Sable (#1316).

* Open iOS registration and account settings in the app. Fix account deletion for OAuth providers such as matrix.org.

## 2.1.5 (2026-10-22)

### Fixes

* Added reply button in the reactions view
* Clear deafen state when a call ends so the next call uses the lobby microphone setting.
* Fix long messages extending under the composer's expand button on iOS.
* Keep a custom profile name colour legible on a tinted profile card in the dark theme.
* Update desktop and web dependencies and fix certificate trust vulnerabilities.
* Allow dots in sticker and emote shortcodes.
* Update the emoji picker to Emoji 18 with refreshed labels and shortcodes.
* Fix Flatpak startup by extracting the app to the correct directory.
* Add a toggle to omit original event metadata when forwarding a message. Existing forwards retain their metadata as required by MSC4553.
* Keep custom emoji as images when placed inside inline code in plain-text mode.
* Keep role tag colours legible on every theme, whatever the name colour correction is set to.
* Fix the login Tab order so the password field comes before the forgot-password link.
* Use the selected per-message profile for polls, locations, galleries, reactions, gestures, bot commands, forwards, scheduled messages, and notification replies.
* Open the native file dialog for profile pictures, banners, avatars and emoji uploads in the desktop and mobile apps.
* Give every incoming message its own alert on desktop and web push instead of replacing a room's notification.
* Keep inline code hidden inside spoilers when composing and editing messages.
* Remember the desktop window's size, position, maximized and full screen state across restarts.

## 2.1.4 (2026-10-21)

### Fixes

* Allow messages with a file, video or audio attachment to be edited, by editing their caption.
* Open the native file dialog for attachments and exports in the Electron app, rather than the browser's.
* Fixed launch crash on Windows.
* Install the Linux app as `sable` again, so the deb, the rpm and the AUR packages put `/usr/bin/sable` back in `PATH`.
* Add Windows tray support.

## 2.1.3 (2026-10-21)

### Fixes

* Allow messages with a file, video or audio attachment to be edited, by editing their caption.
* Open the native file dialog for attachments and exports in the Electron app, rather than the browser's.
* Install the Linux app as `sable` again, so the deb, the rpm and the AUR packages put `/usr/bin/sable` back in `PATH`.

## 2.1.2 (2026-10-21)

### Fixes

* Fixed launch crash on Windows.
* Add Windows tray support.

## 2.1.1 (2026-10-21)

### Fixes

* Fix Electron and Android release builds.

## 2.1.0 (2026-10-21)

### Features

* Added a badge next to settings that aren't synchronized across devices
* Ship the desktop apps on Electron for Windows, macOS and Linux, importing the Tauri app's settings on first launch.

### Fixes

* Lower CPU and memory use in large encrypted rooms when room keys arrive.
* Fix extra colons in custom emoji alt text and titles.
* Keep popup background present while scrolling content fades.
* Keep Markdown literal in incoming messages and previews.
* Ring for one-to-one calls on Android when the app is closed.
* Use the server's mutual rooms endpoint instead of checking locally cached membership.

* Recover sync after the computer sleeps

## 2.0.3 (2026-10-17)

### Fixes

* Publish the Electron build as a Flatpak and to the deb and rpm registries.
* Fix sign-in focus, hide Next until the provider is validated, and announce authentication loading and errors.
* Add Ctrl/Cmd+E, Ctrl/Cmd+G and Ctrl/Cmd+S shortcuts to toggle the emoji, GIF and sticker pickers. Inline code moves to Ctrl/Cmd+Shift+C.
* Fix color inconsistency in timeline for senders when no custom name color is set.
* Fix Electron Linux packages and publish update manifests to Forgejo.
* Fixed profiles not being consistent between default and custom colors.
* Follow the system light or dark mode live on the Linux desktop app
* Add Default, System, and Custom font choices in Appearance. Fix theme overrides hiding font selections and monospaced font settings resetting after restart.
* Made monospace font consistent and added code ligatures to inline and block code, as well as file previews
* Ask an older tab to reload when a newer Sable opens, instead of both writing to local storage
* Option to pin PMP picker to left side of composer
* Room header actions are a keyboard toolbar, and settings pass accessibility checks
* Include custom settings panels in search and show their setting names in shared links.
* Sign-in and setup are quieter for screen readers
* Stop counting thread messages in a room's unread badge

* Add new UI sounds & ringtone

* Add a Nix flake

* Added new audio player design

* Keep usernames at top of the message in compact layout

* Pause sync while the web app is hidden

* Remove message groups from Compact layout

* Show avatars in message headers in Compact layout

## 2.0.2 (2026-10-11)

### Fixes

* Add pronoun extraction to PluralKit imports
* Add DeArrow support for YouTube embeds

## 2.0.1 (2026-10-11)

### Features

- Add a confirmed option to delete all per-message profiles.

### Fixes

- Allow fullscreen video playback on Android.
- Keep the sidebar's current room list when opening Create Room.
- Bring back the body field in the emoji and sticker pack editor.
- Fill the invite field from a suggestion instead of inviting straight away.
- Collapse the mobile alert slot when no alerts remain.
- Centre the selected mobile toolbar item on its icon.
- Stop pasting copied text from adding a newline before it.
- Stop flooding the homeserver with presence updates.
- Allow saving a status without an emoji.
- Keep the unread position when the timeline resumes after a while in the background.

## 1.22.9 (2026-09-26)

### Notes

- The last Sable v1 release. Sable v2 continues from here.
