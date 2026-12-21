import {
  auth, db, functions, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, httpsCallable, doc, onSnapshot
} from "./firebase.js";

const $ = id => document.getElementById(id);
let workspace = null;
let unsubscribeSession = null;
let recordsCursor = null;
let records = [];

function message(id, text) { $(id).textContent = text || ""; }

function setBusy(id, busy, label) {
  const button = $(id);
  if (!button) return;
  if (busy) {
    button.dataset.originalText = button.textContent;
    button.disabled = true;
    if (label) button.textContent = label;
  } else {
    button.disabled = false;
    button.textContent = button.dataset.originalText || button.textContent;
  }
}

async function provisionWorkspace(displayName, department) {
  const result = await httpsCallable(functions, "createLecturerWorkspace")({ displayName, department });
  const profile = await httpsCallable(functions, "getLecturerWorkspace")({});
  workspace = profile.data;
  return result.data;
}

async function openWorkspace() {
  const profile = await httpsCallable(functions, "getLecturerWorkspace")({});
  workspace = profile.data;
  $("lecturerAccess").style.display = "none";
  $("lecturerDashboard").style.display = "block";
  $("lecturerWelcome").textContent = `Welcome, ${workspace.displayName}. This workspace is private to your account.`;
  await loadLocation();
  await loadRecords(true);
  watchSession();
}

async function register(event) {
  event.preventDefault();
  const displayName = $("lecturerName").value.trim();
  const department = $("lecturerDepartment").value.trim();
  const email = $("lecturerEmail").value.trim();
  const password = $("lecturerPassword").value;
  if (!displayName || !department || !email || password.length < 6) {
    message("lecturerAccessMessage", "Enter your name, department, valid email and a password of at least 6 characters.");
    return;
  }
  setBusy("lecturerRegisterBtn", true, "Creating your workspace...");
  message("lecturerAccessMessage", "Creating your secure lecturer account. Please wait.");
  try {
    await createUserWithEmailAndPassword(auth, email, password);
    await provisionWorkspace(displayName, department);
    message("lecturerAccessMessage", "Your workspace is ready.");
    await openWorkspace();
  } catch (error) {
    console.error("Lecturer registration failed:", error);
    if (auth.currentUser) {
      $("lecturerRecoverWorkspaceBtn").hidden = false;
      message("lecturerAccessMessage", "Your account was created and remains signed in, but workspace setup did not finish. Confirm your name and department above, then choose Complete Workspace Setup.");
    } else {
      message("lecturerAccessMessage", error?.code === "auth/email-already-in-use"
        ? "This email already has an account. Use the sign-in section instead."
        : (error?.message || "Unable to create your workspace. Please try again."));
    }
  } finally {
    setBusy("lecturerRegisterBtn", false);
  }
}

async function login(event) {
  event.preventDefault();
  const email = $("lecturerLoginEmail").value.trim();
  const password = $("lecturerLoginPassword").value;
  if (!email || !password) {
    message("lecturerAccessMessage", "Enter your email address and password.");
    return;
  }
  setBusy("lecturerLoginBtn", true, "Signing in...");
  message("lecturerAccessMessage", "Verifying your lecturer account...");
  try {
    await signInWithEmailAndPassword(auth, email, password);
    await openWorkspace();
    message("lecturerAccessMessage", "");
    $("lecturerRecoverWorkspaceBtn").hidden = true;
  } catch (error) {
    console.error("Lecturer sign-in/workspace opening failed:", error);
    if (error?.code === "auth/invalid-credential") {
      await signOut(auth).catch(() => {});
      message("lecturerAccessMessage", "Email or password is incorrect.");
    } else if (auth.currentUser && ["functions/permission-denied", "functions/failed-precondition", "functions/not-found"].includes(error?.code)) {
      $("lecturerRecoverWorkspaceBtn").hidden = false;
      message("lecturerAccessMessage", "Your account is signed in, but its workspace is not ready. Enter your name and department above, then choose Complete Workspace Setup.");
    } else {
      message("lecturerAccessMessage", error?.message || "Unable to open your workspace. Your sign-in is retained; please retry.");
    }
  } finally {
    setBusy("lecturerLoginBtn", false);
  }
}

