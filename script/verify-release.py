#!/usr/bin/env python3
"""Fail-closed checks for public source and installer-only update releases."""

import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import struct
import subprocess
import sys
import zipfile

SOURCE_REPOSITORY = "XBOT98df/Trapgaint-ai"
UPDATES_REPOSITORY = "XBOT98df/Trapgaint-updates"
# Public, parentless README-only commit used as the base for installer-only update releases.
PUBLIC_COMMIT = "0346aa140c38899e31f789aa9163c93ee52aa405"
APK = "trapgaint-android-arm64.apk"
# Public certificate fingerprint of the signed Android 1.0.7 build (versionCode 9).
ANDROID_CERT = "62083f2809b7cc32f990ab9f4bd3cc2d3ab265303bc06256279ff4358b974e86"
LAST_DESKTOP_ONLY = (1, 1, 0)
DESKTOP_ASSETS = (
    "latest-mac.yml", "latest.yml",
    "trapgaint-desktop-mac-arm64.dmg", "trapgaint-desktop-mac-arm64.dmg.blockmap",
    "trapgaint-desktop-mac-arm64.zip", "trapgaint-desktop-mac-arm64.zip.blockmap",
    "trapgaint-desktop-win-x64.exe", "trapgaint-desktop-win-x64.exe.blockmap",
)
ASSETS = (*DESKTOP_ASSETS, APK)
ANDROID_FILES = {
    "AndroidManifest.xml", "classes.dex", "lib/arm64-v8a/libnode.so", "assets/public/index.html",
    "assets/nodejs/main.js", "assets/nodejs/node.js", "assets/capacitor.config.json",
    "assets/nodejs/node_modules/jsonc-parser/package.json",
    "assets/nodejs/setup-node.js", "assets/nodejs/npm-shell.js",
    "assets/nodejs/node_modules/npm/bin/npm-cli.js", "assets/nodejs/node_modules/npm/bin/npx-cli.js",
}
FORBIDDEN = re.compile(r"\.(?:map|ts|tsx|mts|cts|jsx|swift|c|cc|cpp|cxx|h|hpp|m|mm|rs|py|pdb|dsym|o|obj|a|swiftmodule|swiftdoc|swiftsourceinfo|pem|key|p12|pfx|tgz|tar|gz|7z|xz|bz2|zst|rar|br|lz|lzma|cab|deb|rpm|jar|war)$", re.I)
PRIVATE_NAMES = {".git", ".github", ".workbuddy-ai", ".npmrc", ".pypirc", ".env", "id_rsa", "id_ed25519"}
INLINE_MAP = re.compile(rb"(?://[#@]|/\*[#@])\s*sourceMappingURL\s*=\s*data:", re.I)
SOURCE_COMMENT = re.compile(rb"(?m)^// (?:\.\./|packages/|src/)[^\r\n]*\.(?:ts|tsx|mts|cts)\r?$")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def version_number(value):
    require(isinstance(value, str) and re.fullmatch(r"(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}", value),
            "Release version must be a stable X.Y.Z")
    return tuple(map(int, value.split(".")))


def release_version(packages=Path(__file__).resolve().parents[1] / "packages"):
    version = json.loads((packages / "desktop/package.json").read_text())["version"]
    mobile = json.loads((packages / "mobile/package.json").read_text())
    require(version_number(version) > LAST_DESKTOP_ONLY, "Version must increase beyond desktop-only releases")
    require(mobile["version"] == version, "Desktop and Android versions must match")
    code = mobile["androidVersionCode"]
    require(type(code) is int and 9 < code <= 2100000000, "Invalid Android release versionCode")
    return version, code


def check_name(name):
    parts = PurePosixPath(name).parts
    require(name and not name.startswith("/") and "\\" not in name and ".." not in parts,
            f"Unsafe package path: {name}")
    require(not FORBIDDEN.search(name), f"Source/debug/secret artifact: {name}")
    require(not any(p.lower() in PRIVATE_NAMES or p.lower().startswith(".env.") or p.lower().endswith(".dsym") for p in parts),
            f"Private metadata: {name}")


