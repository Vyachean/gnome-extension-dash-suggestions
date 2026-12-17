// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Gtk from 'gi://Gtk';

// Two real Wayland applications with installed desktop identities. Nothing
// from this fixture is shipped in the extension archive.
const applicationId = ARGV[0];
if (applicationId !== 'org.gnome.DashTest.Alpha' && applicationId !== 'org.gnome.DashTest.Beta' &&
    applicationId !== 'org.gnome.DashTest.Running')
    throw new Error('Invalid test application ID');
const app = new Gtk.Application({application_id: applicationId});
app.connect('activate', () => {
    const window = new Gtk.ApplicationWindow({application: app, title: applicationId, default_width: 320, default_height: 240});
    window.present();
});
app.run([]);
