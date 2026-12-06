# Recommendation count

The native preferences window and GSettings expose a requested count (unsigned 32-bit integer, default 3, 0 disables). There is no arbitrary policy cap. The display fits conservatively to GNOME 51's native minimum 16px icon size, theme scale, width, padding and spacing, reserving real app slots, Show Apps and one extra slot for the separator. Unknown geometry suppresses recommendations rather than overflowing. The native Dash still chooses actual icon sizes. No user favorites are changed.

Geometry and preference binding need integration validation; the smoke test covers live count changes from 0 to the schema's maximum with four eligible apps. Narrow screens, theme variants, non-default scaling and preference window rendering remain follow-up tests. The UI strings are gettext-ready; translation coverage is deferred to #7.
