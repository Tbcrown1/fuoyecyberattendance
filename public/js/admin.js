import {
  auth, db, functions, signInWithEmailAndPassword, signOut, httpsCallable,
  collection, onSnapshot, query, where,
  createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, onAuthStateChanged
} from "./firebase.js";
import { normalizeMatric, normalizeCourse, isValidCourseCode } from "./utils.js";
import { subscribeToAttendanceSession, clearSession, isSessionActive } from "./session.js";
import { showAttendanceLink } from "./qr.js";
import { showDialog } from "./dialog.js";
import { initLegalLinks } from "./legal.js";
import { buildPdf, buildDocx } from "./reports.js";

let unsubscribeAttendance = null;
let unsubscribeSession = null;
let allData = [];
let authMode = "signin";
const RETENTION_DAYS = 14; // matches the clean-up job in functions/src/index.ts
let savedLocation = null;
let wasActive = false;

const notify = (title, message, tone = "info") => showDialog({ title, message, tone });

const $ = id => document.getElementById(id);

export function initAdmin() {
  initLegalLinks();
  $("authForm").addEventListener("submit", event => {
    event.preventDefault();
    if (authMode === "register") register();
    else if (authMode === "forgot") resetPassword();
    else login();
  });
  $("showRegisterBtn").addEventListener("click", () => setAuthMode("register"));
  $("showForgotBtn").addEventListener("click", () => setAuthMode("forgot"));
  $("showSignInBtn").addEventListener("click", () => setAuthMode("signin"));
  $("toggleAdminPassword").addEventListener("click", toggleAdminPasswordVisibility);
  $("viewDashboardBtn").addEventListener("click", openAdminDashboard);
  $("logoutAdminBtn").addEventListener("click", logoutAdmin);
  $("refreshLocationBtn").addEventListener("click", loadLocationSettings);
  $("adminSessionBtn").addEventListener("click", () => {
    $("adminControls").style.display = "block";
    $("adminControls").scrollIntoView({ behavior: "smooth", block: "center" });
  });
  $("copyLinkBtn").addEventListener("click", copyAttendanceLink);
  $("deleteAllBtn").addEventListener("click", deleteAllRecords);
  $("resetStudentBtn").addEventListener("click", resetStudentDetails);
  $("deployTimerBtn").addEventListener("click", deployConfiguredSession);
  $("stopAttendanceBtn").addEventListener("click", stopAttendanceSession);
  $("saveLocationBtn").addEventListener("click", saveLocation);
  $("captureLocationBtn").addEventListener("click", captureLocation);
  $("exportPdfBtn").addEventListener("click", exportPDF);
  $("exportWordBtn").addEventListener("click", exportWord);
  $("exportExcelBtn").addEventListener("click", exportExcel);
  $("search").addEventListener("input", searchData);
  $("dashboard").addEventListener("click", event => {
    const id = event.target?.dataset?.deleteId;
    if (id) deleteRecord(id);
  });

  // Restore an existing verified sign-in once, otherwise show the sign-in page.
  const stop = onAuthStateChanged(auth, async user => {
    stop();
    if (user?.emailVerified) {
      try {
        await verifyAdmin();
        await openWorkspace();
        return;
      } catch (error) {
        console.error(error);
      }
    }
    showSignInPage();
  });
}

function showSignInPage() {
  $("loginBox").style.display = "block";
  $("legalLinks").hidden = false;
}

function setAuthMode(mode) {
  authMode = mode;
  const titles = { signin: "Lecturer Sign In", register: "Lecturer Registration", forgot: "Reset Password" };
  const actions = { signin: "Sign In", register: "Register", forgot: "Send Reset Link" };
  $("authHeading").textContent = titles[mode];
  $("adminLoginBtn").textContent = actions[mode];
  $("passwordField").hidden = mode === "forgot";
  $("adminPassConfirm").hidden = mode !== "register";
  $("adminPass").autocomplete = mode === "register" ? "new-password" : "current-password";
  $("showRegisterBtn").hidden = mode !== "signin";
  $("showForgotBtn").hidden = mode !== "signin";
  $("showSignInBtn").hidden = mode === "signin";
  clearPasswords();
  $("loginMsg").textContent = "";
}

