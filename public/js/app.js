import { httpsCallable, functions } from "./firebase.js";
import { initAdmin, showWorkspaceSession } from "./admin.js";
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

  pendingAttendance = {
    ...details,
    sessionId: getSession().sessionId,
    requestId: generateRequestId()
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

    const submit = httpsCallable(functions, "submitAttendance");

    const result = await submit({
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

    if (!result.data?.duplicate) showSuccessPopup();

    status.textContent =
      result.data?.message || "ATTENDANCE SUBMITTED SUCCESSFULLY";

    ["name", "matric", "department", "faculty"]
      .forEach(id => {
        $(id).value = "";
      });

    hideReview();
    pendingAttendance = null;

  } catch (error) {
    console.error(error);

    const message =
      error?.message ||
      "Unable to submit attendance. Please try again.";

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
