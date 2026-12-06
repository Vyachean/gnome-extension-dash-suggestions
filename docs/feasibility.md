# GNOME 51 feasibility: source inspection

Scope decision: stock GNOME Dash is the sole initial target. Prior custom-dock source findings below are retained for reference only, not as implementation tasks or release requirements. Consider custom docks only upon explicit user requests.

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

## Shared virtual-launcher approach (preferred over individual dock adapters)

Source inspection establishes a common candidate integration point:

- [GNOME Shell 51.0 AppFavorites](https://github.com/GNOME/gnome-shell/blob/51.0/js/ui/appFavorites.js) (blob d2f99f2a02ab1d1a64998fb76b2fdb6567235211): singleton `getAppFavorites()` (159), `getFavoriteMap()` (62), `getFavorites()` (66), `isFavorite()` (73). Both getters derive from the same stored map. Real add/remove operations derive IDs from the private map and persist to GSettings (77–124).
- Native Dash consumes `getFavoriteMap()` during redisplay (678), as does Dash to Dock (783); Dash to Panel consumes `getFavorites()` when favorites are shown (986–987). Both custom implementations can hide favorites, so recommendations cannot be guaranteed in that mode.
- Native Dash also consumes both getters during drag/drop (871, 955). Dash to Panel uses getFavorites() for drag position calculations (1364). The shared singleton is not a dedicated dock presentation API; globally changing its getters can affect other consumers and drag indexes.

### Prototype priority

Use actual installed, permitted Shell.App objects for dynamic virtual launcher slots. No synthetic desktop files, fake running applications, persistent favorites edits, separate dock UI, or per-dock adapter framework by default.

1. Prototype a common, read-only presentation projection of real favorites plus recommendation IDs; preserve favorites order, deduplicate, exclude running apps for initial validation, and leave `isFavorite()`, private storage, parental filtering and all mutations intact.
2. Evaluate narrowly scoped temporary getter injection only during synchronous dock list generation, always restoring in a finally block. A global getter patch is not assumed safe; do not ship it if it changes app-grid/menu/drag semantics. Use normal refresh signals only when necessary, and avoid recursion or refresh storms.
3. Verify real favorite add/remove/reorder, dragging a recommendation, menu pin action, app-grid behavior, dock favorite visibility toggles, running app transitions, size and capacity, multiple monitors and teardown. Ensure no settings writes by the extension; explicit user pinning remains allowed. Enforce parental application filtering.
4. If shared projection is safe for multiple docks, keep one manager and minimal discovery/refresh glue. Use dock-specific handling only for demonstrated incompatibilities; no speculative framework. If safe scope or capacity cannot be established, document the blocker and fall back to separate presentation integration for affected docks.

A projected favorite can be treated as a launcher by the dock, even though it is not a real favorite. Dedicated visual separation, precise capacity and native drag behavior remain unproven. Runtime evidence is required before adopting this as the production integration.

This supersedes the separate-container-first prototype in the Native Dash section above.

Implementation refinement: for the stock Dash prototype only getFavoriteMap() is temporarily projected; getFavorites() remains native to minimize interference. Drag updates are paused; the bound original callback and runtime behavior still need live validation.
