import {
  auth, db, functions, signInWithEmailAndPassword, signOut, httpsCallable,
  collection, onSnapshot, query, where,
  createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, onAuthStateChanged
} from "./firebase.js";
import { normalizeMatric, normalizeCourse, isValidCourseCode } from "./utils.js";
import { subscribeToAttendanceSession, clearSession, isSessionActive } from "./session.js";
import { showAttendanceLink } from "./qr.js";

let unsubscribeAttendance = null;
let unsubscribeSession = null;
let allData = [];
let authMode = "signin";

const $ = id => document.getElementById(id);

export function initAdmin() {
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
  $("deployTimerBtn").addEventListener("click", deployConfiguredSession);
  $("stopAttendanceBtn").addEventListener("click", stopAttendanceSession);
  $("saveLocationBtn").addEventListener("click", saveLocation);
  $("captureLocationBtn").addEventListener("click", captureLocation);
  $("exportPdfBtn").addEventListener("click", exportPDF);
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
    $("loginBox").style.display = "block";
  });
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
    $("status").textContent = "Attendance link copied.";
  } catch {
    $("status").textContent = "Copy the link shown under the QR code.";
  }
}

export function showWorkspaceSession(session) {
  if (!auth.currentUser) return;
  const active = isSessionActive();
  $("sessionStatus").textContent = active
    ? `✅ ATTENDANCE IS ACTIVE · ${session.courseCode}`
    : "❌ ATTENDANCE IS CLOSED";
  $("sessionStatus").style.color = active ? "#2ecc71" : "red";
}

async function openWorkspace() {
  $("loginBox").style.display = "none";
  $("attendanceView").style.display = "block";
  $("dashboard").style.display = "block";
  $("adminControls").style.display = "block";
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
    alert("Unable to verify your account. Please sign out and sign in again.");
  }
}

async function logoutAdmin() {
  const logoutButton = $("logoutAdminBtn");

  if (logoutButton.disabled) return;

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
  $("loginBox").style.display = "block";
  $("loginMsg").textContent = "";
  logoutButton.disabled = false;
}

async function deployConfiguredSession() {
  const durationMinutes = Number($("attendanceDuration").value);
  const courseCode = normalizeCourse($("sessionCourse").value);
  if (!isValidCourseCode(courseCode)) {
    alert("Enter the course code first, e.g. CSC303 or CSC 303.");
    return;
  }
  if (!confirm(`Start a ${courseCode} attendance session using your saved lecture location?`)) return;
  $("deployTimerBtn").disabled = true;
  try {
    const result = await httpsCallable(functions, "resetAttendanceSession")({ durationMinutes });
    alert(result.data?.message || "ATTENDANCE SYSTEM ACTIVATED");
  } catch (error) {
    console.error(error);
    alert(error?.message || "Unable to activate attendance.");
  } finally {
    $("deployTimerBtn").disabled = false;
  }
}

async function stopAttendanceSession() {
  if (!confirm("Stop the active attendance session immediately? Students will no longer be able to submit attendance.")) return;
  $("stopAttendanceBtn").disabled = true;
  try {
    const result = await httpsCallable(functions, "stopAttendanceSession")({});
    alert(result.data?.message || "Attendance session stopped.");
  } catch (error) {
    console.error(error);
    alert(error?.message || "Unable to stop attendance.");
  } finally {
    $("stopAttendanceBtn").disabled = false;
  }
}

function captureLocation() {
  if (!navigator.geolocation) {
    alert("Location services are not supported by this browser.");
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
    alert(`Location captured. Estimated GPS accuracy: ${Math.round(position.coords.accuracy)} metres.`);
  }, error => {
    $("captureLocationBtn").disabled = false;
    $("captureLocationBtn").textContent = "Use My Current Location";
    alert(error.message || "Unable to get your current location.");
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
}

async function saveLocation() {
  const lat = Number($("locationLat").value);
  const lon = Number($("locationLon").value);
  const radiusMeters = Number($("locationRadius").value);
  const label = $("locationLabel").value.trim();
  try {
    await verifyAdmin();
    const result = await httpsCallable(functions, "updateAttendanceLocation")({
      lat, lon, radiusMeters, label
    });
    await loadLocationSettings();
    alert(result.data?.message || "Attendance location saved.");
  } catch (error) {
    console.error(error);
    alert(error?.message || "Unable to save attendance location.");
  }
}

async function loadLocationSettings() {
  try {
    await verifyAdmin();
    const result = await httpsCallable(functions, "getAttendanceAdminSettings")({});
    const location = result.data?.location;
    if (!location) {
      $("locationStatus").textContent = "No saved lecture location yet. Enter coordinates or capture the current location.";
      return;
    }
    $("locationLat").value = location.lat;
    $("locationLon").value = location.lon;
    const allowedRadii = [20, 30, 40, 50];
    const savedRadius = Number(location.radiusMeters);
    const hasSupportedRadius = allowedRadii.includes(savedRadius);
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
    renderGrouped(allData);
  }, error => {
    console.error(error);
    $("loginMsg").textContent = "Unable to load attendance.";
  });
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
      courseTd.textContent = record.course || "";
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

function searchData() {
  const value = normalizeMatric($("search").value);
  if (!value) return renderGrouped(allData);

  renderGrouped(
    allData.filter(record =>
      normalizeMatric(record.matric).includes(value)
    )
  );
}

async function deleteRecord(id) {
  if (!confirm("Delete this attendance record?")) return;

  try {
    await httpsCallable(functions, "deleteAttendance")({
      attendanceId: id
    });
  } catch (error) {
    console.error(error);
    alert(error?.message || "Unable to delete attendance.");
  }
}

async function deleteAllRecords() {
  if (!allData.length) {
    alert("No attendance records available.");
    return;
  }

  const confirmed = confirm(
    `Are you sure you want to delete ALL ${allData.length} attendance records?`
  );

  if (!confirmed) return;

  try {
    const result = await httpsCallable(functions, "deleteAllAttendance")({});
    alert(
      `${result.data?.deletedCount ?? 0} attendance record(s) deleted successfully.`
    );
  } catch (error) {
    console.error(error);
    alert(error?.message || "Unable to delete all attendance records.");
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
    alert("No attendance data available");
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
    alert("Unable to export Excel report.");
  }
}

async function exportPDF() {
  if (!allData.length) {
    alert("No attendance data available");
    return;
  }

  try {
    await loadScriptOnce(
      "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
      "jspdf-library"
    );

    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF();
    let y = 10;

    pdf.setFontSize(14);
    pdf.text("CYBER ATTENDANCE REPORT", 10, y);
    y += 10;

    for (const record of getExportRows()) {
      const line = `${normalizeMatric(record.matric)} | ${record.name} | ${record.department} | ${record.course} | ${record.time}`;
      const wrapped = pdf.splitTextToSize(line, 185);

      if (y > 270) {
        pdf.addPage();
        y = 10;
      }

      pdf.setFontSize(9);
      pdf.text(wrapped, 10, y);
      y += 5 * wrapped.length;
    }

    pdf.save("Cyber_Attendance_Report.pdf");
  } catch (error) {
    console.error(error);
    alert("Unable to export PDF report.");
  }
}
