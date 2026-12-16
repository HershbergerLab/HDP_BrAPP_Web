/**
 * Per-server settings kept in localStorage (not secrets).
 * Currently: whether Breedbase compatibility mode is on for a server.
 */
const PREFS_KEY = 'hdp.brapi.serverPrefs';

function readAll() {
  try {
    return JSON.parse(window.localStorage.getItem(PREFS_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

export function getBreedbaseCompat(serverRoot) {
  return readAll()[serverRoot]?.breedbaseCompat === true;
}

export function setBreedbaseCompat(serverRoot, on) {
  try {
    const all = readAll();
    all[serverRoot] = { ...all[serverRoot], breedbaseCompat: !!on };
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable: the setting lasts for this page only */
  }
}
