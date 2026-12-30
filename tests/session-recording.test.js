// Long/session recordings: Medal settings, content payloads and gpu-screen-recorder arguments.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const s = require("../session-recording.js");
const r = require("../recorder.js");

test("sessionHotkeys finds Medal's long recording hotkey, not clips or other actions", () => {
    const settings = { Hotkeys: { hotkeys: [
        { action: "clip;length=30", device: "keyboard", inputs: "F8" },
        { action: "segment_toggle", device: "keyboard", inputs: "ALT + F7" },
        { action: "bookmark", device: "keyboard", inputs: "F9" },
        { action: "segment_toggle", device: "mouse", inputs: "MOUSE4" },
        { action: "segment_toggle", device: "keyboard", inputs: "" },
    ] } };
    assert.deepEqual(s.sessionHotkeys(settings), [{ action: "segment_toggle", inputs: "ALT + F7" }]);
    assert.deepEqual(s.sessionHotkey(settings), { action: "segment_toggle", inputs: "ALT + F7" });
    assert.equal(s.sessionHotkey({}), null);
    assert.equal(s.sessionHotkey({ Hotkeys: [{ action: "clip", inputs: "F8" }] }), null);
    assert.equal(s.actionName("segment_toggle;foo=1"), "segment_toggle");
});

test("Capture Limit by Time uses Medal's minutes/hours rules, No Limit is unlimited", () => {
    assert.equal(s.captureLimitSeconds({ RecordingCaptureLimit: "limitByTime", RecordingCaptureLimitHours: 2 }), 7200);
    assert.equal(s.captureLimitSeconds({ RecordingCaptureLimit: "limitByTime", RecordingCaptureLimitHours: 0.5 }), 1800);
    assert.equal(s.captureLimitSeconds({ RecordingCaptureLimit: "limitByTime", RecordingCaptureLimitHours: 0.01 }), 600, "at least 10 minutes");
    assert.equal(s.captureLimitSeconds({ RecordingCaptureLimit: "noLimit", RecordingCaptureLimitHours: 4 }), 0);
    assert.equal(s.captureLimitSeconds({ RecordingCaptureLimit: "noLimit", HistoryStorageLimitMinutes: 120 }), 0);
    assert.equal(s.captureLimitSeconds({ HistoryStorageLimitMinutes: 120 }), 7200, "Medal's recorder setting fallback");
    assert.equal(s.captureLimitSeconds({}), 0);
    assert.deepEqual(s.sessionConfig({ FullSessionMode: true, ScreenCaptureEnabled: true, RecordingCaptureLimit: "limitByTime",
        RecordingCaptureLimitHours: 1.5 }), { fullSession: true, screenCapture: true, limitSeconds: 5400 });
    assert.deepEqual(s.sessionConfig({}), { fullSession: false, screenCapture: false, limitSeconds: 0 });
});

test("sessionCreatePayload makes a Medal session content row", () => {
    const game = { categoryId: "cat", categoryName: "Hades", processName: "Hades.exe", roblox: { subgameId: "sub" } };
    const p = s.sessionCreatePayload({ uuid: "u1", file: "/clips/Video_2026.mp4", game, startedAt: 1234, triggerType: "Automatic" });
    assert.deepEqual(p, {
        uuid: "u1",
        clipLocation: "/clips/Video_2026.mp4",
        clipType: "session",
        sessionType: "FullSession",
        captureType: "monitor",
        gameCategoryId: "cat",
        processName: "Hades.exe",
        captionName: "Hades",
        createdAt: 1234,
        metadata: { triggerType: "Automatic", exportStatsDuration: 0, clipDurationSec: 0,
            eventobj: { data: { subgameId: "sub" } } },
    });
    // outside a game (or Medal's Screen Recording toggle): Screen Recording's category
    const screen = s.sessionCreatePayload({ uuid: "u2", file: "/clips/Video_2.mp4", categoryName: "Screen Recording" });
    assert.equal(screen.gameCategoryId, s.SCREEN_RECORDING_ID);
    assert.equal(screen.captionName, "Screen Recording");
    assert.equal(screen.metadata.triggerType, "Hotkey");
    assert.ok(!("processName" in screen));
    assert.equal(s.sessionFinalizePayload("u1", 90.4).status, "local");
    assert.equal(s.sessionFinalizePayload("u1", 90.4).uuid, "u1");
    assert.equal(s.sessionFinalizePayload("u1", 90.4).metadata.exportStatsDuration, 90);
    assert.equal(s.sessionFinalizePayload("u1", 0).metadata.exportStatsDuration, 1);
    assert.deepEqual(s.sessionDurationPayload("/f.mp4", 12.8), { filePath: "/f.mp4", duration: 13 });
});

test("limitReached and newRecordingFile", () => {
    assert.equal(s.limitReached(0, 9999, 0), false, "no limit");
    assert.equal(s.limitReached(1000, 1000 + 599999, 600), false);
    assert.equal(s.limitReached(1000, 1000 + 600000, 600), true);
    // a regular Video_* recording is preferred over a Replay_* clip saved at the same moment; old files are ignored
    const before = ["Replay_old.mp4", "Video_old.mp4"];
    assert.equal(s.newRecordingFile(before, [...before, { name: "Replay_new.mp4", mtimeMs: 2 }, { name: "Video_new.mp4", mtimeMs: 1 }]),
        "Video_new.mp4");
    assert.equal(s.newRecordingFile(before, [...before, { name: "Replay_new.mp4", mtimeMs: 2 }]), "Replay_new.mp4");
    assert.equal(s.newRecordingFile(before, [...before, "notes.txt"]), "");
    assert.equal(s.newRecordingFile([], ["a.mp4", "b.mp4"]), "b.mp4");
});

test("gsrArgs adds -ro for recordings during replay when a session directory is given", () => {
    const where = { outputDir: "/clips", ipcSocket: "/s", sessionDir: "/clips" };
    const args = r.gsrArgs({}, {}, where);
    assert.equal(args[args.indexOf("-ro") + 1], "/clips");
    assert.equal(args[args.indexOf("-o") + 1], "/clips");
    const noSession = r.gsrArgs({}, {}, { outputDir: "/clips", ipcSocket: "/s" });
    assert.ok(!noSession.includes("-ro"));
});
