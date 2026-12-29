"""Verify the contents of each Tauri installer before staging it for upload."""

import hashlib
import io
import json
import plistlib
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory


def require(condition, message):
    if not condition:
        raise ValueError(message)


def one(directory, pattern):
    matches = list(directory.glob(pattern))
    require(len(matches) == 1, f"Expected one {directory}/{pattern}, got {matches}")
    return matches[0]


def verify_dmg(package, work, target):
    # Tauri skips signing the outer DMG for identity "-"; verify the app inside it.
    subprocess.run(["hdiutil", "verify", package], check=True)
    subprocess.run(
        ["hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", work, package],
        check=True,
    )
    try:
        app = one(work, "*.app")
        info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
        binary = app / "Contents/MacOS" / info["CFBundleExecutable"]
        arch = subprocess.check_output(["lipo", "-archs", binary], text=True).strip()
        expected = "arm64" if target.startswith("aarch64-") else "x86_64"
        require(arch == expected, f"Expected {expected}, got {arch} in {binary}")
        subprocess.run(["codesign", "--verify", "--deep", "--strict", app], check=True)
        details = subprocess.check_output(["codesign", "-dv", app], stderr=subprocess.STDOUT)
        require(b"Signature=adhoc" in details, f"Expected an ad-hoc signature on {app}")
    finally:
        subprocess.run(["hdiutil", "detach", work], check=True)


def extract_windows(package, kind, directory):
    # Force the outer format: 7-Zip otherwise sometimes opens the inner CAB directly.
    subprocess.run(
        ["7z", "x", f"-t{kind}", "-y", f"-o{directory}", package], check=True
    )


def verify_windows(package, work, kind):
    if kind == "msi":
        extract_windows(package, "Compound", work)
        payload = work / "payload"
        extract_windows(one(work, "*.cab"), "Cab", payload)
        # WiX stores File IDs instead of filenames. There is one app executable
        # in this project's CAB; the runtime is a separate MSI Binary stream.
        binaries = []
        for entry in payload.rglob("*"):
            if entry.is_file():
                with entry.open("rb") as stream:
                    if stream.read(2) == b"MZ":
                        binaries.append(entry)
        require(len(binaries) == 1, f"Expected one application binary, got {binaries}")
        binary = binaries[0]
    else:
        extract_windows(package, "Nsis", work)
        # The NSIS launcher itself can be 32-bit even for an x64 application.
        binary = one(work, "**/storyweave.exe")

    with binary.open("rb") as stream:
        require(stream.read(2) == b"MZ", f"Invalid executable: {binary}")
        stream.seek(0x3C)
        stream.seek(int.from_bytes(stream.read(4), "little"))
        require(stream.read(6) == b"PE\0\0\x64\x86", f"Not an x64 PE: {binary}")

    # MSI stores this as a Binary stream, NSIS under $TEMP. Exclude small bootstrappers.
    runtime = one(work, "**/*WebView2*Installer*")
    with runtime.open("rb") as stream:
        require(
            stream.read(2) == b"MZ" and runtime.stat().st_size > 50 * 1024**2,
            f"Missing or truncated offline WebView2 installer in {package}",
        )


def verify_elf(binary):
    with binary.open("rb") as stream:
        header = stream.read(20)
    # ELF64, little endian, EM_X86_64.
    require(
        header[:6] == b"\x7fELF\x02\x01" and header[18:20] == b"\x3e\x00",
        f"Not an x86-64 ELF: {binary}",
    )


def verify_linux(package, work, kind):
    if kind == "deb":
        arch = subprocess.check_output(["dpkg-deb", "-f", package, "Architecture"])
        require(arch.strip() == b"amd64", f"Unexpected Debian architecture: {arch}")
        subprocess.run(["dpkg-deb", "-x", package, work], check=True)
        root = work
        launcher = one(root / "usr/share/applications", "*.desktop").read_text(encoding="utf-8")
        for arg in ("--new-window", "--recent"):
            require(any(line.startswith("Exec=") and "storyweave" in line.lower() and line.endswith(arg)
                        for line in launcher.splitlines()), f"Missing desktop action: {arg}")
    else:
        verify_elf(package)
        subprocess.run(
            [package, "--appimage-extract"], cwd=work, check=True, stdout=subprocess.DEVNULL
        )
        root = work / "squashfs-root"
        require((root / "AppRun").is_file(), f"Missing AppRun in {package}")
    verify_elf(root / "usr/bin/storyweave")


def verify_and_stage(target, kind):
    # Respect CARGO_TARGET_DIR and Cargo's workspace configuration just as Tauri does.
    metadata = subprocess.check_output([
        "cargo", "metadata", "--format-version=1", "--no-deps", "--locked",
        "--manifest-path", "src-tauri/Cargo.toml",
    ])
    directory = Path(json.loads(metadata)["target_directory"]) / target / "release/bundle" / kind
    suffix = {"appimage": "AppImage", "nsis": "exe"}.get(kind, kind)
    package = one(directory, f"*.{suffix}").resolve()
    require(package.is_file() and package.stat().st_size, f"Empty package: {package}")
    print(f"Verifying {package}", flush=True)
    with TemporaryDirectory() as tmp:
        if kind == "dmg":
            verify_dmg(package, Path(tmp), target)
        elif kind in ("msi", "nsis"):
            verify_windows(package, Path(tmp), kind)
        elif kind in ("deb", "appimage"):
            verify_linux(package, Path(tmp), kind)
        else:
            raise ValueError(f"Unknown package type: {kind}")

    output = Path("artifacts") / kind
    output.mkdir(parents=True, exist_ok=True)
    staged = output / package.name
    shutil.copy2(package, staged)
    with staged.open("rb") as stream:
        digest = hashlib.sha256(stream.read()).hexdigest()
    (output / "SHA256SUMS").write_bytes(f"{digest}  {package.name}\n".encode("utf-8"))


if __name__ == "__main__":
    # Windows CI may redirect output through CP1252, which cannot encode 墨织.
    for stream in (sys.stdout, sys.stderr):
        if isinstance(stream, io.TextIOWrapper):
            stream.reconfigure(encoding="utf-8", errors="backslashreplace")
    target, primary, *secondary = sys.argv[1:]
    for bundle in [primary, *secondary]:
        verify_and_stage(target, bundle)
