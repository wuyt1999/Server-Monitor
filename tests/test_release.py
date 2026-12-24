from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from tools import gitee_release as gitee
from tools.release import filenames, verify, sha, SUMS


class FakeGitee:
    def __init__(self):
        self.release = None
        self.uploads = {}

    def request(self, path, fields=None, file=None):
        if path.startswith("/tags/"):
            return self.release
        if fields:
            if self.release:
                raise AssertionError("duplicate release")
            self.release = {"id": 123, "tag_name": fields["tag_name"]}
            return self.release
        if file:
            if file.name in self.uploads:
                raise AssertionError("duplicate upload")
            self.uploads[file.name] = file.read_bytes()
            return {"name": file.name, "id": len(self.uploads)}
        return [{"name": n, "id": i} for i, n in enumerate(self.uploads, 1)]

    def download(self, path, size):
        return list(self.uploads.values())[int(path.split("/")[-2]) - 1]


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)
        self.tag = "v1.2.3"
        self.names = filenames(self.tag)[:-1]
        sums = []
        for name in self.names:
            data = name.encode()
            (self.directory / name).write_bytes(data)
            sums.append(f"{sha(data)}  {name}")
        (self.directory / SUMS).write_text("\n".join(sums), encoding="ascii")
        self.api = FakeGitee()

    def sync(self):
        gitee.mirror(self.api, self.tag, "abc", "Release notes", self.directory, workers=1)

    def test_tags(self):
        for tag in ("v1.0", "1.2.3", "v0.4.0-rc1", "../v0.4.0", "v01.2.3"):
            with self.assertRaises(ValueError):
                filenames(tag)

    @patch("tools.gitee_release.subprocess.check_output")
    def test_annotated_tag_uses_commit(self, output):
        output.return_value = "abc\trefs/tags/v1.2.3\ndef\trefs/tags/v1.2.3^{}\n"
        self.assertEqual(gitee.tag_commit("example", self.tag), "def")

    def test_manifest_rejects_unlisted_files(self):
        (self.directory / "debug.log").touch()
        with self.assertRaises(ValueError):
            verify(self.directory, self.tag)

    def test_corrupt_build_stops_before_publish(self):
        (self.directory / self.names[0]).write_bytes(b"invalid")
        with self.assertRaises(ValueError):
            self.sync()
        self.assertIsNone(self.api.release)

    def test_can_resume_incomplete_release_without_overwrite(self):
        self.sync()
        self.api.uploads.pop(SUMS)
        self.sync()
        self.sync()
        self.assertEqual(set(self.api.uploads), {*self.names, SUMS})

    def test_conflict_stops_without_overwrite(self):
        self.sync()
        self.api.uploads[self.names[0]] = b"unexpected"
        with self.assertRaises(ValueError):
            self.sync()
        self.assertEqual(self.api.uploads[self.names[0]], b"unexpected")
