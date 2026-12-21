import { doc, onSnapshot, db, functions, httpsCallable } from "./firebase.js";
import { formatRemaining } from "./utils.js";

let currentSession = null;
let serverClockOffsetMs = 0;
let timerHandle = null;
let clockSyncHandle = null;

async function syncServerClock() {
  try {
    const result = await httpsCallable(functions, "getAttendanceClock")({});
    const serverNow = Number(result.data?.serverNow);
    if (Number.isFinite(serverNow)) {
      serverClockOffsetMs = serverNow - Date.now();
      return true;
    }
  } catch (error) {
    console.warn("Unable to synchronise attendance clock; using device time temporarily.", error);
  }
  return false;
}

export function subscribeToAttendanceSession(onChange, workspaceId = null) {
  void syncServerClock();
  if (!clockSyncHandle) {
    clockSyncHandle = setInterval(() => { void syncServerClock(); }, 60000);
  }

  const sessionDocument = workspaceId
    ? doc(db, "workspaces", workspaceId, "public", "session")
    : doc(db, "system", "attendanceSession");

  return onSnapshot(sessionDocument, snapshot => {
    currentSession = snapshot.exists() ? snapshot.data() : null;
    onChange?.(currentSession);
  }, error => {
    console.error("Session listener error:", error);
    currentSession = null;
    onChange?.(null, error);
  });
}

export function getSession() { return currentSession; }

export function isSessionActive() {
  if (!currentSession?.active || !currentSession?.expiresAt?.toMillis) return false;
  return currentSession.expiresAt.toMillis() > Date.now() + serverClockOffsetMs;
}

export function startTimer(element, onExpired) {
  clearInterval(timerHandle);
  let expiryNotifiedFor = null;
  const render = () => {
    if (!currentSession?.active || !currentSession?.expiresAt?.toMillis) {
      element.textContent = "00:00";
      return;
    }
    const remaining = currentSession.expiresAt.toMillis() - (Date.now() + serverClockOffsetMs);
    element.textContent = formatRemaining(remaining);
    if (remaining <= 0 && expiryNotifiedFor !== currentSession.sessionId) {
      expiryNotifiedFor = currentSession.sessionId;
      onExpired?.();
    }
  };
  render();
  timerHandle = setInterval(render, 1000);
}
