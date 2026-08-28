export const SCHOOL_RADIUS_METERS = 200;

export const SCHOOL_LOCATIONS = [
  { lat: 7.7762796, lon: 5.3143227 },
  { lat: 7.7769051, lon: 5.3140270 },
  { lat: 7.7761371, lon: 5.3119554 },
  { lat: 7.916858, lon: 5.324075 }
];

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
  return normalizeText(value).toUpperCase();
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

export function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const p1 = lat1 * Math.PI / 180;
  const p2 = lat2 * Math.PI / 180;
  const dp = (lat2 - lat1) * Math.PI / 180;
  const dl = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dp / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function withinSchoolRadius(lat, lon) {
  return SCHOOL_LOCATIONS.some(loc =>
    distanceMeters(lat, lon, loc.lat, loc.lon) <= SCHOOL_RADIUS_METERS
  );
}

export function formatRemaining(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}