async function recoverWorkspace() {
  if (!auth.currentUser) {
    message("lecturerAccessMessage", "Please sign in first, then complete workspace setup.");
    return;
  }
  const displayName = $("lecturerName").value.trim();
  const department = $("lecturerDepartment").value.trim();
  if (!displayName || !department) {
    message("lecturerAccessMessage", "Enter your full name and department in the account details above before continuing.");
    return;
  }
  setBusy("lecturerRecoverWorkspaceBtn", true, "Completing setup...");
  try {
    await provisionWorkspace(displayName, department);
    await openWorkspace();
    $("lecturerRecoverWorkspaceBtn").hidden = true;
    message("lecturerAccessMessage", "Your lecturer workspace is ready.");
  } catch (error) {
    console.error("Workspace recovery failed:", error);
    message("lecturerAccessMessage", error?.message || "Workspace setup is still unavailable. Your account remains signed in; please retry.");
  } finally {
    setBusy("lecturerRecoverWorkspaceBtn", false);
  }
}

async function loadLocation() {
  const result = await httpsCallable(functions, "getLecturerSettings")({});
  const location = result.data?.location;
  if (!location) {
    message("lecturerLocationStatus", "No lecture location saved yet. Capture your location or enter coordinates with your device's GPS.");
    return;
  }
  $("lecturerLat").value = location.lat;
  $("lecturerLon").value = location.lon;
  $("lecturerRadius").value = String(location.radiusMeters);
  $("lecturerLocationLabel").value = location.label || "Lecture location";
  message("lecturerLocationStatus", `Saved: ${location.label || "Lecture location"} · ${location.radiusMeters} m radius`);
}

