"""Check the exact checkout. --write only updates the checksum inventory."""
import argparse
import hashlib
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def inventory():
    files = sorted(p for d in ['assets','download'] for p in (ROOT/d).rglob('*') if p.is_file())
    files += [ROOT / name for name in ['index.html','manifest.webmanifest','pwa-shell.js','sw.js']]
    return ''.join(f'{hashlib.sha256(file.read_bytes()).hexdigest()}  {file.relative_to(ROOT).as_posix()}\n'
                   for file in files).encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--write', action='store_true')
    args = parser.parse_args()
    subprocess.run([sys.executable, str(ROOT/'tools/pwa-shell.py'), '--check'], check=True)
    for script in [ROOT/'sw.js', ROOT/'pwa-shell.js', *sorted((ROOT/'assets').glob('*.js'))]:
        subprocess.run(['node','--check',str(script)], check=True)
    html = (ROOT/'index.html').read_text(encoding='utf-8')
    version = re.search(r'name="application-version" content="([^"]+)"',html)[1]
    latest = re.search(r'^## v(\S+)',(ROOT/'CHANGELOG.md').read_text(encoding='utf-8'),re.M)[1]
    if version != latest:
        raise SystemExit('Application version differs from latest changelog entry')
    if not version.endswith('-dev') and not (ROOT/'download'/f'nai-lens-studio-v{version}-standalone.html').is_file():
        raise SystemExit('Missing versioned download')
    destination = ROOT/'SHA256SUMS.txt'
    expected = inventory()
    if args.write:
        destination.write_bytes(expected)
    elif destination.read_bytes() != expected:
        raise SystemExit('Stale SHA256SUMS.txt. Review changes and run python tools/check-release.py --write')
    print('PASS JavaScript syntax, shell, version and runtime checksums',version)


if __name__ == '__main__':
    main()
