# Virtual launcher proof of concept

Experimental native GNOME Dash only. This is not production support or a release.

The shared pure projection temporarily supplements the two AppFavorites read methods with actual installed Shell.App objects during a synchronous redisplay, preserving the real favorites map and isFavorite. Both methods are restored in finally, even if redisplay fails. No favorite settings writes, generated desktop files or additional icon widgets.

The native Dash registers a bound redisplay callback at construction (GNOME 51 dash.js:379), so replacing _redisplay after construction is insufficient. This prototype intercepts the instance's _queueRedisplay while the overview is visible, coalesces calls into a single idle, and refreshes on overview shown. The original deferred work may already be queued, so initial ordering/flicker is a known limitation to validate. Hidden overview uses the original queue. Disable restores the original queue and requests a native refresh. No additional deferred work registration or polling. Prototype suggestions: up to three of GNOME's most-used apps, excluding running, hidden and parentally filtered apps; disabled when remember-app-usage is false. No new behavioral history is collected.

## Manual check on GNOME 51

Build/install following development.md. Disable custom docks for this initial test. Before enabling, record the value of org.gnome.shell favorite-apps (gsettings get org.gnome.shell favorite-apps). Ensure several used applications are not running or pinned. Open overview; check whether their icons appear after shown. Launch a recommendation; check for duplicates and whether the remaining suggestions update. Test real favorite pin/unpin, overview drag/drop and app grid, resize, repeated enable/disable, privacy setting changes, Shell logs and unchanged favorites after passive use. Explicit user pinning may change favorites. Test initial pending stock redisplay, cleanup while overview is visible/hidden, and hover/menu stability. Report issues rather than assuming they pass.

Custom docks are deliberately out of scope. Only consider additional docks on explicit user requests; no custom dock work is required for the first release. No capacity or visual distinction claims; both remain open. Native drag indexes can still be affected by displayed projected icons, so this is a disposable validation build.
