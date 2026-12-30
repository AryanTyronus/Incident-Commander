#!/usr/bin/env python3
"""Deterministically build the clean Agensi.io Agent Skill package outside Vite's dist/."""
import os
import shutil
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKILL_SRC = os.path.join(ROOT, 'skill')
OUT_BASE = os.path.join(ROOT, 'release', 'agensi')
PKG_DIR = os.path.join(OUT_BASE, 'incident-commander')
OUT_ZIP = os.path.join(OUT_BASE, 'incident-commander.zip')
FIXED_DT = (2026, 12, 30, 0, 0, 0)

FILES = [
    ('SKILL.md', os.path.join(SKILL_SRC, 'SKILL.md')),
    ('README.md', os.path.join(SKILL_SRC, 'README.md')),
    ('LICENSE', os.path.join(ROOT, 'LICENSE')),
    ('assets/mcp-config.json', os.path.join(SKILL_SRC, 'assets', 'mcp-config.json')),
    ('references/installation.md', os.path.join(SKILL_SRC, 'references', 'installation.md')),
    ('references/tools.md', os.path.join(SKILL_SRC, 'references', 'tools.md')),
    ('references/security.md', os.path.join(SKILL_SRC, 'references', 'security.md')),
    ('references/troubleshooting.md', os.path.join(SKILL_SRC, 'references', 'troubleshooting.md')),
]

if os.path.exists(PKG_DIR):
    shutil.rmtree(PKG_DIR)
os.makedirs(PKG_DIR, exist_ok=True)

entries = []
for rel, src in sorted(FILES, key=lambda item: item[0]):
    dest = os.path.join(PKG_DIR, rel)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    shutil.copyfile(src, dest)
    entries.append((f'incident-commander/{rel}', src))

with zipfile.ZipFile(OUT_ZIP, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
    for arcname, src in entries:
        with open(src, 'rb') as f:
            data = f.read()
        info = zipfile.ZipInfo(arcname, date_time=FIXED_DT)
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o100644 << 16
        zf.writestr(info, data)

print(f'Built {PKG_DIR} and {OUT_ZIP} ({len(entries)} entries).')
