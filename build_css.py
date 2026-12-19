"""Rebuild public/css/styles.css from styles/input.css (Tailwind CSS v4, via the pytailwindcss standalone binary).

    python build_css.py            one build
    python build_css.py --watch    rebuild on every change

The built CSS is committed, so you only need this after changing Tailwind classes in views/ or public/js/.
Install the tool once:  pip install -r requirements-dev.txt
"""
import subprocess
import sys

cmd = [sys.executable, "-m", "pytailwindcss", "-i", "styles/input.css", "-o", "public/css/styles.css"]
cmd += ["--watch"] if "--watch" in sys.argv else ["--minify"]
raise SystemExit(subprocess.call(cmd))
