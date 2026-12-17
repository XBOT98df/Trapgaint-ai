import copy
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import struct
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location("verify_release", Path(__file__).with_name("verify-release.py"))
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


def asar(files):
    tree, chunks = {}, []
    offset = 0
    for name, data in files.items():
        current = tree
        parts = name.split("/")
        for part in parts[:-1]:
            current = current.setdefault(part, {"files": {}})["files"]
        current[parts[-1]] = {"size": len(data), "offset": str(offset)}
        chunks.append(data)
        offset += len(data)
    header = json.dumps({"files": tree}).encode()
    padding = b"\0" * (-len(header) % 4)
    payload = struct.pack("<I", len(header)) + header + padding
    return struct.pack("<III", 4, len(payload) + 4, len(payload)) + payload + b"".join(chunks)


def snapshot():
    return [
        {"full_name": guard.SOURCE_REPOSITORY, "private": False},
        {"full_name": guard.UPDATES_REPOSITORY, "private": False, "fork": False, "default_branch": "main"},
        [{"ref": "refs/heads/main", "object": {"type": "commit", "sha": guard.PUBLIC_COMMIT}},
         {"ref": "refs/tags/v1.0.6", "object": {"type": "commit", "sha": guard.PUBLIC_COMMIT}}],
        {"sha": guard.PUBLIC_COMMIT, "parents": []},
        {"truncated": False, "tree": [{"path": "README.md", "type": "blob", "mode": "100644"}]},
        [{"tag_name": "v1.0.6", "assets": [{"name": name, "state": "uploaded", "size": 1} for name in guard.DESKTOP_ASSETS]}],
    ]


