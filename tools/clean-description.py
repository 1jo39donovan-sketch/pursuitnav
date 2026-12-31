"""Reads a pull request description, prints it without AI tools' credit lines."""
import re
import sys

CREDIT = re.compile(
    r"^\s*(?:[\W_]*generated (?:by|with) \[?claude\b.*|https://claude\.ai/code/session_\S+|(?:co-authored-by|claude-session):.*(?:claude|anthropic).*)\s*$",
    re.I,
)

lines = sys.stdin.read().replace("\r\n", "\n").split("\n")
kept = [line for line in lines if not CREDIT.match(line)]
if kept != lines:
    # The rule above the footer goes with it.
    while kept and kept[-1].strip() in ("", "---"):
        kept.pop()
sys.stdout.write("\n".join(kept))
