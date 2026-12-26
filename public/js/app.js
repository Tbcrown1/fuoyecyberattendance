import { httpsCallable, functions } from "./firebase.js";
import { initAdmin, showWorkspaceSession } from "./admin.js";
import { showDialog } from "./dialog.js";
import { initLegalLinks } from "./legal.js";
import { showAttendanceLink } from "./qr.js";
import {
  subscribeToAttendanceSession,
  getSession,
  isSessionActive,
  startTimer
} from "./session.js";

import {
  normalizeName,
  normalizeMatric,
  normalizeDepartment,
  normalizeFaculty,
  normalizeCourse,
  isValidCourseCode,
  getDeviceId
} from "./utils.js";

const $ = id => document.getElementById(id);

// A shared link (?l=<lecturer id>) opens the student form; otherwise the lecturer portal.
const lecturerId = new URLSearchParams(window.location.search).get("l");

const form = $("attendanceForm");
const btn = $("btn");
const status = $("status");
const timer = $("timer");
const sessionStatus = $("sessionStatus");

const reviewBox = $("reviewBox");
const reviewStatus = $("reviewStatus");
const finalSubmitBtn = $("finalSubmitBtn");
const editAttendanceBtn = $("editAttendanceBtn");

let session = null;
let pendingAttendance = null;
let submissionInProgress = false;
let lastRequest = null;
let locationPromptShown = false;

function setInputsEnabled(enabled) {
  ["name", "matric", "department", "faculty", "course"].forEach(id => {
    $(id).disabled = !enabled;
  });

  btn.disabled = !enabled;
}

