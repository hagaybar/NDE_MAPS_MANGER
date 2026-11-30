#!/usr/bin/env python3
"""issue-approved: does the issue this PR closes carry a valid WSL stamp? (factory M1 step 3)

The stamp is an issue comment posted from WSL (agent-sandbox scripts/stamp.py) holding a block:

    ```stamp
    stamp v1 <owner/repo>#<issue> risk=<low|medium|high> at=<ISO time>
    -----BEGIN SSH SIGNATURE-----
    ...
    -----END SSH SIGNATURE-----
    ```

signed with a key that exists only on WSL (never in the sandbox). This script checks the signature
with the public key in the repo's base branch (.github/stamp-key.pub) and that the signed line names
this repo and this issue, so a stamp can't be copied to another issue or repo.

Usage (in CI, with GH_TOKEN):  verify_stamp.py <owner/repo> <pr number> <path to stamp-key.pub>
Local check of one comment:     verify_stamp.py --comment <file> <owner/repo> <issue> <pub>
Exit 0: every issue the PR closes is stamped (prints the risk). Exit 1: not.
Standard library + ssh-keygen only.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.request

NAMESPACE = "tau-stamp"
IDENTITY = "wsl-stamp"
BLOCK_RE = re.compile(r"```stamp\n(stamp v1 [^\n]+)\n(-----BEGIN SSH SIGNATURE-----\n.*?\n-----END SSH SIGNATURE-----)\n```", re.S)
LINE_RE = re.compile(r"^stamp v1 (?P<repo>[A-Za-z0-9._-]+/[A-Za-z0-9._-]+)#(?P<issue>\d+) risk=(?P<risk>low|medium|high) at=\S+$")
CLOSES_RE = re.compile(r"\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b", re.I)


def verify_line(line, signature, pubkey):
    """True if `signature` is a valid signature of `line` by the key in `pubkey` (a path)."""
    key = open(pubkey).read().strip()
    with tempfile.TemporaryDirectory() as d:
        allowed = os.path.join(d, "allowed")
        sig = os.path.join(d, "sig")
        with open(allowed, "w") as f:
            f.write(f'{IDENTITY} namespaces="{NAMESPACE}" {key}\n')
        with open(sig, "w") as f:
            f.write(signature + "\n")
        p = subprocess.run(["ssh-keygen", "-Y", "verify", "-f", allowed, "-I", IDENTITY, "-n", NAMESPACE,
                            "-s", sig], input=line.encode(), capture_output=True)
        return p.returncode == 0


def stamp_in(body, repo, issue, pubkey):
    """The risk of the first valid stamp for repo#issue in a comment body, or None."""
    for line, signature in BLOCK_RE.findall(body or ""):
        m = LINE_RE.match(line)
        if m and m["repo"].lower() == repo.lower() and int(m["issue"]) == int(issue) \
                and verify_line(line, signature, pubkey):
            return m["risk"]
    return None


def gh(path):
    req = urllib.request.Request(f"https://api.github.com/{path}",
                                 headers={"Authorization": f"Bearer {os.environ['GH_TOKEN']}",
                                          "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def comments(repo, issue):
    out, page = [], 1
    while True:
        batch = gh(f"repos/{repo}/issues/{issue}/comments?per_page=100&page={page}")
        out += batch
        if len(batch) < 100:
            return out
        page += 1


def main(argv):
    if argv[:1] == ["--comment"]:
        _, path, repo, issue, pub = argv
        risk = stamp_in(open(path).read(), repo, issue, pub)
        print(risk or "no valid stamp")
        return 0 if risk else 1
    repo, pr, pub = argv
    body = gh(f"repos/{repo}/pulls/{pr}").get("body") or ""
    issues = sorted(set(int(n) for n in CLOSES_RE.findall(body)))
    if not issues:
        print("Not approved: the PR closes no issue (add 'Closes #N' for a stamped issue).")
        return 1
    bad = []
    for n in issues:
        risks = [r for c in comments(repo, n) if (r := stamp_in(c.get("body"), repo, n, pub))]
        if risks:
            print(f"#{n}: stamped, risk {risks[-1]}")
        else:
            bad.append(n)
    if bad:
        print("Not approved: no valid WSL stamp on " + ", ".join(f"#{n}" for n in bad) +
              ". Ask the owner, or wait for the WSL triage.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
