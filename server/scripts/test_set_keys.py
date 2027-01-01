"""set-keys.sh with a docker and a curl that only pretend, and a made-up key:
what's typed ends up in .env, typing mistakes are caught, a failed check puts
the old settings back, and undo does too. The Apple key goes the whole way:
a .p8 file, tools/apple-key-groups.sh, typed in, and read by Node as the same
key. pytest server/scripts"""

import base64
import hashlib
import os
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
GROUPS = HERE.parents[1] / "tools/apple-key-groups.sh"
PASSWORD = "abcdef-ghijk1-mnoPqr"
OLD = "DOMAIN=test.example\nSTATS_TOKEN=old\nVERSION=1111111\n"


@pytest.fixture
def server(tmp_path):
    folder = tmp_path / "server"
    (folder / "scripts").mkdir(parents=True)
    for name in ("lib.sh", "set-keys.sh"):
        shutil.copy(HERE / name, folder / "scripts" / name)
    (folder / "scripts/check-server.sh").write_text("exit 0\n")
    (folder / ".env").write_text(OLD)
    bin_ = tmp_path / "bin"
    bin_.mkdir()
    # Apple's answer, and the usage page's, come from files the test writes.
    (tmp_path / "apple").write_text("accepted")
    (tmp_path / "stats").write_text("200")
    (bin_ / "docker").write_text(f'#!/bin/sh\n[ "$2" = exec ] && cat {tmp_path}/apple\nexit 0\n')
    (bin_ / "curl").write_text(f"#!/bin/sh\ncat > {tmp_path}/header\ncat {tmp_path}/stats\n")
    for f in bin_.iterdir():
        f.chmod(0o755)
    return tmp_path


def run(server, typed, *args):
    env = {**os.environ, "PATH": f"{server}/bin:{os.environ['PATH']}", "UPDATE_LOCK": f"{server}/lock", "LOCK_WAIT": "1"}
    return subprocess.run(["bash", str(server / "server/scripts/set-keys.sh"), *args], capture_output=True, text=True,
                          input="\n".join(typed) + "\n", env=env, timeout=30)


def settings(server):
    lines = (server / "server/.env").read_text().splitlines()
    return dict(line.split("=", 1) for line in lines)


def make_key(tmp_path):
    """A .p8 as Apple gives it, and the lines apple-key-groups.sh says to type."""
    p8 = tmp_path / "AuthKey_ABCDE12345.p8"
    made = subprocess.run("openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt",
                          shell=True, check=True, capture_output=True).stdout
    p8.write_bytes(made)
    out = subprocess.run(["bash", str(GROUPS), str(p8)], check=True, capture_output=True, text=True).stdout
    assert "Key ID:  ABCDE12345" in out
    typed = [line.split(":", 1)[1].strip() for line in out.splitlines() if line.startswith(("Group", "Last"))]
    assert len(typed) == 9
    return p8, typed


def test_sets_both_and_the_key_is_the_same_one(server):
    p8, typed = make_key(server)
    r = run(server, [PASSWORD, PASSWORD, *typed, "abcde12345", "TEAM123456"])
    assert r.returncode == 0, r.stdout + r.stderr
    assert "ALL DONE" in r.stdout
    now = settings(server)
    assert (now["STATS_TOKEN"], now["APNS_KEY_ID"], now["APNS_TEAM_ID"]) == (PASSWORD, "ABCDE12345", "TEAM123456")
    assert now["DOMAIN"] == "test.example"
    assert (server / "header").read_text() == f"Authorization: Bearer {PASSWORD}\n"
    # Node reads what the API will read, and finds the public half that's in Apple's file.
    public = ("const {createPublicKey:p}=require('crypto');"
              "console.log(p(require('fs').readFileSync(0)).export({type:'spki',format:'pem'}))")
    ours = subprocess.run(["node", "-e", public], input=base64.b64decode(now["APNS_KEY"]), check=True, capture_output=True).stdout
    apples = subprocess.run(["node", "-e", public], input=p8.read_bytes(), check=True, capture_output=True).stdout
    assert ours == apples
    assert (server / "server/.env.before-keys").stat().st_mode == (server / "server/.env").stat().st_mode
    assert now["APNS_KEY"] not in r.stdout


def test_catches_typing_mistakes(server):
    # Two check digits miss 1 slip in 256 (the last 4 catch those), so use slips they don't miss.
    def caught(group):
        return hashlib.sha256(f"1:{group[:8]}".encode()).hexdigest()[:2] != group[-2:]

    swapped = ""
    while not (swapped and caught(swapped)):
        _, typed = make_key(server)
        swapped = typed[1]  # the second group typed as the first
    wrong = next(w for w in (c + typed[0][1:] for c in "0123456789abcdef") if caught(w))
    r = run(server, ["short", PASSWORD, PASSWORD + "x", PASSWORD, PASSWORD, wrong, swapped,
                     *typed, "ABCDE1234", "ABCDE12345", "TEAM123456"])
    assert r.returncode == 0, r.stdout + r.stderr
    assert r.stdout.count("typing mistake") == 2
    assert "don't match" in r.stdout and "exactly 10" in r.stdout


def test_enter_leaves_things_alone(server):
    r = run(server, ["", ""])
    assert r.returncode == 0 and "Nothing changed" in r.stdout
    assert (server / "server/.env").read_text() == OLD


def test_stops_if_nobody_answers(server):
    r = run(server, [PASSWORD])
    assert r.returncode == 1 and "Nothing was changed" in r.stdout
    assert (server / "server/.env").read_text() == OLD


@pytest.mark.parametrize("name,answer", [("apple", "Apple refused a push alert (403 InvalidProviderToken)"), ("stats", "401")])
def test_a_failed_check_puts_the_old_settings_back(server, name, answer):
    _, typed = make_key(server)
    (server / name).write_text(answer)
    r = run(server, [PASSWORD, PASSWORD, *typed, "ABCDE12345", "TEAM123456"])
    assert r.returncode == 1 and "working as before" in r.stdout
    assert answer in r.stdout
    now = settings(server)
    assert now["STATS_TOKEN"] == "old" and not now.get("APNS_KEY")


def test_undo_leaves_everything_else(server):
    assert run(server, [PASSWORD, PASSWORD, ""]).returncode == 0
    env = server / "server/.env"
    env.write_text(env.read_text().replace("1111111", "2222222"))  # an update since
    assert run(server, [], "undo").returncode == 0
    now = settings(server)
    assert now["STATS_TOKEN"] == "old" and now["VERSION"] == "2222222"


def test_refuses_something_that_isnt_a_push_key(tmp_path):
    rsa = tmp_path / "AuthKey_ABCDE12345.p8"
    rsa.write_bytes(subprocess.run(["openssl", "genpkey", "-algorithm", "RSA"], check=True, capture_output=True).stdout)
    r = subprocess.run(["bash", str(GROUPS), str(rsa)], capture_output=True, text=True)
    assert r.returncode == 1 and "isn't an Apple push key" in r.stdout
