# GNOME 51 feasibility: source inspection

Status: static inspection only. Issue #1 remains open. No dock adapter has been validated in a live session.

## Native Dash

[GNOME Shell 51.0 dash.js](https://github.com/GNOME/gnome-shell/blob/51.0/js/ui/dash.js) (blob 61bd14cb349581b59dc5b886f3de0623e1563268): `_redisplay()` (line 677) constructs the intended app list from favorites and running apps; it detects old app actors through their child delegate and removes apps not in that intended list. Simply inserting a normal native app icon into `_box` will be undone by redisplay. `_createAppItem()` (505) and `_adjustIconSize()` (573) are private implementation details; DashIcon and DashItemContainer are not assumed to be public exported classes. Installed/app-state changes enqueue redisplay (383–388).

First prototype: separate recommendation container, test layout and native icon behavior without entering the stock reconciliation list. Verify capacity, size and drag handling; do not assume sibling placement is viable. If necessary evaluate a narrowly scoped reconciler integration only after testing. Never add recommendations to favorites. Test add/remove, resize, stock redisplay, overview transitions, menus and extension disable.

## Custom docks

[Dash to Dock dash.js](https://github.com/ubuntu/dash-to-dock/blob/master/dash.js), inspected blob 9ea40e7acf619bff71fd0edcc494815523fdbd5c: its own box/scroll container (194–225), item creation (535), redisplay (779), and sizing (645). A native Dash adapter is insufficient. Prototype one adapter against a pinned actual installed release; verify orientation, per-monitor docks, scroll behavior, capacity, lifecycle and duplicates.

[Dash to Panel src/taskbar.js](https://github.com/home-sweet-gnome/dash-to-panel/blob/master/src/taskbar.js), inspected blob 62c213e19133c4ff0c34ae0af506bdb589ef6b06: separate taskbar box (251), item creation with app/window/launcher parameters (736), redisplay (1018). Grouped vs ungrouped window presentation must be considered. Prototype independently. Default branch content can differ from deployed versions. Ubuntu Dock is a separate validation target.

## Notifications

[GNOME Shell 51.0 messageTray.js](https://github.com/GNOME/gnome-shell/blob/51.0/js/ui/messageTray.js) (blob b43486d2818899ae8ea4e4316580214bd33700b9): source notification-added/removed (520–521), acknowledgment changes (589–598), datetime/urgency/acknowledged properties (660–677), tray getSources() (896). Acknowledgment can change when Shell displays a banner (1170); this is not application-level unread state. Datetime may change on notification updates, not only arrival.

[GNOME Shell 51.0 notificationDaemon.js](https://github.com/GNOME/gnome-shell/blob/51.0/js/ui/notificationDaemon.js) (blob 26df9655ee7058ccfb80a73b223c7df7d2d4a1d8): urgency is mapped (247–255). No category exposure found in inspected notification daemon or MessageTray notification properties. Do not promise mail/message/call classification; use generic source signal unless actual structured metadata is available. Do not inspect notification titles or bodies. Prefer a short-lived live signal, respect privacy scope and discard unattributed notifications.

[Dash to Dock notificationsMonitor.js](https://github.com/ubuntu/dash-to-dock/blob/master/notificationsMonitor.js) (blob 1f359524e49680a30832e2c8bdc16192642b25b8): uses tray source events and source app/id fallbacks (80–124), providing precedent for app attribution, not a guarantee for every notification type.

## Context and next verification

GNOME AppUsage is a candidate cold-start prior, not an event history. Verify Shell usage privacy preference, focus/app-state and running app events in live GNOME 51 before collecting aggregate data. Verify actual category availability, attribution and acknowledgment semantics. Record tested Shell/dock versions and source commit IDs. Unknown docks must fail safely. No external daemon, interception or generic adapter framework.

| Target | Source reviewed | Runtime |
| --- | --- | --- |
| GNOME Dash 51.0 | yes | pending |
| Dash to Dock default-branch blob | yes | pending |
| Dash to Panel default-branch blob | yes | pending |
| Ubuntu Dock | no | pending |
