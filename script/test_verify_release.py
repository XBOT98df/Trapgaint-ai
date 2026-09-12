import copy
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
        {"full_name": guard.SOURCE_REPOSITORY, "private": True},
        {"full_name": guard.UPDATES_REPOSITORY, "private": False, "fork": False, "default_branch": "main"},
        [{"ref": "refs/heads/main", "object": {"type": "commit", "sha": guard.PUBLIC_COMMIT}},
         {"ref": "refs/tags/v1.0.6", "object": {"type": "commit", "sha": guard.PUBLIC_COMMIT}}],
        {"sha": guard.PUBLIC_COMMIT, "parents": []},
        {"truncated": False, "tree": [{"path": "README.md", "type": "blob", "mode": "100644"}]},
        [{"tag_name": "v1.0.6", "assets": [{"name": name, "state": "uploaded", "size": 1} for name in guard.ASSETS]}],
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
            self.assertEqual(len(guard.validate_assets(root)), 8)
            (root / "private-source.zip").write_bytes(b"source")
            with self.assertRaises(ValueError):
                guard.validate_assets(root)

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


class RepositoryTests(unittest.TestCase):
    def test_readme_only_snapshot_passes(self):
        guard.validate_public_snapshot(*snapshot())

    def test_source_must_be_private(self):
        data = snapshot()
        data[0]["private"] = False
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
