// Session ("Long Recording") settings and Medal content payload helpers.
//
// gpu-screen-recorder keeps recording its replay buffer while Medal records clips. With -ro <dir> it can also record
// continuously during replay, started and stopped over its IPC socket (start-replay-recording /
// stop-replay-recording); clip hotkeys keep saving from the replay buffer meanwhile. A session is put into Medal's
// library as a session content row (clipType: "session", sessionType: "FullSession"): contentCreate when it starts,
// contentUpdateDuration while it runs, and contentUpdate with status "local" when it is saved.

"use strict";

const SESSION_ACTION = "segment_toggle";
const SESSION_TYPE = "FullSession";
// Medal's "Screen Recording" category, for sessions started outside a detected game
const SCREEN_RECORDING_ID = "1b7CpvXVSuB";
// Medal's minimum Capture Limit by Time is 10 minutes (its UI stops list)
const MIN_LIMIT_MINUTES = 10;

/** The action name of a Medal hotkey action ("clip;length=30" -> "clip") */
function actionName(action) {
    return String(action ?? "").split(";")[0];
}

/** Medal's long recording hotkeys: [{ action, inputs }] for keyboard/unspecified devices with keys set */
function sessionHotkeys(settings) {
    const h = settings?.Hotkeys;
    const list = Array.isArray(h) ? h : Array.isArray(h?.hotkeys) ? h.hotkeys : [];
    return list.filter(k => k && actionName(k.action) === SESSION_ACTION && typeof k.inputs === "string" && k.inputs
        && (!k.device || k.device === "keyboard"))
        .map(k => ({ action: k.action, inputs: k.inputs }));
}

/** The long recording hotkey (the first one), or null */
function sessionHotkey(settings) {
    return sessionHotkeys(settings)[0] ?? null;
}

/**
 * Medal's RecordingCaptureLimit/RecordingCaptureLimitHours as seconds: "limitByTime" with an hours value -> that many
 * minutes (at least 10), rounded as Medal's own getRecorderValueToSend does; "noLimit" or unset -> 0 (no limit).
 * Medal also sends HistoryStorageLimitMinutes to its recorder; when only that is present, use it.
 */
function captureLimitSeconds(settings = {}) {
    const limit = settings.RecordingCaptureLimit;
    let minutes = 0;
    if (limit === "limitByTime") {
        const hours = Number(settings.RecordingCaptureLimitHours);
        if (Number.isFinite(hours) && hours > 0) minutes = Math.max(MIN_LIMIT_MINUTES, Math.round(hours * 60));
    } else if (limit == null || limit === "") {
        const history = Number(settings.HistoryStorageLimitMinutes);
        if (Number.isFinite(history) && history > 0) minutes = Math.max(MIN_LIMIT_MINUTES, Math.round(history));
    }
    return minutes > 0 ? minutes * 60 : 0;
}

/** The Medal settings that drive long recordings */
function sessionConfig(settings = {}) {
    return {
        fullSession: settings.FullSessionMode === true,
        screenCapture: settings.ScreenCaptureEnabled === true,
        limitSeconds: captureLimitSeconds(settings),
    };
}

/**
 * Medal's contentCreate params for a session. The game's category (or Screen Recording outside a game) is recorded
 * as the category; `game` supplies categoryName/processName/Roblox subgame info. `triggerType` is Medal's
 * "Hotkey" for a manual long recording or "Automatic" for one Medal started itself.
 */
function sessionCreatePayload({ uuid, file, game = null, categoryId = null, categoryName = null, startedAt = Date.now(),
    triggerType = "Hotkey", processName = null } = {}) {
    return {
        uuid,
        clipLocation: file,
        clipType: "session",
        sessionType: SESSION_TYPE,
        captureType: "monitor",
        gameCategoryId: categoryId ?? game?.categoryId ?? SCREEN_RECORDING_ID,
        ...(processName || game?.processName ? { processName: processName ?? game.processName } : {}),
        ...(categoryName || game?.categoryName ? { captionName: categoryName ?? game.categoryName } : {}),
        createdAt: startedAt,
        metadata: {
            triggerType,
            exportStatsDuration: 0,
            clipDurationSec: 0,
            ...(game?.roblox?.subgameId ? { eventobj: { data: { subgameId: game.roblox.subgameId } } } : {}),
        },
    };
}

/** Medal's contentUpdate params that finalize a session and let it be shown in the library */
function sessionFinalizePayload(uuid, duration) {
    return {
        uuid,
        status: "local",
        clipLocation: null,
        metadata: { exportStatsDuration: Math.max(1, Math.round(Number(duration) || 0)) },
    };
}

/** Medal's contentUpdateDuration params for the live duration of a session in progress */
function sessionDurationPayload(file, duration) {
    return { filePath: file, duration: Math.max(0, Math.round(Number(duration) || 0)) };
}

/** Whether a session that started at `startedAt` has reached `limitSeconds` (0 = no limit) by `now` */
function limitReached(startedAt, now, limitSeconds) {
    return Number(limitSeconds) > 0 && now - startedAt >= Number(limitSeconds) * 1000;
}

/**
 * The new recording file from a directory's entries before and after gsr started recording. `entries` can be an
 * array of names or { name, mtimeMs } objects; returns the newest new video name, or "" if none appeared.
 */
function newRecordingFile(before, entries) {
    const old = before instanceof Set ? before : new Set(before ?? []);
    const list = [...(entries ?? [])].map(e => typeof e === "string" ? { name: e, mtimeMs: 0 } : e)
        .filter(e => e && typeof e.name === "string" && !old.has(e.name)
            && (/^Video/i.test(e.name) || /\.(mp4|mkv)$/i.test(e.name)));
    if (!list.length) return "";
    // gpu-screen-recorder names regular recordings Video_*; prefer those over a replay saved at the same moment
    const regular = list.filter(e => /^Video/i.test(e.name)), pick = regular.length ? regular : list;
    pick.sort((a, b) => (Number(b.mtimeMs) || 0) - (Number(a.mtimeMs) || 0) || b.name.localeCompare(a.name));
    return pick[0].name;
}

module.exports = {
    SESSION_ACTION, SESSION_TYPE, SCREEN_RECORDING_ID, MIN_LIMIT_MINUTES,
    actionName, sessionHotkeys, sessionHotkey, captureLimitSeconds, sessionConfig,
    sessionCreatePayload, sessionFinalizePayload, sessionDurationPayload, limitReached, newRecordingFile,
};