function updateSessionUI(next) {
  session = next;
  $("course").value = next?.courseCode || "";
  $("courseTitle").value = next?.courseTitle || "";
  $("courseTitle").hidden = !next?.courseTitle;

  // Drop a pending review that belongs to an earlier session.
  if (pendingAttendance && pendingAttendance.sessionId !== next?.sessionId) {
    hideReview();
    pendingAttendance = null;
  }

  if (isSessionActive()) {
    sessionStatus.textContent = "✅ ATTENDANCE IS ACTIVE";
    sessionStatus.style.color = "#2ecc71";
    setInputsEnabled(true);
    void promptForLocation();
  } else {
    sessionStatus.textContent = "❌ ATTENDANCE IS CLOSED";
    sessionStatus.style.color = "red";
    setInputsEnabled(false);

    if (reviewBox.style.display !== "none") {
      reviewBox.style.display = "none";
      pendingAttendance = null;
    }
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

const LOCATION_HELP = "1. Switch on Location (GPS) on your phone.\n2. When the browser asks, tap Allow.\n3. If you blocked it before, open the site settings and allow Location.\n4. If you opened this link inside WhatsApp, open it in Chrome or Safari.";

// Asks once, early, so students are not stuck at the moment of submitting.
async function promptForLocation() {
  if (locationPromptShown) return;
  locationPromptShown = true;
  try {
    const permission = await navigator.permissions?.query({ name: "geolocation" });
    if (permission?.state === "granted") return;
  } catch {
    // Older browsers cannot report the permission; show the notice anyway.
  }
  const allow = await showDialog({
    title: "Turn On Your Location",
    message: `Your location is needed to submit attendance.\n\n${LOCATION_HELP}`,
    confirmText: "Enable Location",
    cancelText: "Later"
  });
  if (!allow) return;
  try {
    await getPosition();
  } catch (error) {
    await showLocationProblem(error);
  }
}

function showLocationProblem(error) {
  const reason = error?.code === 1 ? "Location permission is blocked."
    : error?.code === 3 ? "Finding your location took too long."
    : "Your location could not be found.";
  return showDialog({ title: "Turn On Your Location", message: `${reason}\n\n${LOCATION_HELP}`, tone: "error" });
}

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const NETWORK_ERRORS = ["functions/unavailable", "functions/deadline-exceeded", "functions/internal"];

// Retries dropped connections with the SAME request ID, which the server treats as one submission.
async function sendAttendance(payload) {
  const submit = httpsCallable(functions, "submitAttendance", { timeout: 20000 });
  for (let attempt = 1; ; attempt++) {
    try {
      const result = await submit(payload);
      return { ...result.data, retried: attempt > 1 };
    } catch (error) {
      if (!NETWORK_ERRORS.includes(error?.code) || attempt === 3) throw error;
      reviewStatus.textContent = `Weak network. Trying again (${attempt + 1} of 3)...`;
      await wait(attempt * 2000);
    }
  }
}

function generateRequestId() {
  if (crypto?.randomUUID) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function collectAttendanceDetails() {
  return {
    name: normalizeName($("name").value),
    matric: normalizeMatric($("matric").value),
    department: normalizeDepartment($("department").value),
    faculty: normalizeFaculty($("faculty").value),
    course: normalizeCourse($("course").value)
  };
}

function validateDetails(details) {
  if (
    !details.name ||
    !details.matric ||
    !details.department ||
    !details.faculty ||
    !details.course
  ) {
    return "Please fill in all attendance fields.";
  }

  if (!isValidCourseCode(details.course)) {
    return "Invalid course code. Use three letters and three digits, e.g. CSC303 or CSC 303.";
  }

  // Store one canonical form so CSC303 and CSC 303 share the same duplicate key.
  details.course = details.course.replace(" ", "");
  return null;
}

function showReview(details) {
  $("reviewName").textContent = details.name;
  $("reviewMatric").textContent = details.matric;
  $("reviewDepartment").textContent = details.department;
  $("reviewFaculty").textContent = details.faculty;
  $("reviewCourse").textContent = details.course;
  $("reviewTitle").textContent = session?.courseTitle || "";
  $("reviewTitleRow").hidden = !session?.courseTitle;

  reviewStatus.textContent = "";

  reviewBox.style.display = "block";

  reviewBox.scrollIntoView({
    behavior: "smooth",
    block: "center"
  });
}

function hideReview() {
  reviewBox.style.display = "none";
  reviewStatus.textContent = "";
}

function showSuccessPopup() {
  const popup = $("successPopup");

  popup.classList.add("show");
  popup.setAttribute("aria-hidden", "false");

  window.setTimeout(() => {
    popup.classList.remove("show");
    popup.setAttribute("aria-hidden", "true");
  }, 2200);
}

async function reviewAttendance(event) {
  event.preventDefault();

  if (submissionInProgress) return;

  if (!getSession() || !isSessionActive()) {
    status.textContent = "❌ ATTENDANCE SESSION HAS EXPIRED";
    return;
  }

  const details = collectAttendanceDetails();
  const validationError = validateDetails(details);

  if (validationError) {
    status.textContent = `❌ ${validationError}`;
    return;
  }

  // The same details in the same session keep one request ID, so re-sending cannot duplicate.
  const sessionId = getSession().sessionId;
  const fingerprint = JSON.stringify([sessionId, details]);
  if (lastRequest?.fingerprint !== fingerprint) {
    lastRequest = { fingerprint, requestId: generateRequestId() };
  }

  pendingAttendance = {
    ...details,
    sessionId,
    requestId: lastRequest.requestId
  };

  status.textContent = "";
  showReview(details);
}

function editAttendance() {
  hideReview();

  status.textContent = "You can edit your information before submitting.";

  $("name").focus();
}

async function finalSubmit() {
  if (submissionInProgress) return;

  if (!pendingAttendance) {
    reviewStatus.textContent = "Please review your information first.";
    return;
  }

  if (!getSession() || !isSessionActive()) {
    reviewStatus.textContent = "❌ Attendance session has expired.";
    return;
  }

  submissionInProgress = true;

  finalSubmitBtn.disabled = true;
  editAttendanceBtn.disabled = true;

  reviewStatus.textContent = "Checking your location...";

  try {
    const position = await getPosition();

    const latitude = position.coords.latitude;
    const longitude = position.coords.longitude;

    reviewStatus.textContent = "Submitting attendance securely...";

    const result = await sendAttendance({
      lecturerId,
      name: pendingAttendance.name,
      matric: pendingAttendance.matric,
      department: pendingAttendance.department,
      faculty: pendingAttendance.faculty,
      course: pendingAttendance.course,
      latitude,
      longitude,
      deviceId: getDeviceId(),
      requestId: pendingAttendance.requestId
    });

    reviewStatus.textContent = "";

    if (!result.duplicate || result.retried) showSuccessPopup();

    status.textContent =
      result.message || "ATTENDANCE SUBMITTED SUCCESSFULLY";

    ["name", "matric", "department", "faculty"]
      .forEach(id => {
        $(id).value = "";
      });

    hideReview();
    pendingAttendance = null;

  } catch (error) {
    console.error(error);

    if (typeof error?.code === "number") {
      reviewStatus.textContent = "❌ Location is needed. Turn it on, then press Submit Attendance again.";
      void showLocationProblem(error);
      return;
    }

    const message = NETWORK_ERRORS.includes(error?.code)
      ? "Network problem. Check your connection and press Submit Attendance again. You will not be recorded twice."
      : error?.message || "Unable to submit attendance. Please try again.";

    reviewStatus.textContent = `❌ ${message}`;
  } finally {
    submissionInProgress = false;

    editAttendanceBtn.disabled = false;

    if (isSessionActive()) {
      finalSubmitBtn.disabled = false;
    }
  }
}

form.addEventListener("submit", reviewAttendance);
editAttendanceBtn.addEventListener("click", editAttendance);
finalSubmitBtn.addEventListener("click", finalSubmit);

startTimer(timer, () => {
  if (lecturerId) updateSessionUI(getSession());
  else showWorkspaceSession(getSession());
});

if (lecturerId) {
  $("attendanceView").style.display = "block";
  setInputsEnabled(false);
  // Students see only the Privacy Policy, since it is their data being collected.
  initLegalLinks();
  ["aboutLink", "termsLink", "contactLink"].forEach(id => { $(id).hidden = true; });
  $("legalLinks").hidden = false;
  if (/^[A-Za-z0-9_-]{1,128}$/.test(lecturerId)) {
    subscribeToAttendanceSession(lecturerId, updateSessionUI);
    showAttendanceLink(window.location.href);
  } else {
    status.textContent = "❌ This attendance link is invalid. Ask your lecturer for a new one.";
    $("attendanceQr").hidden = true;
  }
} else {
  form.hidden = true;
  initAdmin();
}
