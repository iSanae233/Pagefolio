const repository = "iSanae233/Pagefolio";
const endpoint = `https://api.github.com/repos/${repository}/releases/latest`;
const day = 24 * 60 * 60 * 1000;
export const installedVersion = chrome.runtime.getManifest().version;

// Only the version constant changed in the 1.2.0 host. Re-evaluate on each release.
export function supportsConnector(version) {
  return version === installedVersion || (installedVersion === "1.2.0" && version === "1.1.0");
}

function validVersion(value) {
  return typeof value === "string" && /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/.test(value)
    && value.split(".").every(part => Number(part) <= 65535);
}

export function availableUpdate(result) {
  if (!validVersion(result?.version)) return null;
  const current = installedVersion.split(".").map(Number);
  const newer = result.version.split(".").map(Number);
  const index = newer.findIndex((value, i) => value !== current[i]);
  if (index < 0 || newer[index] < current[index]) return null;
  return {
    version: result.version,
    url: `https://github.com/${repository}/releases/tag/v${result.version}`,
    digest: /^[a-f0-9]{64}$/.test(result.digest) ? result.digest : null,
  };
}

async function latestRelease() {
  const response = await fetch(endpoint, {
    credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
    cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  if (response.status === 404) return { version: null };
  if (!response.ok) throw new Error("Release request failed");
  const release = await response.json();
  const version = release.tag_name?.slice(1);
  if (release.draft !== false || release.prerelease !== false ||
      !validVersion(version) || release.tag_name !== `v${version}`) {
    throw new Error("Unexpected release");
  }
  const zip = release.assets?.find(asset => asset.name === `Pagefolio-v${version}.zip` && asset.state === "uploaded");
  const digest = /^sha256:([a-f0-9]{64})$/.exec(zip?.digest)?.[1] ?? null;
  return { version, digest };
}

// Serialize across side panels and options tabs. Re-read consent and cache inside the lock.
export function checkUpdates(manual = false) {
  return navigator.locks.request("pagefolio-release", async () => {
    const { autoCheckUpdates, releaseCheck } = await chrome.storage.local.get(["autoCheckUpdates", "releaseCheck"]);
    const age = Date.now() - releaseCheck?.checkedAt;
    if (!manual && (autoCheckUpdates !== true || (age >= 0 && age < day))) return releaseCheck;
    let result;
    try {
      result = await latestRelease();
    } catch {
      // Keep the last known update visible even when GitHub is temporarily unavailable.
      result = { ...releaseCheck, failed: true };
    }
    result.checkedAt = Date.now();
    await chrome.storage.local.set({ releaseCheck: result });
    return result;
  });
}

export async function matchesRelease(file, digest) {
  if (!file.size || file.size > 32 * 1024 * 1024) throw new RangeError("Invalid ZIP size");
  const bytes = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  const hex = Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
  return hex === digest;
}