function clearPasswords() {
  $("adminPass").value = "";
  $("adminPass").type = "password";
  $("adminPassConfirm").value = "";
  $("toggleAdminPassword").setAttribute("aria-label", "Show password");
  $("toggleAdminPassword").setAttribute("aria-pressed", "false");
}

async function register() {
  const email = $("adminEmail").value.trim();
  const password = $("adminPass").value;
  const button = $("adminLoginBtn");

  if (!email || !password) {
    $("loginMsg").textContent = "Enter your email and a password.";
    return;
  }
  if (password.length < 8) {
    $("loginMsg").textContent = "Use a password of at least 8 characters.";
    return;
  }
  if (password !== $("adminPassConfirm").value) {
    $("loginMsg").textContent = "The two passwords do not match.";
    return;
  }
  if (button.disabled) return;
  button.disabled = true;

  try {
    const { user } = await createUserWithEmailAndPassword(auth, email, password);
    await sendEmailVerification(user);
    await signOut(auth);
    setAuthMode("signin");
    $("loginMsg").textContent = "Account created. Open the verification link sent to your email, then sign in.";
  } catch (error) {
    console.error("Registration failed:", error);
    await signOut(auth).catch(() => {});
    $("loginMsg").textContent = error?.code === "auth/invalid-email"
      ? "Enter a valid email address."
      : "Registration failed. If you already have an account, sign in or reset your password.";
  } finally {
    button.disabled = false;
  }
}

async function resetPassword() {
  const email = $("adminEmail").value.trim();
  const button = $("adminLoginBtn");

  if (!email) {
    $("loginMsg").textContent = "Enter your email address.";
    return;
  }
  if (button.disabled) return;
  button.disabled = true;

  try {
    await sendPasswordResetEmail(auth, email);
  } catch (error) {
    console.error("Password reset failed:", error);
  } finally {
    button.disabled = false;
  }
  // Same message either way, so the page does not reveal which emails are registered.
  $("loginMsg").textContent = "If an account exists for that email, a password reset link has been sent.";
}

function attendanceLink() {
  const url = new URL(window.location.origin + window.location.pathname);
  url.searchParams.set("l", auth.currentUser.uid);
  return url.href;
}

async function copyAttendanceLink() {
  try {
    await navigator.clipboard.writeText(attendanceLink());
    await notify("Link Copied", "Share it only with your class. Anyone with the link can open your attendance form.", "success");
  } catch {
    await notify("Copy Not Available", "Copy the link shown under the QR code.");
  }
}

export function showWorkspaceSession(session) {
  if (!auth.currentUser) return;
  const active = isSessionActive();
  $("sessionStatus").textContent = active
    ? `✅ ATTENDANCE IS ACTIVE · ${session.courseCode}`
    : "❌ ATTENDANCE IS CLOSED";
  $("sessionStatus").style.color = active ? "#2ecc71" : "red";
  if (wasActive && !active) {
    void notify("Attendance Closed", "Students can no longer submit. Check your records below.");
  }
  wasActive = active;
}

async function openWorkspace() {
  $("loginBox").style.display = "none";
  $("legalLinks").hidden = true;
  $("attendanceView").style.display = "block";
  $("dashboard").style.display = "block";
  $("adminControls").style.display = "block";
  $("shareHeading").hidden = false;
  $("signedInAs").textContent = `Signed in as ${auth.currentUser.email}`;
  $("signedInAs").hidden = false;
  ["adminSessionBtn", "viewDashboardBtn", "copyLinkBtn"].forEach(id => { $(id).hidden = false; });
  showAttendanceLink(attendanceLink());
  unsubscribeSession?.();
  unsubscribeSession = subscribeToAttendanceSession(auth.currentUser.uid, showWorkspaceSession);
  await loadLocationSettings();
  loadData();
}

