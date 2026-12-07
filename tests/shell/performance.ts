// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

declare const TextDecoder: {new(): {decode(input: Uint8Array): string}};
const decoder = new TextDecoder();
function read(path: string): string {
    const [ok, bytes] = GLib.file_get_contents(path);
    if (!ok || bytes === null) throw new Error('Cannot read ' + path);
    return decoder.decode(bytes);
}
function sample() {
    const stat = read('/proc/self/stat');
    // Comm may contain spaces or parentheses; fields begin after its last ')'.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/);
    const rss = /^VmRSS:\s+(\d+)\s+kB$/m.exec(read('/proc/self/status'));
    const ticks = Number(fields[11]) + Number(fields[12]);
    const rssKiB = Number(rss?.[1]);
    if (!Number.isFinite(ticks) || !Number.isFinite(rssKiB) || rssKiB <= 0)
        throw new Error('Invalid process metrics');
    return {ticks, rssKiB, timeUs: GLib.get_monotonic_time()};
}
async function idleSample(label: string, usageReads: () => number) {
    await Scripting.waitLeisure();
    const reads = usageReads();
    const start = sample();
    await Scripting.sleep(2000);
    const end = sample();
    const hz = Number(GLib.getenv('DASH_TEST_CLK_TCK'));
    if (!Number.isFinite(hz) || hz <= 0) throw new Error('Invalid clock tick frequency');
    const elapsedMs = (end.timeUs - start.timeUs) / 1000;
    const cpuMs = (end.ticks - start.ticks) * 1000 / hz;
    const result = {label, elapsedMs, cpuMs, cpuPercent: cpuMs / elapsedMs * 100,
        rssBeforeKiB: start.rssKiB, rssAfterKiB: end.rssKiB, usageReads: usageReads() - reads};
    if (result.usageReads !== 0) throw new Error('Unexpected idle usage reads: ' + JSON.stringify(result));
    print('DASH_SUGGESTIONS_PERF ' + JSON.stringify(result));
}
async function burst(label: string, usageReads: () => number) {
    await Scripting.waitLeisure();
    const before = usageReads();
    const started = GLib.get_monotonic_time();
    const dash = Main.overview.dash;
    if (!("_queueRedisplay" in dash) || typeof dash._queueRedisplay !== 'function')
        throw new Error('Native redisplay hook unavailable');
    for (let i = 0; i < 100; i++) dash._queueRedisplay();
    const queueMs = (GLib.get_monotonic_time() - started) / 1000;
    await Scripting.waitLeisure();
    await Scripting.sleep(100);
    const reads = usageReads() - before;
    print('DASH_SUGGESTIONS_PERF ' + JSON.stringify({label, queueMs,
        settledMs: (GLib.get_monotonic_time() - started) / 1000, usageReads: reads, requests: 100}));
    if (reads > 1) throw new Error('Refresh burst was not coalesced');
}
export async function measurePhase(label: string, usageReads: () => number,
    until: (predicate: () => boolean, description: string) => Promise<void>, checkVisible: () => boolean) {
    Main.overview.hide();
    await until(() => !Main.overview.visible && !Main.overview.animationInProgress, label + ': hidden');
    await idleSample(label + '-hidden', usageReads);
    Main.overview.show();
    await until(() => Main.overview.visible && !Main.overview.animationInProgress, label + ': shown');
    await until(checkVisible, label + ': expected icons');
    await idleSample(label + '-visible', usageReads);
    await burst(label + '-burst', usageReads);
}
