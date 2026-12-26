export function normalizeText(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

export function normalizeName(value) {
  return normalizeText(value).toUpperCase();
}

export function normalizeMatric(value) {
  return normalizeText(value).toUpperCase();
}

export function normalizeCourse(value) {
  // Tidy phone-keyboard artefacts; a misplaced space is still rejected.
  return String(value ?? "").normalize("NFKC").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .trim().replace(/\s+/g, " ").toUpperCase();
}

export function isValidCourseCode(value) {
  return /^[A-Z]{3} ?[0-9]{3}$/.test(normalizeCourse(value));
}

export function normalizeDepartment(value) {
  return normalizeText(value).toUpperCase();
}

export function normalizeFaculty(value) {
  return normalizeText(value).toUpperCase();
}

export function getDeviceId() {
  const key = "fuoyeAttendanceDeviceId";
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  return id;
}

export function formatRemaining(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}