def inspect_content(name, data, depth=0):
    check_name(name)
    require(depth <= 4, f"Too many nested archives: {name}")
    suffix = PurePosixPath(name).suffix.lower()
    if suffix == ".asar":
        inspect_asar(name, data, depth + 1)
    elif suffix == ".zip":
        inspect_zip(io.BytesIO(data), depth + 1)
    elif suffix in {".js", ".cjs", ".mjs", ".css", ".html", ".json"}:
        require(not INLINE_MAP.search(data), f"Embedded source map: {name}")
        if "/out/" in f"/{name}" or name.startswith(("assets/nodejs/", "assets/public/")):
            require(not SOURCE_COMMENT.search(data), f"Unminified source-path comments: {name}")
        if suffix == ".json":
            value = json.loads(data)
            require(not (isinstance(value, dict) and "sources" in value and ("sourcesContent" in value or "mappings" in value)),
                    f"Source map disguised as JSON: {name}")


def inspect_asar(name, data, depth=0):
    require(len(data) >= 16, f"Truncated ASAR: {name}")
    size, header_size, payload_size, json_size = struct.unpack_from("<IIII", data)
    require(size == 4 and header_size == payload_size + 4 and 0 < json_size <= payload_size - 4
            and 8 + header_size <= len(data), f"Invalid ASAR header: {name}")
    header = json.loads(data[16:16 + json_size])
    base = 8 + header_size

    def walk(files, parent=""):
        require(isinstance(files, dict), f"Invalid ASAR tree: {name}")
        for key, entry in files.items():
            require(key not in {"", ".", ".."} and "/" not in key and "\\" not in key, f"Unsafe ASAR entry in {name}")
            path = f"{parent}/{key}" if parent else key
            check_name(path)
            require(isinstance(entry, dict) and "link" not in entry, f"Invalid or linked ASAR entry: {path}")
            if "files" in entry:
                walk(entry["files"], path)
                continue
            if entry.get("unpacked"):
                # The adjacent app.asar.unpacked directory is scanned separately.
                continue
            offset, length = int(entry["offset"]), entry["size"]
            require(isinstance(length, int) and offset >= 0 and length >= 0 and base + offset + length <= len(data),
                    f"Invalid ASAR file bounds: {path}")
            inspect_content(f"{name}/{path}", data[base + offset:base + offset + length], depth)

    walk(header["files"])


def inspect_zip(source, depth=0, require_application=False, android=False):
    require(depth <= 4, "Too many nested ZIP archives")
    with zipfile.ZipFile(source) as archive:
        seen = set()
        if require_application:
            names = set(archive.namelist())
            require({"TrapGaint.app/Contents/Resources/app.asar", "TrapGaint.app/Contents/MacOS/TrapGaint",
                     "TrapGaint.app/Contents/Info.plist"}.issubset(names), "macOS ZIP is missing the application payload")
        if android:
            names = set(archive.namelist())
            launchers = {str(PurePosixPath(name).with_name("libnpm.so")) for name in names
                         if re.fullmatch(r"lib/[^/]+/libnode\.so", name)}
            for name in sorted(ANDROID_FILES | launchers):
                require(name in names and archive.getinfo(name).file_size, f"Missing or empty Android APK file {name}")
            config = json.loads(archive.read("assets/capacitor.config.json"))
            require(config.get("appId") == "ai.trapgaint.mobile" and "url" not in config.get("server", {}),
                    "Unexpected Android app or external WebView URL")
        for entry in archive.infolist():
            require(entry.filename not in seen, f"Duplicate ZIP entry: {entry.filename}")
            seen.add(entry.filename)
            check_name(entry.filename)
            if android:
                require(not entry.filename.lower().endswith((".java", ".kt", ".kts", ".gradle", ".jks", ".keystore", ".apk")),
                        "Unexpected Android source, signing material or nested APK")
                require(not stat.S_ISLNK(entry.external_attr >> 16), "Linked APK resource")
            if entry.is_dir():
                continue
            data = archive.read(entry)
            if stat.S_ISLNK(entry.external_attr >> 16):
                # Electron Framework symlinks are normal, but must stay inside this ZIP.
                target = os.path.normpath(str(PurePosixPath(entry.filename).parent / data.decode()))
                require(not target.startswith(("/", "../")) and target != "..", f"Escaping ZIP symlink: {entry.filename}")
                continue
            inspect_content(entry.filename, data, depth)


