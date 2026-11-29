import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// libmpv-2.dll comes from the same shinchiro mpv-winbuild-cmake build that
// fetch-mpv.mjs takes mpv.exe from, so the bundled player and the embedded
// library stay on one mpv version. Both the archive and the extracted DLL are
// pinned; the DLL exports every symbol listed in src-tauri/libmpv/libmpv.def.
const RELEASE = "20261010";
const ASSET = "mpv-dev-x86_64-20261010-git-b2c255c13e.7z";
const ARCHIVE_SHA256 = "394490ed6354c2294b87c63dfa3663b23524b5551aace9cbe35c4085682b14fa";
const SHA256 = "34780746a0273a4fcae42dfe262a28984a426a238939474afd3a1561b450bbef";
const url =
  process.env.HARBOR_LIBMPV_URL ??
  `https://github.com/shinchiro/mpv-winbuild-cmake/releases/download/${RELEASE}/${ASSET}`;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dest = join(root, "src-tauri", "libmpv", "libmpv-2.dll");
const digest = (buf) => createHash("sha256").update(buf).digest("hex");

if (process.platform !== "win32" && !process.env.HARBOR_LIBMPV_FORCE) {
  console.log("[libmpv] not Windows, skipping (linux links system libmpv)");
  process.exit(0);
}

if (existsSync(dest) && digest(readFileSync(dest)) === SHA256) {
  console.log("[libmpv] libmpv-2.dll already present and verified");
  process.exit(0);
}

function findFile(dir, name) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(path, name);
      if (found) return found;
    } else if (entry.name === name) {
      return path;
    }
  }
  return null;
}

const temp = mkdtempSync(join(tmpdir(), "harbor-libmpv-"));
try {
  console.log(`[libmpv] fetching ${url}`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) {
    console.error(`[libmpv] download failed (${res.status} ${res.statusText})`);
    console.error(
      "[libmpv] set HARBOR_LIBMPV_URL to a mirror, or drop libmpv-2.dll into src-tauri/libmpv/ by hand",
    );
    process.exit(1);
  }
  const archiveBytes = Buffer.from(await res.arrayBuffer());
  const archiveDigest = digest(archiveBytes);
  if (archiveDigest !== ARCHIVE_SHA256) {
    console.error(
      `[libmpv] archive checksum mismatch (expected ${ARCHIVE_SHA256}, got ${archiveDigest})`,
    );
    process.exit(1);
  }
  const archive = join(temp, ASSET);
  writeFileSync(archive, archiveBytes);

  const extracted = join(temp, "extracted");
  mkdirSync(extracted);
  try {
    execFileSync("7z", ["x", "-y", archive, `-o${extracted}`], { stdio: "ignore" });
  } catch {
    console.error("[libmpv] extraction failed; install 7-Zip and ensure `7z` is on PATH");
    process.exit(1);
  }

  const dll = findFile(extracted, "libmpv-2.dll");
  if (!dll) {
    console.error("[libmpv] libmpv-2.dll was not found in the archive");
    process.exit(1);
  }
  const got = digest(readFileSync(dll));
  if (got !== SHA256) {
    console.error(`[libmpv] checksum mismatch (expected ${SHA256}, got ${got})`);
    process.exit(1);
  }
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(dll, dest);
  console.log(`[libmpv] wrote ${dest}`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
