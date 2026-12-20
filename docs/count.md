# Recommendation count

The native preferences window and GSettings expose a requested count (unsigned 32-bit integer, default 3, 0 disables). The displayed count follows the configured count and the number of eligible apps. Favorites and running apps remain excluded from recommendations. GNOME controls Dash geometry and overflow; the extension does not calculate available physical space or impose a capacity limit. No user favorites are changed.

The smoke test covers live count changes, and the geometry test verifies that adding an eligible recommendation can change native Dash geometry. Preferences bindings and gettext catalogs have integration coverage.