function captureLocation() {
  if (!navigator.geolocation) {
    message("lecturerLocationStatus", "Location services are not available in this browser.");
    return;
  }
  $("lecturerCaptureLocation").disabled = true;
  $("lecturerCaptureLocation").textContent = "Getting location...";
  navigator.geolocation.getCurrentPosition(position => {
    $("lecturerLat").value = position.coords.latitude.toFixed(7);
    $("lecturerLon").value = position.coords.longitude.toFixed(7);
    $("lecturerLocationLabel").value ||= "My lecture location";
    message("lecturerLocationStatus", `Location captured. GPS accuracy is approximately ${Math.round(position.coords.accuracy)} metres. Save it to continue.`);
    $("lecturerCaptureLocation").disabled = false;
    $("lecturerCaptureLocation").textContent = "Use My Current Location";
  }, error => {
    message("lecturerLocationStatus", error.message || "Unable to get your location. Check browser location permission.");
    $("lecturerCaptureLocation").disabled = false;
    $("lecturerCaptureLocation").textContent = "Use My Current Location";
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
}

async function saveLocation() {
  const lat = Number($("lecturerLat").value), lon = Number($("lecturerLon").value);
  const radiusMeters = Number($("lecturerRadius").value);
  const label = $("lecturerLocationLabel").value.trim() || "Lecture location";
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    message("lecturerLocationStatus", "Capture your current lecture location first.");
    return;
  }
  setBusy("lecturerSaveLocation", true, "Saving...");
  try {
    await httpsCallable(functions, "saveLecturerLocation")({ lat, lon, radiusMeters, label });
    message("lecturerLocationStatus", "Your lecture location has been saved.");
  } catch (error) {
    message("lecturerLocationStatus", error?.message || "Unable to save lecture location.");
  } finally {
    setBusy("lecturerSaveLocation", false);
  }
}

async function startSession() {
  setBusy("lecturerStartSession", true, "Starting attendance...");
  try {
    const result = await httpsCallable(functions, "startLecturerAttendance")({
      durationMinutes: Number($("lecturerDuration").value)
    });
    const url = new URL(window.location.href);
    url.searchParams.set("workspace", workspace.workspaceId);
    $("lecturerQrLink").href = url.toString();
    $("lecturerQrLink").textContent = url.toString();
    $("lecturerQrPanel").hidden = false;
    const qr = $("lecturerQrCode");
    qr.replaceChildren();
    if (window.QRCode) new window.QRCode(qr, { text: url.toString(), width: 160, height: 160 });
    message("lecturerSessionStatus", `Attendance is active for ${$("lecturerDuration").value} minutes. Share the QR code or link with your students.`);
  } catch (error) {
    message("lecturerSessionStatus", error?.message || "Unable to start your attendance session.");
  } finally {
    setBusy("lecturerStartSession", false);
  }
}

async function stopSession() {
  if (!window.confirm("Stop your attendance session now? Students will no longer be able to submit attendance to this session.")) return;
  setBusy("lecturerStopSession", true, "Stopping...");
  try {
    const result = await httpsCallable(functions, "stopLecturerAttendance")({});
    message("lecturerSessionStatus", result.data?.message || "Your attendance session is closed.");
  } catch (error) {
    message("lecturerSessionStatus", error?.message || "Unable to stop your attendance session.");
  } finally {
    setBusy("lecturerStopSession", false);
  }
}

function watchSession() {
  unsubscribeSession?.();
  unsubscribeSession = onSnapshot(doc(db, "workspaces", workspace.workspaceId, "public", "session"), snapshot => {
    const session = snapshot.exists() ? snapshot.data() : null;
    if (session?.active && session.expiresAt?.toMillis?.() > Date.now()) {
      message("lecturerSessionStatus", "Your attendance session is active. Students can submit using your QR code.");
    } else {
      message("lecturerSessionStatus", "Your attendance session is currently closed.");
    }
  }, error => {
    console.error("Lecturer session listener failed:", error);
    message("lecturerSessionStatus", "Unable to refresh session status. Please reload your workspace.");
  });
}

function appendRecord(record) {
  const row = document.createElement("tr");
  for (const value of [record.name, record.matric, record.course, record.time]) {
    const cell = document.createElement("td");
    cell.textContent = String(value ?? "");
    row.appendChild(cell);
  }
  const action = document.createElement("td");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "secondary-btn";
  button.textContent = "Delete";
  button.addEventListener("click", async () => {
    if (!window.confirm("Delete this attendance record?")) return;
    button.disabled = true;
    try {
      await httpsCallable(functions, "deleteLecturerAttendance")({ attendanceId: record.id });
      records = records.filter(item => item.id !== record.id);
      await loadRecords(true);
    } catch (error) {
      window.alert(error?.message || "Unable to delete this record.");
      button.disabled = false;
    }
  });
  action.appendChild(button);
  row.appendChild(action);
  $("lecturerAttendanceRows").appendChild(row);
}

async function loadRecords(reset = false) {
  if (reset) {
    records = [];
    recordsCursor = null;
    $("lecturerAttendanceRows").replaceChildren();
  }
  const result = await httpsCallable(functions, "listLecturerAttendance")({
    pageSize: 50, cursor: recordsCursor
  });
  const page = result.data?.records || [];
  records.push(...page);
  page.forEach(appendRecord);
  recordsCursor = result.data?.nextCursor || null;
  $("lecturerCount").textContent = String(records.length);
  $("lecturerLoadMore").hidden = !recordsCursor;
}

async function getAllRecordsForExport() {
  const all = [];
  let cursor = null;
  do {
    const result = await httpsCallable(functions, "listLecturerAttendance")({ pageSize: 100, cursor });
    all.push(...(result.data?.records || []));
    cursor = result.data?.nextCursor || null;
    if (all.length > 20000) throw new Error("This report contains more than 20,000 records. Please export a smaller reporting period.");
  } while (cursor);
  return all;
}

function loadExportLibrary(src, id, ready) {
  return new Promise((resolve, reject) => {
    if (ready()) return resolve();
    const existing = document.getElementById(id);
    if (existing) {
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener("error", () => reject(new Error("Unable to load the report library.")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.id = id;
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error("Unable to load the report library."));
    document.head.appendChild(script);
  });
}

async function exportLecturerExcel() {
  setBusy("lecturerExportExcel", true, "Preparing Excel report...");
  try {
    const data = await getAllRecordsForExport();
    if (!data.length) throw new Error("There are no attendance records to export yet.");
    await loadExportLibrary(
      "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js",
      "lecturer-sheetjs-library", () => Boolean(window.XLSX)
    );
    const rows = data.map((record, index) => ({
      No: index + 1, "Full Name": record.name, "Matric Number": record.matric,
      Department: record.department, Faculty: record.faculty,
      "Course Code": record.course, Date: record.dayKey, Time: record.time
    }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), "Attendance");
    XLSX.writeFile(workbook, "FUOYE_Lecturer_Attendance.xlsx");
    message("lecturerSessionStatus", `Excel report exported (${data.length} records).`);
  } catch (error) {
    window.alert(error?.message || "Unable to export Excel report.");
  } finally {
    setBusy("lecturerExportExcel", false);
  }
}

async function exportLecturerPdf() {
  setBusy("lecturerExportPdf", true, "Preparing PDF report...");
  try {
    const data = await getAllRecordsForExport();
    if (!data.length) throw new Error("There are no attendance records to export yet.");
    await loadExportLibrary(
      "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
      "lecturer-jspdf-library", () => Boolean(window.jspdf)
    );
    const pdf = new window.jspdf.jsPDF();
    let y = 12;
    pdf.setFontSize(13);
    pdf.text("FEDERAL UNIVERSITY OYE - EKITI", 10, y);
    y += 8;
    pdf.text("LECTURER ATTENDANCE REPORT", 10, y);
    y += 10;
    pdf.setFontSize(9);
    for (const record of data) {
      const line = `${record.matric} | ${record.name} | ${record.course} | ${record.dayKey} | ${record.time}`;
      const lines = pdf.splitTextToSize(line, 185);
      if (y + lines.length * 5 > 280) { pdf.addPage(); y = 12; }
      pdf.text(lines, 10, y);
      y += lines.length * 5 + 2;
    }
    pdf.save("FUOYE_Lecturer_Attendance.pdf");
    message("lecturerSessionStatus", `PDF report exported (${data.length} records).`);
  } catch (error) {
    window.alert(error?.message || "Unable to export PDF report.");
  } finally {
    setBusy("lecturerExportPdf", false);
  }
}

async function logout() {
  unsubscribeSession?.();
  unsubscribeSession = null;
  workspace = null;
  records = [];
  await signOut(auth);
  $("lecturerDashboard").style.display = "none";
  $("lecturerAccess").style.display = "block";
  $("lecturerPassword").value = "";
  $("lecturerLoginPassword").value = "";
  message("lecturerAccessMessage", "You have been signed out.");
}

export function initLecturer() {
  $("lecturerRegisterForm").addEventListener("submit", register);
  $("lecturerRecoverWorkspaceBtn").addEventListener("click", recoverWorkspace);
  $("lecturerLoginForm").addEventListener("submit", login);
  $("lecturerCaptureLocation").addEventListener("click", captureLocation);
  $("lecturerSaveLocation").addEventListener("click", saveLocation);
  $("lecturerStartSession").addEventListener("click", startSession);
  $("lecturerStopSession").addEventListener("click", stopSession);
  $("lecturerRefreshRecords").addEventListener("click", () => loadRecords(true).catch(error => message("lecturerSessionStatus", error.message)));
  $("lecturerExportExcel").addEventListener("click", exportLecturerExcel);
  $("lecturerExportPdf").addEventListener("click", exportLecturerPdf);
  $("lecturerLoadMore").addEventListener("click", () => loadRecords(false).catch(error => message("lecturerSessionStatus", error.message)));
  $("lecturerLogout").addEventListener("click", () => logout().catch(error => window.alert(error.message)));
}