def check_android_signature(report):
    digests = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([0-9a-f]+)$", report, re.M)
    require(digests == [ANDROID_CERT] and "Number of signers: 1" in report.splitlines(),
            "APK must use the existing TrapGaint production signing certificate")
    require("Verified using v2 scheme (APK Signature Scheme v2): true" in report.splitlines(),
            "APK must support signature verification on Android 7 and later")


def android_identity(report):
    package = re.search(r"^package: name='ai\.trapgaint\.mobile' versionCode='([0-9]+)' versionName='([^']+)'", report, re.M)
    require(package and "native-code: 'arm64-v8a'" in report.splitlines(), "Unexpected Android application or ABI")
    require("application-debuggable" not in report, "Debug APK is not a release")
    return package.group(2), int(package.group(1))


def inspect_apk(path, expected, previous=None):
    require(path.is_file() and not path.is_symlink(), "Signed Android APK is missing or linked")
    require(0 < path.stat().st_size <= 512 * 1024 * 1024, "APK exceeds the Android updater's size limit or is empty")
    signature = subprocess.check_output(["apksigner", "verify", "--verbose", "--print-certs", path], text=True)
    check_android_signature(signature)
    identity = android_identity(subprocess.check_output(["aapt", "dump", "badging", path], text=True))
    require(identity == expected, "APK versionName or versionCode differs from the release")
    if previous:
        _, old_code = android_identity(subprocess.check_output(["aapt", "dump", "badging", previous], text=True))
        require(identity[1] > old_code, "Increase androidVersionCode above the previous release")
    inspect_zip(path, android=True)


def inspect_resources(root):
    require(root.is_dir() and not root.is_symlink(), "Package Resources directory is missing or linked")
    require((root / "app.asar").is_file(), "Package app.asar is missing")
    for path in sorted(root.rglob("*")):
        check_name(path.relative_to(root).as_posix())
        require(not path.is_symlink(), f"Linked package resource: {path.relative_to(root)}")
        if path.is_file():
            inspect_content(path.relative_to(root).as_posix(), path.read_bytes())


def validate_assets(root):
    require(root.is_dir() and not root.is_symlink(), "Release asset directory is missing or linked")
    require({p.name for p in root.iterdir()} == set(ASSETS), "Release asset set differs from the installer-only allowlist")
    for name in ASSETS:
        path = root / name
        require(path.is_file() and not path.is_symlink() and path.stat().st_size > 0, f"Invalid release asset: {name}")
    return [str(root / name) for name in ASSETS]


