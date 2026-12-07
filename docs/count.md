# Recommendation count

The native preferences window and GSettings expose a requested count (unsigned 32-bit integer, default 3, 0 disables). There is no arbitrary policy cap. The display fits conservatively to GNOME 51's native minimum 16px icon size, theme scale, width, preferred button-minus-texture extents and spacing, reserving real app slots, Show Apps and one extra slot for the separator. Unknown geometry suppresses recommendations rather than overflowing. The native Dash still chooses actual icon sizes. No user favorites are changed.

The smoke test covers live count changes from 0 to the schema's maximum. The separate 800×600 virtual monitor test checks actual texture bounds with many candidates. It exposed nested button overhead missed by CSS padding alone; this calculation follows GNOME's native preferred-size difference. Fractional scaling and alternate themes remain unverified. Preferences bindings and gettext catalogs have integration coverage.
