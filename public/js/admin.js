import {
  auth, db, functions, signInWithEmailAndPassword, signOut, httpsCallable,
  collection, onSnapshot
} from "./firebase.js";
import { normalizeMatric } from "./utils.js";

let unsubscribeAttendance = null;
let allData = [];

const $ = id => document.getElementById(id);

export function initAdmin() {
  $("adminLoginBtn").addEventListener("click", login);
  $("toggleAdminPassword").addEventListener("click", toggleAdminPasswordVisibility);
  $("viewDashboardBtn").addEventListener("click", openAdminDashboard);
  $("logoutAdminBtn").addEventListener("click", logoutAdmin);
  $("refreshLocationBtn").addEventListener("click", loadLocationSettings);
  $("adminSessionBtn").addEventListener("click", async () => {
    if (!auth.currentUser) {
      $("loginBox").style.display = "block";
      return;
    }
    try {
      await verifyAdmin();
      $("adminControls").style.display = "block";
      $("adminControls").scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {
      $("loginBox").style.display = "block";
    }
  });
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
    $("loginMsg").textContent = "Enter admin email and password.";
    return;
  }

  if (loginButton.disabled) return;

  loginButton.disabled = true;
  $("loginMsg").textContent = "";

  showAdminAuthPopup(
    "loading",
    "Please wait while we verify your administrator credentials."
  );

  try {
    await signInWithEmailAndPassword(auth, email, password);
    await verifyAdmin();

    showAdminAuthPopup(
      "success",
      "Your administrator account has been verified successfully."
    );

    await waitForAuthPopup(800);

    hideAdminAuthPopup();
    $("loginBox").style.display = "none";
    $("dashboard").style.display = "block";
    $("adminControls").style.display = "block";
    $("loginMsg").textContent = "";

    await loadLocationSettings();
    loadData();
  } catch (error) {
    console.error("Administrator login failed:", error);

    await signOut(auth).catch(signOutError => {
      console.error("Administrator sign-out failed:", signOutError);
    });

    showAdminAuthPopup(
      "error",
      "Your credentials or administrator authorization could not be verified."
    );

    await waitForAuthPopup(1200);

    hideAdminAuthPopup();
    $("dashboard").style.display = "none";
    $("adminControls").style.display = "none";
    $("loginBox").style.display = "block";
    $("loginMsg").textContent = "ACCESS DENIED";
  } finally {
    loginButton.disabled = false;
  }
}
async function verifyAdmin() {
  await httpsCallable(functions, "getAdminStatus")({});
}

async function openAdminDashboard() {
  if (!auth.currentUser) {
    $("loginBox").style.display = "block";
    $("adminEmail").focus();
    return;
  }
  try {
    await verifyAdmin();
    $("loginBox").style.display = "none";
    $("dashboard").style.display = "block";
    $("adminControls").style.display = "block";
    await loadLocationSettings();
    loadData();
    $("dashboard").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    await signOut(auth).catch(() => {});
    $("loginBox").style.display = "block";
    $("loginMsg").textContent = "Administrator verification failed. Please sign in again.";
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

  $("adminPass").value = "";
  $("adminPass").type = "password";

  const passwordToggle = $("toggleAdminPassword");
  passwordToggle.setAttribute("aria-label", "Show password");
  passwordToggle.setAttribute("aria-pressed", "false");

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
  if (!confirm("Start a new global attendance session using the saved lecture location?")) return;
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
    $("locationStatus").textContent = "Unable to load saved location. Check administrator access and try again.";
  }
}

function loadData() {
  unsubscribeAttendance?.();

  const q = collection(db, "attendance");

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
    XLSX.writeFile(workbook, "FUOYE_Attendance_Report.xlsx");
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
    pdf.text("FEDERAL UNIVERSITY OYE - EKITI", 10, y);
    y += 8;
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

    pdf.save("FUOYE_Attendance_Report.pdf");
  } catch (error) {
    console.error(error);
    alert("Unable to export PDF report.");
  }
}