def verify_uploads(root, uploaded):
    paths = validate_assets(root)
    require(len(uploaded) == len(ASSETS), "Unexpected draft asset count")
    digests = {asset["name"]: asset["digest"] for asset in uploaded}
    for path in paths:
        sha = hashlib.sha256()
        with open(path, "rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                sha.update(chunk)
        require(digests.get(Path(path).name) == f"sha256:{sha.hexdigest()}", "Draft upload checksum mismatch")


def github(endpoint, paginate=False):
    args = ["gh", "api", endpoint]
    if paginate:
        args += ["--paginate", "--slurp"]
    result = subprocess.run(args, check=True, capture_output=True, text=True)
    value = json.loads(result.stdout)
    return [item for page in value for item in page] if paginate else value


def validate_public_snapshot(source, public, refs, commit, tree, releases, candidate=None):
    require(source.get("private") is False and source.get("full_name", "").lower() == SOURCE_REPOSITORY.lower(),
            "Source repository must be public")
    require(public.get("private") is False and public.get("full_name", "").lower() == UPDATES_REPOSITORY.lower()
            and public.get("default_branch") == "main" and public.get("fork") is False,
            "Unexpected public update repository identity")
    require(commit.get("sha") == PUBLIC_COMMIT and commit.get("parents") == [], "Public baseline must be parentless")
    require(tree.get("truncated") is False and len(tree.get("tree", [])) == 1, "Public tree must contain only README.md")
    require(tree["tree"][0].get("path") == "README.md" and tree["tree"][0].get("type") == "blob"
            and tree["tree"][0].get("mode") == "100644", "Invalid public README entry")
    require(any(ref.get("ref") == "refs/heads/main" for ref in refs), "Public main branch is missing")
    for ref in refs:
        require(ref.get("ref") == "refs/heads/main" or re.fullmatch(r"refs/tags/v\d+\.\d+\.\d+", ref.get("ref", "")),
                "Unexpected public ref")
        require(ref.get("object", {}).get("type") == "commit" and ref["object"].get("sha") == PUBLIC_COMMIT,
                "Public ref does not point to the approved README-only commit")
    tags = {ref["ref"][10:] for ref in refs if ref["ref"].startswith("refs/tags/")}
    if candidate:
        require(all(version_number(candidate) > version_number(tag[1:]) for tag in tags),
                "Release version must be newer than every public release tag")
    for release in releases:
        require(release.get("tag_name") in tags, "Release tag is not an approved public ref")
        names = [asset.get("name") for asset in release.get("assets", [])]
        expected = DESKTOP_ASSETS if version_number(release["tag_name"][1:]) <= LAST_DESKTOP_ONLY else ASSETS
        require(len(names) == len(set(names)) and set(names) == set(expected), "Existing release has unexpected or missing assets")
        require(all(asset.get("state") == "uploaded" and asset.get("size", 0) > 0 for asset in release["assets"]),
                "Existing release has incomplete assets")


def inspect_repository(candidate=None):
    source = github(f"repos/{SOURCE_REPOSITORY}")
    public = github(f"repos/{UPDATES_REPOSITORY}")
    # matching-refs/ without a prefix enumerates all advertised refs, not just the default branch.
    refs = github(f"repos/{UPDATES_REPOSITORY}/git/matching-refs/", True)
    commit = github(f"repos/{UPDATES_REPOSITORY}/git/commits/{PUBLIC_COMMIT}")
    tree = github(f"repos/{UPDATES_REPOSITORY}/git/trees/{PUBLIC_COMMIT}")
    releases = github(f"repos/{UPDATES_REPOSITORY}/releases", True)
    validate_public_snapshot(source, public, refs, commit, tree, releases, candidate)
    print(PUBLIC_COMMIT)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["resources", "zip", "apk", "assets", "uploaded", "repository", "version"])
    parser.add_argument("path", nargs="?")
    parser.add_argument("--next", action="store_true", help="Require a version newer than all public tags")
    parser.add_argument("--previous", type=Path, help="Previous signed APK for versionCode comparison")
    args = parser.parse_args()
    if args.mode == "version":
        print(release_version()[0])
        return
    if args.mode == "repository":
        inspect_repository(release_version()[0] if args.next else None)
        return
    require(args.path is not None, "A path is required")
    path = Path(args.path)
    if args.mode == "resources":
        inspect_resources(path)
    elif args.mode == "zip":
        inspect_zip(path, require_application=True)
    elif args.mode == "apk":
        inspect_apk(path, release_version(), args.previous)
    elif args.mode == "assets":
        print("\n".join(validate_assets(path)))
    elif args.mode == "uploaded":
        verify_uploads(path, json.load(sys.stdin))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, struct.error, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        # Never echo API bodies, tokens, or matching source contents into Actions logs.
        print(f"Release safety check failed: {type(error).__name__}: {error}", file=sys.stderr)
        sys.exit(1)