function waitForAuthPopup(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function showAdminAuthPopup(state, message, title) {
  const popup = $("adminAuthPopup");
  const card = popup.querySelector(".admin-auth-card");
  const spinner = $("adminAuthSpinner");
  const check = $("adminAuthCheck");

  popup.classList.add("show");
  popup.setAttribute("aria-hidden", "false");
  card.classList.remove("success", "error");

  if (state === "loading") {
    spinner.hidden = false;
    check.hidden = true;
    $("adminAuthTitle").textContent = title || "Authenticating...";
    $("adminAuthMessage").textContent = message;
    return;
  }

  spinner.hidden = true;
  check.hidden = false;

  if (state === "success") {
    card.classList.add("success");
    check.textContent = "✓";
    $("adminAuthTitle").textContent = title || "Verified — Access Granted";
  } else {
    card.classList.add("error");
    check.textContent = "×";
    $("adminAuthTitle").textContent = title || "Access Denied";
  }

  $("adminAuthMessage").textContent = message;
}

function toggleAdminPasswordVisibility() {
  const password = $("adminPass");
  const toggle = $("toggleAdminPassword");
  const isHidden = password.type === "password";

  password.type = isHidden ? "text" : "password";
  toggle.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
  toggle.setAttribute("aria-pressed", String(isHidden));
}
function hideAdminAuthPopup() {
  const popup = $("adminAuthPopup");
  popup.classList.remove("show");
  popup.setAttribute("aria-hidden", "true");
}

async function login() {
  const email = $("adminEmail").value.trim();
  const password = $("adminPass").value;
  const loginButton = $("adminLoginBtn");

  if (!email || !password) {
    $("loginMsg").textContent = "Enter your email and password.";
    return;
  }

  if (loginButton.disabled) return;

  loginButton.disabled = true;
  $("loginMsg").textContent = "";

  showAdminAuthPopup(
    "loading",
    "Please wait while we verify your credentials."
  );

  let failureMessage = "Your email or password could not be verified.";

  try {
    const { user } = await signInWithEmailAndPassword(auth, email, password);
    if (!user.emailVerified) {
      failureMessage = "Verify your email first. Check your inbox and spam folder for the link.";
      await sendEmailVerification(user).catch(error => console.warn(error));
      throw new Error("Email not verified.");
    }
    await user.getIdToken(true);
    await verifyAdmin();

    showAdminAuthPopup(
      "success",
      "Your lecturer account has been verified successfully."
    );

    await waitForAuthPopup(800);

    hideAdminAuthPopup();
    $("loginMsg").textContent = "";
    clearPasswords();

    await openWorkspace();
  } catch (error) {
    console.error("Lecturer login failed:", error);

    await signOut(auth).catch(signOutError => {
      console.error("Sign-out failed:", signOutError);
    });

    showAdminAuthPopup("error", failureMessage);

    await waitForAuthPopup(1200);

    hideAdminAuthPopup();
    $("loginMsg").textContent = failureMessage;
  } finally {
    loginButton.disabled = false;
  }
}
async function verifyAdmin() {
  await httpsCallable(functions, "getAdminStatus")({});
}

async function openAdminDashboard() {
  try {
    await verifyAdmin();
    $("dashboard").style.display = "block";
    loadData();
    $("dashboard").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    console.error(error);
    await notify("Session Problem", "Unable to verify your account. Please sign out and sign in again.", "error");
  }
}

async function logoutAdmin() {
  const logoutButton = $("logoutAdminBtn");

  if (logoutButton.disabled) return;

  const confirmed = await showDialog({
    title: "Sign Out?",
    message: isSessionActive()
      ? "Your attendance session is still running and will stay open until it expires."
      : "You will need your email and password to sign in again.",
    confirmText: "Sign Out",
    cancelText: "Stay"
  });
  if (!confirmed) return;

  logoutButton.disabled = true;

  showAdminAuthPopup(
    "loading",
    "Please wait while we securely sign you out.",
    "Signing Out..."
  );

  try {
    await signOut(auth);
  } catch (error) {
    console.error("Admin sign-out failed:", error);

    showAdminAuthPopup(
      "error",
      "Sign-out could not be completed. Your dashboard has been left unchanged. Please try again.",
      "Logout Failed"
    );

    await waitForAuthPopup(1400);
    hideAdminAuthPopup();
    logoutButton.disabled = false;
    return;
  }

  unsubscribeAttendance?.();
  unsubscribeAttendance = null;
  allData = [];
  $("data").replaceChildren();
  $("count").textContent = "0";
  $("dashboard").style.display = "none";
  $("adminControls").style.display = "none";

  unsubscribeSession?.();
  unsubscribeSession = null;
  clearSession();
  wasActive = false;
  savedLocation = null;
  $("sessionTitle").value = "";
  $("signedInAs").hidden = true;
  $("attendanceView").style.display = "none";
  ["locationLabel", "locationLat", "locationLon", "sessionCourse", "search"].forEach(id => { $(id).value = ""; });
  $("locationRadius").value = "20";
  $("locationStatus").textContent = "Saved lecture location will appear here after verification.";
  $("status").textContent = "";
  setAuthMode("signin");

  showAdminAuthPopup(
    "success",
    "You have been securely signed out.",
    "Logout Successful"
  );

  await waitForAuthPopup(900);

  hideAdminAuthPopup();
  showSignInPage();
  $("loginMsg").textContent = "";
  logoutButton.disabled = false;
}

async function deployConfiguredSession() {
  const durationMinutes = Number($("attendanceDuration").value);
  const courseCode = normalizeCourse($("sessionCourse").value);
  const courseTitle = $("sessionTitle").value.trim();

  if (!isValidCourseCode(courseCode)) {
    await notify("Check the Course Code", "Use three letters and three numbers, e.g. CYB303 or CYB 303.", "error");
    $("sessionCourse").focus();
    return;
  }
  if (!savedLocation) {
    await notify("Save Your Location First", "Complete step 1: capture the lecture location and press Save Lecture Location.", "error");
    return;
  }

  const unsaved = hasUnsavedLocation();
  const confirmed = await showDialog({
    title: `Start ${courseCode.replace(" ", "")}?`,
    message: `${courseTitle ? courseTitle + "\n" : ""}Duration: ${durationMinutes} minutes\n`
      + `Location: ${savedLocation.label || "Lecture location"}, radius ${savedLocation.radiusMeters} m`
      + (unsaved ? "\n\nYou have location changes that are NOT saved. The saved location above will be used." : "")
      + "\n\nMake sure you are at that location now.",
    confirmText: "Start Attendance",
    cancelText: "Cancel"
  });
  if (!confirmed) return;

  $("deployTimerBtn").disabled = true;
  try {
    await httpsCallable(functions, "resetAttendanceSession")({ durationMinutes, courseCode, courseTitle });
    await notify("Attendance Started", "Now share the link or show the QR code to your class (step 3).\n\nExport the records soon: they are deleted after 14 days.", "success");
    $("attendanceQr").scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (error) {
    console.error(error);
    await notify("Attendance Did Not Start", error?.message || "Unable to activate attendance.", "error");
  } finally {
    $("deployTimerBtn").disabled = false;
  }
}

function hasUnsavedLocation() {
  return Number($("locationLat").value) !== Number(savedLocation?.lat)
    || Number($("locationLon").value) !== Number(savedLocation?.lon)
    || Number($("locationRadius").value) !== Number(savedLocation?.radiusMeters);
}

async function stopAttendanceSession() {
  if (!isSessionActive()) {
    await notify("Nothing to Stop", "No attendance session is running.");
    return;
  }
  const confirmed = await showDialog({
    title: "Stop Attendance Now?",
    message: "Students who have not submitted will no longer be able to.",
    tone: "danger",
    confirmText: "Stop Attendance",
    cancelText: "Keep Running"
  });
  if (!confirmed) return;

  $("stopAttendanceBtn").disabled = true;
  try {
    await httpsCallable(functions, "stopAttendanceSession")({});
  } catch (error) {
    console.error(error);
    await notify("Could Not Stop", error?.message || "Unable to stop attendance.", "error");
  } finally {
    $("stopAttendanceBtn").disabled = false;
  }
}

function captureLocation() {
  if (!navigator.geolocation) {
    void notify("Location Not Supported", "This browser cannot provide your location.", "error");
    return;
  }
  $("captureLocationBtn").disabled = true;
  $("captureLocationBtn").textContent = "Getting location...";
  navigator.geolocation.getCurrentPosition(position => {
    $("locationLat").value = position.coords.latitude.toFixed(7);
    $("locationLon").value = position.coords.longitude.toFixed(7);
    $("locationLabel").value = $("locationLabel").value || "Current lecture location";
    $("captureLocationBtn").disabled = false;
    $("captureLocationBtn").textContent = "Use My Current Location";
    const accuracy = Math.round(position.coords.accuracy);
    const poor = accuracy > Number($("locationRadius").value);
    void notify(
      poor ? "Location Is Not Very Accurate" : "Location Captured",
      `Estimated accuracy: ${accuracy} metres.`
        + (poor ? "\nStudents may be wrongly rejected. Try again on a phone, outdoors or near a window, or choose a larger radius." : "")
        + "\n\nNot saved yet. Press Save Lecture Location.",
      poor ? "error" : "success"
    );
  }, error => {
    $("captureLocationBtn").disabled = false;
    $("captureLocationBtn").textContent = "Use My Current Location";
    void notify("Turn On Your Location", `${error.message || "Unable to get your current location."}\nSwitch on Location, allow it for this site and try again.`, "error");
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
}

async function saveLocation() {
  if (!$("locationLat").value || !$("locationLon").value) {
    await notify("No Location Yet", "Press Use My Current Location first.", "error");
    return;
  }
  const lat = Number($("locationLat").value);
  const lon = Number($("locationLon").value);
  const radiusMeters = Number($("locationRadius").value);
  const label = $("locationLabel").value.trim();
  try {
    await verifyAdmin();
    await httpsCallable(functions, "updateAttendanceLocation")({
      lat, lon, radiusMeters, label
    });
    await loadLocationSettings();
    await notify(
      "Location Saved",
      isSessionActive()
        ? "The running session keeps its old location. This one applies to your next session."
        : `Radius ${radiusMeters} metres. Continue to step 2.`,
      "success"
    );
  } catch (error) {
    console.error(error);
    await notify("Location Not Saved", error?.message || "Unable to save attendance location.", "error");
  }
}

async function loadLocationSettings() {
  try {
    await verifyAdmin();
    const result = await httpsCallable(functions, "getAttendanceAdminSettings")({});
    const location = result.data?.location;
    savedLocation = location || null;
    if (!location) {
      $("locationStatus").textContent = "No saved lecture location yet. Capture your current location, then save it.";
      return;
    }
    $("locationLat").value = location.lat;
    $("locationLon").value = location.lon;
    const allowedRadii = [20, 30, 40, 50];
    const savedRadius = Number(location.radiusMeters);
    const hasSupportedRadius = allowedRadii.includes(savedRadius);
    if (!hasSupportedRadius) savedLocation = null;
    $("locationRadius").value = hasSupportedRadius ? String(savedRadius) : "20";
    $("locationLabel").value = location.label || "Lecture location";
    $("locationStatus").textContent = hasSupportedRadius
      ? `Saved location: ${location.label || "Lecture location"} · radius ${savedRadius} m`
      : `Saved coordinates found, but the old ${location.radiusMeters} m radius is no longer supported. Select a new radius and save the location before starting attendance.`;
  } catch (error) {
    console.error("Unable to load saved lecture location:", error);
    $("locationStatus").textContent = "Unable to load saved location. Check your sign-in and try again.";
  }
}

function loadData() {
  unsubscribeAttendance?.();

  const q = query(collection(db, "attendance"), where("lecturerId", "==", auth.currentUser.uid));

  unsubscribeAttendance = onSnapshot(q, snapshot => {
    allData = snapshot.docs.map(docSnap => ({
      id: docSnap.id,
      ...docSnap.data()
    }));
    searchData(); // keep any active search while new submissions arrive
    showNextDeletion();
  }, error => {
    console.error(error);
    $("loginMsg").textContent = "Unable to load attendance.";
  });
}

// Tells the lecturer when the oldest record on screen is due to go.
function showNextDeletion() {
  const times = allData.map(record => record.createdAt?.toMillis?.()).filter(Number.isFinite);
  if (!times.length) {
    $("nextDeletion").textContent = "";
    return;
  }
  const due = Math.min(...times) + RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const date = new Intl.DateTimeFormat("en-NG", { dateStyle: "full", timeZone: "Africa/Lagos" }).format(due);
  $("nextDeletion").textContent = due <= Date.now()
    ? "Some records are due for deletion now. Export them immediately."
    : `Your oldest record will be deleted on or shortly after ${date}.`;
}

function groupAndSort(records) {
  const groups = new Map();

  for (const record of records) {
    const matric = normalizeMatric(record.matric);

    if (!groups.has(matric)) {
      groups.set(matric, {
        matric,
        name: record.name || "",
        department: record.department || "",
        faculty: record.faculty || "",
        records: []
      });
    }

    groups.get(matric).records.push(record);
  }

  return [...groups.values()]
    .sort((a, b) => a.matric.localeCompare(b.matric));
}

function renderGrouped(records) {
  const table = $("data");
  table.replaceChildren();

  const groups = groupAndSort(records);
  let count = 0;

  for (const student of groups) {
    student.records.sort((a, b) =>
      String(a.courseNormalized || a.course).localeCompare(
        String(b.courseNormalized || b.course)
      )
    );

    student.records.forEach((record, recordIndex) => {
      count++;

      const tr = document.createElement("tr");

      if (recordIndex === 0) {
        const nameTd = document.createElement("td");
        nameTd.textContent = student.name;
        nameTd.rowSpan = student.records.length;
        tr.appendChild(nameTd);

        const matricTd = document.createElement("td");
        matricTd.textContent = student.matric;
        matricTd.rowSpan = student.records.length;
        tr.appendChild(matricTd);

        const departmentTd = document.createElement("td");
        departmentTd.textContent = student.department;
        departmentTd.rowSpan = student.records.length;
        tr.appendChild(departmentTd);
      }

      const courseTd = document.createElement("td");
      courseTd.textContent = record.courseTitle ? `${record.course} – ${record.courseTitle}` : record.course || "";
      tr.appendChild(courseTd);

      const timeTd = document.createElement("td");
      timeTd.textContent = record.time || "";
      tr.appendChild(timeTd);

      const actionTd = document.createElement("td");
      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.textContent = "X";
      deleteButton.dataset.deleteId = record.id;
      deleteButton.style.background = "#e74c3c";
      actionTd.appendChild(deleteButton);
      tr.appendChild(actionTd);

      table.appendChild(tr);
    });
  }

  $("count").textContent = count;
}

// Ignores case, accents and word order: "ade tolu" finds "TOLÚ ADÉ".
const searchable = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();

function searchData() {
  const words = searchable($("search").value).split(/\s+/).filter(Boolean);
  const matches = words.length
    ? allData.filter(record => {
        const text = searchable(`${record.name} ${record.matric}`);
        return words.every(word => text.includes(word));
      })
    : allData;
  renderGrouped(matches);
  $("searchStatus").textContent = !words.length ? ""
    : matches.length ? `${matches.length} of ${allData.length} record(s) match.`
    : "No name or matric number matches your search.";
}

async function deleteRecord(id) {
  const record = allData.find(item => item.id === id);
  const confirmed = await showDialog({
    title: "Delete This Record?",
    message: `${record?.name || ""} · ${record?.matric || ""} · ${record?.course || ""}\nThis cannot be undone.`,
    tone: "danger",
    confirmText: "Delete",
    cancelText: "Cancel"
  });
  if (!confirmed) return;

  try {
    await httpsCallable(functions, "deleteAttendance")({
      attendanceId: id
    });
  } catch (error) {
    console.error(error);
    await notify("Not Deleted", error?.message || "Unable to delete attendance.", "error");
  }
}

async function resetStudentDetails() {
  const matric = await showDialog({
    title: "Reset a Student",
    message: "Use this when a student is told their details do not match, or their phone belongs to another student.\n\nFirst confirm who they are. Their saved name and phone link in your workspace will be cleared. Attendance records are not changed.",
    askText: "Matric number",
    confirmText: "Reset Student",
    cancelText: "Cancel"
  });
  if (!matric) return;

  try {
    const result = await httpsCallable(functions, "resetStudent")({ matric });
    if (result.data?.removed) {
      await notify("Student Reset", `${matric.toUpperCase()} can now submit again with the correct details.`, "success");
    } else {
      await notify("Nothing Saved", `No details are saved for ${matric.toUpperCase()} in your workspace. Check the matric number.`);
    }
  } catch (error) {
    console.error(error);
    await notify("Not Reset", error?.message || "Unable to reset this student.", "error");
  }
}

async function deleteAllRecords() {
  if (!allData.length) {
    await notify("No Records", "No attendance records available.");
    return;
  }

  const confirmed = await showDialog({
    title: "Delete ALL Records?",
    message: `This permanently removes ${allData.length} attendance record(s) for all your courses.\nExport a PDF or Excel copy first.`,
    tone: "danger",
    confirmText: "Delete All",
    cancelText: "Cancel",
    requireText: "DELETE"
  });
  if (!confirmed) return;

  try {
    const result = await httpsCallable(functions, "deleteAllAttendance")({});
    $("nextDeletion").textContent = "";
    await notify("Records Deleted", `${result.data?.deletedCount ?? 0} attendance record(s) deleted.`, "success");
  } catch (error) {
    console.error(error);
    await notify("Not Deleted", error?.message || "Unable to delete all attendance records.", "error");
  }
}

function getExportRows() {
  return allData
    .slice()
    .sort((a, b) =>
      normalizeMatric(a.matric).localeCompare(normalizeMatric(b.matric)) ||
      String(a.courseNormalized || a.course)
        .localeCompare(String(b.courseNormalized || b.course))
    );
}

function loadScriptOnce(src, id) {
  return new Promise((resolve, reject) => {
    const existing = document.getElementById(id);
    const isLoaded = () => id === "sheetjs-library" ? Boolean(window.XLSX) : Boolean(window.jspdf);

    if (existing) {
      if (existing.dataset.loaded === "true" || isLoaded()) {
        resolve();
        return;
      }
      if (existing.dataset.failed === "true") {
        reject(new Error("The export library failed to load. Refresh the page and try again."));
        return;
      }
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener("error", () => reject(new Error("Unable to load export library.")), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.id = id;
    script.src = src;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => {
      script.dataset.failed = "true";
      reject(new Error("Unable to load export library."));
    };
    document.head.appendChild(script);
  });
}

async function exportExcel() {
  if (!allData.length) {
    await notify("Export", "No attendance data available");
    return;
  }

  try {
    await loadScriptOnce(
      "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js",
      "sheetjs-library"
    );

    const rows = getExportRows().map((record, index) => ({
      No: index + 1,
      "Full Name": record.name,
      "Matric Number": normalizeMatric(record.matric),
      Department: record.department,
      Faculty: record.faculty,
      "Course Code": record.course,
      "Course Title": record.courseTitle || "",
      Time: record.time,
      Latitude: record.latitude,
      Longitude: record.longitude
    }));

    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(workbook, worksheet, "Attendance");
    XLSX.writeFile(workbook, "Cyber_Attendance_Report.xlsx");
  } catch (error) {
    console.error(error);
    await notify("Export", "Unable to export Excel report.");
  }
}

function downloadFile(bytes, type, filename) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function exportReport(label, build, type, extension) {
  if (!allData.length) {
    await notify("Export", "No attendance data available");
    return;
  }
  try {
    downloadFile(build(allData), type, `Cyber_Attendance_Report.${extension}`);
  } catch (error) {
    console.error(error);
    await notify("Export", `Unable to export ${label} report.`, "error");
  }
}

const exportPDF = () => exportReport("PDF", buildPdf, "application/pdf", "pdf");
const exportWord = () => exportReport("Word", buildDocx,
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx");
