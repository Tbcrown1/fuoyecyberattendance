import { httpsCallable, functions } from "./firebase.js";
import { initAdmin } from "./admin.js";
import { subscribeToAttendanceSession, getSession, isSessionActive, startTimer } from "./session.js";
import {
  normalizeName, normalizeMatric, normalizeDepartment,
  normalizeFaculty, normalizeCourse, getDeviceId, withinSchoolRadius
} from "./utils.js";

const $ = id => document.getElementById(id);
const btn = $("btn");
const status = $("status");
const timer = $("timer");
const sessionStatus = $("sessionStatus");

let session = null;

function setInputsEnabled(enabled) {
  ["name", "matric", "department", "faculty", "course"].forEach(id => {
    $(id).disabled = !enabled;
  });
  btn.disabled = !enabled;
}

function updateSessionUI(next) {
  session = next;

  if (isSessionActive()) {
    sessionStatus.textContent = "✅ ATTENDANCE IS ACTIVE";
    sessionStatus.style.color = "#2ecc71";
    setInputsEnabled(true);
  } else {
    sessionStatus.textContent = "❌ ATTENDANCE IS CLOSED";
    sessionStatus.style.color = "red";
    setInputsEnabled(false);
  }
}

function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Location is not supported on this device."));
      return;
    }

    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 0
    });
  });
}

async function markAttendance() {
  if (!getSession() || !isSessionActive()) {
    status.textContent = "❌ LINK EXPIRED";
    return;
  }

  const name = normalizeName($("name").value);
  const matric = normalizeMatric($("matric").value);
  const department = normalizeDepartment($("department").value);
  const faculty = normalizeFaculty($("faculty").value);
  const course = normalizeCourse($("course").value);

  if (!name || !matric || !department || !faculty || !course) {
    alert("Fill all fields");
    return;
  }

  btn.disabled = true;
  status.textContent = "Checking location...";

  try {
    const position = await getPosition();
    const latitude = position.coords.latitude;
    const longitude = position.coords.longitude;

    // Fast client-side pre-check. The server repeats this check authoritatively.
    if (!withinSchoolRadius(latitude, longitude)) {
      status.textContent = "❌ Outside School Range";
      return;
    }

    status.textContent = "Submitting attendance...";

    const submit = httpsCallable(functions, "submitAttendance");
    const result = await submit({
      name,
      matric,
      department,
      faculty,
      course,
      latitude,
      longitude,
      deviceId: getDeviceId()
    });

    status.textContent = "✅ Attendance Recorded Successfully";
    alert(result.data?.message || "ATTENDANCE SUBMITTED SUCCESSFULLY");

    ["name", "matric", "department", "faculty", "course"]
      .forEach(id => $(id).value = "");
  } catch (error) {
    console.error(error);
    status.textContent = `❌ ${error?.message || "Unable to submit attendance."}`;
  } finally {
    if (isSessionActive()) btn.disabled = false;
  }
}

btn.addEventListener("click", markAttendance);
initAdmin();

subscribeToAttendanceSession(next => {
  session = next;
  updateSessionUI(next);
});

startTimer(timer, () => {
  updateSessionUI(getSession());
});
