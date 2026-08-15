import { doc, onSnapshot, db } from "./firebase.js";
import { formatRemaining } from "./utils.js";

let currentSession = null;
let serverClockOffsetMs = 0;
let timerHandle = null;

export function subscribeToAttendanceSession(onChange) {
  return onSnapshot(doc(db, "system", "attendanceSession"), snapshot => {
    currentSession = snapshot.exists() ? snapshot.data() : null;

    if (currentSession?.startedAt?.toMillis) {
      // Approximate server clock from the authoritative session timestamp.
      serverClockOffsetMs = currentSession.startedAt.toMillis() - Date.now();
    } else {
      serverClockOffsetMs = 0;
    }

    onChange?.(currentSession);
  }, error => {
    console.error("Session listener error:", error);
    currentSession = null;
    onChange?.(null, error);
  });
}

export function getSession() {
  return currentSession;
}

export function isSessionActive() {
  if (!currentSession?.active || !currentSession?.expiresAt?.toMillis) return false;
  return currentSession.expiresAt.toMillis() > (Date.now() + serverClockOffsetMs);
}

export function startTimer(element, onExpired) {
  clearInterval(timerHandle);

  const render = () => {
    if (!currentSession?.active || !currentSession?.expiresAt?.toMillis) {
      element.textContent = "05:00";
      return;
    }

    const remaining = currentSession.expiresAt.toMillis() - (Date.now() + serverClockOffsetMs);
    element.textContent = formatRemaining(remaining);

    if (remaining <= 0) onExpired?.();
  };

  render();
  timerHandle = setInterval(render, 1000);
}
