#!/usr/bin/env python3
"""Build unsigned, explicitly non-release CI artifacts from a clean Git checkout."""
import argparse
import shutil
import subprocess
import tempfile
from pathlib import Path

from package import ROOT, build_archives, checksums, fingerprint, package_version, tracked_files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    # Do not build modified checkout files or accidentally include ignored secrets.
    subprocess.run(["git", "-C", str(ROOT), "diff", "--quiet", "HEAD", "--"], check=True)
    paths = tracked_files()
    frozen = {path: (ROOT / path).read_bytes() for path in paths}
    version = package_version(frozen)
    commit = subprocess.check_output(["git", "-C", str(ROOT), "rev-parse", "HEAD"], text=True).strip()
    destination = args.output.resolve()
    if destination == ROOT or destination.exists():
        raise SystemExit("Use a new output directory")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="pagefolio-ci-", dir=destination.parent) as folder:
        stage = Path(folder)
        artifacts = build_archives(stage, frozen, version, suffix="-ci")
        (stage / "BUILD-INFO.txt").write_text(
            f"Pagefolio {version} (unsigned CI build)\nCommit: {commit}\n"
            f"Source fingerprint: {fingerprint(frozen)}\n"
            "Not a signed or manually security-reviewed release.\n"
        )
        artifacts.append("BUILD-INFO.txt")
        checksums(stage, artifacts)
        # Publish only after every package and checksum has been generated.
        destination.mkdir()
        for name in [*artifacts, "SHA256SUMS.txt"]:
            shutil.move(stage / name, destination / name)
    print(f"Built {version} CI archives from {commit}")


if __name__ == "__main__":
    main()