class PackageTests(unittest.TestCase):
    def test_runtime_asar_passes(self):
        guard.inspect_asar("app.asar", asar({"out/main/index.js": b"export const run=()=>1;", "package.json": b"{}"}))

    def test_all_source_extensions_fail_inside_asar(self):
        for suffix in ["ts", "tsx", "mts", "cts", "d.cts", "MAP", "jsx", "swift", "cpp", "h", "pdb", "py", "pem"]:
            with self.subTest(suffix=suffix), self.assertRaises(ValueError):
                guard.inspect_asar("app.asar", asar({f"native/private.{suffix}": b"source"}))

    def test_unsupported_compressed_source_fails(self):
        for suffix in ["tar.xz", "tar.bz2", "zst", "rar", "br", "cab", "jar"]:
            with self.subTest(suffix=suffix), self.assertRaises(ValueError):
                guard.inspect_content(f"out/renderer/private-source.{suffix}", b"compressed-source")

    def test_macos_zip_requires_application(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("README.txt", b"not an app")
        with self.assertRaises(ValueError):
            guard.inspect_zip(stream, require_application=True)

    def test_private_metadata_fails(self):
        for name in [".git/config", "out/.env.production", ".npmrc", "out/.workbuddy-ai/memory.json"]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                guard.inspect_content(name, b"secret")

    def test_inline_maps_fail(self):
        for data in [b"//# sourceMappingURL=data:application/json;base64,e30=", b"/*# sourceMappingURL = data:application/json,{} */"]:
            with self.subTest(data=data), self.assertRaises(ValueError):
                guard.inspect_content("out/main/index.js", data)

    def test_disguised_source_map_fails(self):
        with self.assertRaises(ValueError):
            guard.inspect_content("resources/debug.json", b'{"sources":["private.ts"],"sourcesContent":["secret"]}')

    def test_private_source_path_comments_fail(self):
        with self.assertRaises(ValueError):
            guard.inspect_content("app.asar/out/main/chunks/node.js", b"// src/private.ts\nfunction readable() {}")

    def test_truncated_asar_fails(self):
        with self.assertRaises(ValueError):
            guard.inspect_asar("app.asar", asar({"out/index.js": b"12345678"})[:-4])

    def test_zip_scans_nested_asar(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("App.app/Contents/Resources/app.asar", asar({"private.mts": b"source"}))
        with self.assertRaises(ValueError):
            guard.inspect_zip(stream)

    def test_zip_traversal_fails(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("../outside.js", b"source")
        with self.assertRaises(ValueError):
            guard.inspect_zip(stream)

    def test_installer_scans_extra_resources_and_unpacked(self):
        for name in ["native/index.d.ts", "native/swift-build/secret.swift", "app.asar.unpacked/module.cts"]:
            stream = io.BytesIO()
            with zipfile.ZipFile(stream, "w") as archive:
                archive.writestr("App.app/Contents/Resources/app.asar", asar({"out/index.js": b"void 0;"}))
                archive.writestr(f"App.app/Contents/Resources/{name}", b"source")
            with self.subTest(name=name), self.assertRaises(ValueError):
                guard.inspect_zip(stream)

    def test_assets_require_exact_allowlist(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as tmp:
            root = Path(tmp)
            for name in guard.ASSETS:
                (root / name).write_bytes(b"asset")
            self.assertEqual(len(guard.validate_assets(root)), 9)
            (root / guard.APK).unlink()
            with self.assertRaises(ValueError):
                guard.validate_assets(root)
            (root / guard.APK).write_bytes(b"asset")
            (root / "private-source.zip").write_bytes(b"source")
            with self.assertRaises(ValueError):
                guard.validate_assets(root)

    def test_published_digests_match_entire_release(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in guard.ASSETS:
                (root / name).write_bytes(name.encode())
            uploaded = [{"name": name, "digest": "sha256:" + hashlib.sha256(name.encode()).hexdigest()}
                        for name in guard.ASSETS]
            guard.verify_uploads(root, uploaded)
            with self.assertRaises(ValueError):
                guard.verify_uploads(root, uploaded[:-1])
            (root / guard.APK).write_bytes(b"modified")
            with self.assertRaises(ValueError):
                guard.verify_uploads(root, uploaded)

    def test_empty_missing_and_linked_assets_fail(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as tmp:
            root = Path(tmp)
            for name in guard.ASSETS:
                (root / name).write_bytes(b"asset")
            (root / guard.ASSETS[0]).write_bytes(b"")
            with self.assertRaises(ValueError):
                guard.validate_assets(root)
            (root / guard.ASSETS[0]).unlink()
            with self.assertRaises(ValueError):
                guard.validate_assets(root)
            (root / guard.ASSETS[0]).symlink_to(root / guard.ASSETS[1])
            with self.assertRaises(ValueError):
                guard.validate_assets(root)


class AndroidTests(unittest.TestCase):
    def test_only_stable_and_synchronized_versions(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "desktop").mkdir()
            (root / "mobile").mkdir()
            (root / "desktop/package.json").write_text('{"version":"1.1.1"}')
            mobile = root / "mobile/package.json"
            mobile.write_text('{"version":"1.1.1","androidVersionCode":10}')
            self.assertEqual(guard.release_version(root), ("1.1.1", 10))
            for version, code in [("1.1.2", 10), ("1.1.1", 9), ("1.1.1", "10"), ("1.1.1", True)]:
                mobile.write_text(json.dumps({"version": version, "androidVersionCode": code}))
                with self.subTest(version=version, code=code), self.assertRaises(ValueError):
                    guard.release_version(root)
            for version in ["1.1.1-beta", "v1.1.1", "01.1.1", "1.1", "1.1.1\n", "1.1.1000000000"]:
                with self.subTest(version=version), self.assertRaises(ValueError):
                    guard.version_number(version)

    def test_production_signer_required(self):
        report = ("Verified using v2 scheme (APK Signature Scheme v2): true\nNumber of signers: 1\n"
                  f"Signer #1 certificate SHA-256 digest: {guard.ANDROID_CERT}\n")
        guard.check_android_signature(report)
        for bad in [report.replace(guard.ANDROID_CERT, "f" * 64), report.replace("true", "false"),
                    report.replace("signers: 1", "signers: 2"), report + report]:
            with self.assertRaises(ValueError):
                guard.check_android_signature(bad)

    def test_badging_requires_production_package_and_arm64(self):
        report = ("package: name='ai.trapgaint.mobile' versionCode='10' versionName='1.1.1' platformBuildVersionName='15'\n"
                  "native-code: 'arm64-v8a'\n")
        self.assertEqual(guard.android_identity(report), ("1.1.1", 10))
        for bad in [report.replace(".mobile", ".mobile.dev"), report.replace("arm64-v8a", "x86"),
                    report + "application-debuggable\n", report.replace("versionName", "invalid")]:
            with self.assertRaises(ValueError):
                guard.android_identity(bad)

    def test_apk_contains_local_runtime_and_no_private_files(self):
        files = dict.fromkeys(guard.ANDROID_FILES, b"runtime")
        files["assets/capacitor.config.json"] = b'{"appId":"ai.trapgaint.mobile"}'
        files["assets/nodejs/node_modules/jsonc-parser/package.json"] = b'{"name":"jsonc-parser"}'
        files["lib/arm64-v8a/libnpm.so"] = b"launcher"

        def inspect(payload):
            stream = io.BytesIO()
            with zipfile.ZipFile(stream, "w") as archive:
                for name, data in payload.items():
                    archive.writestr(name, data)
            guard.inspect_zip(stream, android=True)

        inspect(files)
        for required in ["assets/nodejs/node_modules/npm/bin/npm-cli.js", "assets/nodejs/node_modules/npm/bin/npx-cli.js",
                         "assets/nodejs/node_modules/jsonc-parser/package.json", "lib/arm64-v8a/libnpm.so"]:
            with self.subTest(missing=required), self.assertRaises(ValueError):
                inspect({name: data for name, data in files.items() if name != required})
            with self.subTest(empty=required), self.assertRaises(ValueError):
                inspect({**files, required: b""})
        additional = {**files, "lib/x86_64/libnode.so": b"runtime"}
        with self.assertRaises(ValueError):
            inspect(additional)
        with self.assertRaises(ValueError):
            inspect({**additional, "lib/x86_64/libnpm.so": b""})
        inspect({**additional, "lib/x86_64/libnpm.so": b"launcher"})
        with self.assertRaises(ValueError):
            inspect({name: value for name, value in files.items() if name != "lib/arm64-v8a/libnode.so"})
        for name in ["assets/key.jks", "assets/MainActivity.java", "assets/private.ts", "assets/config.keystore",
                     "assets/public/page.js.map", "assets/.env", "assets/private.apk"]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                inspect({**files, name: b"source"})
        with self.assertRaises(ValueError):
            inspect({**files, "assets/capacitor.config.json": b'{"appId":"ai.trapgaint.mobile","server":{"url":"remote"}}'})


class RepositoryTests(unittest.TestCase):
    def test_readme_only_snapshot_passes(self):
        guard.validate_public_snapshot(*snapshot())

    def test_only_legacy_versions_can_omit_apk(self):
        data = snapshot()
        data[2].append({"ref": "refs/tags/v1.1.1", "object": {"type": "commit", "sha": guard.PUBLIC_COMMIT}})
        current = copy.deepcopy(data[5][0])
        current["tag_name"] = "v1.1.1"
        data[5].append(current)
        with self.assertRaises(ValueError):
            guard.validate_public_snapshot(*data)
        current["assets"].append({"name": guard.APK, "size": 1, "state": "uploaded"})
        guard.validate_public_snapshot(*data, candidate="1.1.2")
        for version in ["1.0.9", "1.1.1"]:
            with self.subTest(version=version), self.assertRaises(ValueError):
                guard.validate_public_snapshot(*data, candidate=version)
        data[5][0]["assets"].append(current["assets"][-1])
        with self.assertRaises(ValueError):
            guard.validate_public_snapshot(*data)

    def test_source_must_be_public(self):
        data = snapshot()
        data[0]["private"] = True
        with self.assertRaises(ValueError):
            guard.validate_public_snapshot(*data)

    def test_extra_branch_fails(self):
        data = snapshot()
        data[2].append({"ref": "refs/heads/source", "object": {"type": "commit", "sha": guard.PUBLIC_COMMIT}})
        with self.assertRaises(ValueError):
            guard.validate_public_snapshot(*data)

    def test_tag_to_private_commit_fails(self):
        data = snapshot()
        data[2][1]["object"]["sha"] = "1" * 40
        with self.assertRaises(ValueError):
            guard.validate_public_snapshot(*data)

    def test_annotated_tag_fails_closed(self):
        data = snapshot()
        data[2][1]["object"]["type"] = "tag"
        with self.assertRaises(ValueError):
            guard.validate_public_snapshot(*data)

    def test_history_and_tree_changes_fail(self):
        for index, patch in [(3, {"parents": [{"sha": "1" * 40}]}), (4, {"truncated": True}),
                             (4, {"tree": [{"path": "source.ts", "type": "blob", "mode": "100644"}]})]:
            data = snapshot()
            data[index].update(patch)
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                guard.validate_public_snapshot(*data)

    def test_existing_release_source_asset_fails(self):
        data = snapshot()
        data[5][0]["assets"].append({"name": "private.zip", "size": 1, "state": "uploaded"})
        with self.assertRaises(ValueError):
            guard.validate_public_snapshot(*data)

    def test_duplicate_missing_and_partial_assets_fail(self):
        original = snapshot()
        for change in ["duplicate", "missing", "partial"]:
            data = copy.deepcopy(original)
            assets = data[5][0]["assets"]
            if change == "duplicate":
                assets.append(assets[0])
            elif change == "missing":
                assets.pop()
            else:
                assets[0]["state"] = "new"
            with self.subTest(change=change), self.assertRaises(ValueError):
                guard.validate_public_snapshot(*data)


if __name__ == "__main__":
    unittest.main()
