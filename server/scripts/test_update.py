"""update.sh against a fake server: a commit whose checks fail is rolled back and
not tried again; the next good commit goes live; and nothing is taken before
its CI has passed. pytest server/scripts"""

import json
import os
import shutil
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent


def git(cwd, *args):
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True,
                   env={**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t",
                        "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"})


def commit(work, checks_pass, message):
    """A commit whose server checks pass or fail (check-server.sh is in the commit, as in real life)."""
    (work / "server/scripts/check-server.sh").write_text(f"exit {0 if checks_pass else 1}\n")
    (work / "version.txt").write_text(message)
    git(work, "add", "-A")
    git(work, "commit", "-qm", message)
    git(work, "push", "-q", "origin", "HEAD:main")
    return subprocess.run(["git", "rev-parse", "HEAD"], cwd=work, capture_output=True, text=True).stdout.strip()


def setup(tmp_path):
    origin, work, server = tmp_path / "origin.git", tmp_path / "work", tmp_path / "server"
    git(tmp_path, "init", "-q", "--bare", "-b", "main", str(origin))
    git(tmp_path, "clone", "-q", str(origin), str(work))
    scripts = work / "server/scripts"
    scripts.mkdir(parents=True)
    shutil.copy(HERE / "update.sh", scripts / "update.sh")
    for stub in ("cron.sh", "build-places.sh", "build-geocoder.sh", "valhalla-limits.sh"):
        (scripts / stub).write_text("exit 0\n")
    (work / ".gitignore").write_text("server/.env\nserver/data/\n")
    good = commit(work, True, "first")
    git(tmp_path, "clone", "-q", str(origin), str(server))
    (server / "server/.env").write_text("DOMAIN=test.example\nNOMINATIM_DATA=./x\n")
    (server / "server/data/places").mkdir(parents=True)
    (server / "server/data/places/roads.txt.gz").write_text("x")
    # A docker that does nothing but note it was asked to rebuild.
    bin_ = tmp_path / "bin"
    bin_.mkdir()
    (bin_ / "docker").write_text(f"#!/bin/sh\necho \"$*\" >> {tmp_path}/docker.log\n")
    (bin_ / "docker").chmod(0o755)
    return work, server, good, bin_


def ci_says(tmp_path, sha, conclusion, status="completed", event="push", branch="main"):
    """GitHub's answer about CI runs, as a file curl can read."""
    (tmp_path / "runs.json").write_text(json.dumps(
        {"workflow_runs": [{"head_sha": sha, "status": status, "conclusion": conclusion,
                            "event": event, "head_branch": branch}] if sha else []}))


def run_update(tmp_path, server, bin_, ci=True, **env):
    if ci:
        new = subprocess.run(["git", "ls-remote", "origin", "refs/heads/main"], cwd=server, capture_output=True, text=True)
        ci_says(tmp_path, new.stdout.split()[0], "success")
    return subprocess.run(["bash", str(server / "server/scripts/update.sh")], capture_output=True, text=True,
                          env={**os.environ, "PATH": f"{bin_}:{os.environ['PATH']}",
                               "UPDATE_LOCK": str(tmp_path / "update.lock"),
                               "CI_RUNS_API": f"file://{tmp_path}/runs.json", **env})


def head(server):
    return subprocess.run(["git", "rev-parse", "HEAD"], cwd=server, capture_output=True, text=True).stdout.strip()


def docker_calls(tmp_path):
    log = tmp_path / "docker.log"
    return log.read_text().count("compose up") if log.exists() else 0


def test_nothing_new_does_nothing(tmp_path):
    work, server, good, bin_ = setup(tmp_path)
    assert run_update(tmp_path, server, bin_).returncode == 0
    assert head(server) == good and docker_calls(tmp_path) == 0


def test_a_failing_update_rolls_back_and_isnt_retried(tmp_path):
    work, server, good, bin_ = setup(tmp_path)
    bad = commit(work, False, "broken")
    result = run_update(tmp_path, server, bin_)
    assert result.returncode == 1
    assert head(server) == good  # back on the version that worked
    assert "going back" in result.stdout
    assert (server / "server/data/update-failed").read_text().strip() == bad
    assert "VERSION=" + good[:7] in (server / "server/.env").read_text()
    calls = docker_calls(tmp_path)
    assert calls == 2  # the bad version, then the good one again
    # Five minutes later: the same broken commit isn't tried again.
    assert run_update(tmp_path, server, bin_).returncode == 0
    assert docker_calls(tmp_path) == calls and head(server) == good


def test_the_next_good_commit_goes_live(tmp_path):
    work, server, good, bin_ = setup(tmp_path)
    commit(work, False, "broken")
    run_update(tmp_path, server, bin_)
    fixed = commit(work, True, "fixed")
    result = run_update(tmp_path, server, bin_)
    assert result.returncode == 0, result.stdout + result.stderr
    assert head(server) == fixed and "live on" in result.stdout
    assert not (server / "server/data/update-failed").exists()
    assert "VERSION=" + fixed[:7] in (server / "server/.env").read_text()


def test_waits_while_the_weekly_map_build_runs(tmp_path):
    work, server, good, bin_ = setup(tmp_path)
    commit(work, True, "new")
    (server / "server/data/valhalla-next").mkdir()
    assert run_update(tmp_path, server, bin_).returncode == 0
    assert head(server) == good and docker_calls(tmp_path) == 0


def test_takes_a_commit_only_once_its_ci_passed(tmp_path):
    work, server, good, bin_ = setup(tmp_path)
    new = commit(work, True, "new")

    def waits(what):
        result = run_update(tmp_path, server, bin_, ci=False)
        assert result.returncode == 0 and what in result.stdout, result.stdout + result.stderr
        assert head(server) == good and docker_calls(tmp_path) == 0
        # Not written off as a failed version: it's tried again in 5 minutes.
        assert not (server / "server/data/update-failed").exists()

    waits("no answer from GitHub")
    (tmp_path / "runs.json").write_text("<html>Unicorn!</html>")
    waits("no answer from GitHub")
    ci_says(tmp_path, None, None)
    waits("not started")
    ci_says(tmp_path, good, "success")  # another commit's pass doesn't count
    waits("not started")
    ci_says(tmp_path, new, "success", event="pull_request")  # nor a pull request's
    waits("not started")
    ci_says(tmp_path, new, "success", branch="other")  # nor another branch's
    waits("not started")
    ci_says(tmp_path, new, None, "in_progress")
    waits("in_progress")
    ci_says(tmp_path, new, "failure")
    waits("failure")
    ci_says(tmp_path, new, "success")  # run again, and passed
    assert run_update(tmp_path, server, bin_, ci=False).returncode == 0
    assert head(server) == new


def test_can_be_told_not_to_wait_for_ci(tmp_path):
    work, server, good, bin_ = setup(tmp_path)
    new = commit(work, True, "urgent")
    run_update(tmp_path, server, bin_, ci=False, SKIP_CI_CHECK="1")
    assert head(server) == new


def test_caddy_restarts_only_when_its_settings_change(tmp_path):
    work, server, good, bin_ = setup(tmp_path)
    log = tmp_path / "docker.log"
    commit(work, True, "no change to Caddy")
    run_update(tmp_path, server, bin_)
    assert "--force-recreate" not in log.read_text()
    (work / "server/Caddyfile").write_text("new settings")
    commit(work, True, "Caddy settings")
    run_update(tmp_path, server, bin_)
    assert log.read_text().count("--force-recreate --no-deps caddy") == 1
    # A version that fails its checks takes its Caddy settings back out with it.
    (work / "server/Caddyfile").write_text("bad settings")
    commit(work, False, "bad Caddy settings")
    run_update(tmp_path, server, bin_)
    assert log.read_text().count("--force-recreate --no-deps caddy") == 3


def cut_off(tmp_path, server, bin_, during):
    """An update whose machine stops at the nth docker rebuild (docker takes the updater down with it)."""
    docker = (bin_ / "docker").read_text()
    (bin_ / "docker").write_text(docker + f'[ "$(grep -c "compose up" {tmp_path}/docker.log)" = {during} ] && kill -9 $PPID\n')
    assert run_update(tmp_path, server, bin_).returncode != 0
    (bin_ / "docker").write_text(docker)
    (tmp_path / "docker.log").unlink()


def test_an_update_cut_off_partway_is_finished_next_time(tmp_path):
    work, server, good, bin_ = setup(tmp_path)
    new = commit(work, True, "new")
    cut_off(tmp_path, server, bin_, during=1)
    assert head(server) == new  # the code moved on, but it was never built and checked
    result = run_update(tmp_path, server, bin_)
    assert result.returncode == 0, result.stdout + result.stderr
    assert f"going back to {good[:7]} first" in result.stdout and f"live on {new[:7]}" in result.stdout
    assert head(server) == new and docker_calls(tmp_path) == 3  # the old one, its Caddy, the new one
    assert not (server / "server/data/update-started").exists()


def test_going_back_cut_off_partway_is_finished_next_time(tmp_path):
    work, server, good, bin_ = setup(tmp_path)
    commit(work, False, "broken")
    cut_off(tmp_path, server, bin_, during=2)
    assert run_update(tmp_path, server, bin_).returncode == 0
    assert head(server) == good and docker_calls(tmp_path) == 2  # rebuilt, and the broken one not tried again
    assert not (server / "server/data/update-started").exists()


def test_cut_off_before_the_code_moved_or_after_the_checks(tmp_path):
    work, server, good, bin_ = setup(tmp_path)
    started = server / "server/data/update-started"
    new = commit(work, True, "new")
    started.write_text(good)  # noted, and nothing else done yet
    assert run_update(tmp_path, server, bin_).returncode == 0
    assert head(server) == new and not started.exists()
    started.write_text(good)  # live and checked, but the note not yet removed
    assert run_update(tmp_path, server, bin_).returncode == 0
    assert head(server) == new and not started.exists()
    calls = docker_calls(tmp_path)
    assert run_update(tmp_path, server, bin_).returncode == 0
    assert docker_calls(tmp_path) == calls  # settled: nothing more to do


def test_a_note_that_makes_no_sense_doesnt_block_updates(tmp_path):
    work, server, good, bin_ = setup(tmp_path)
    started = server / "server/data/update-started"
    started.write_text("0" * 40)
    new = commit(work, True, "new")
    assert run_update(tmp_path, server, bin_).returncode == 0
    assert head(server) == new and not started.exists()


def test_a_new_version_gets_its_try_when_going_back_fails(tmp_path):
    work, server, good, bin_ = setup(tmp_path)
    started = server / "server/data/update-started"
    started.write_text(good)
    docker = (bin_ / "docker").read_text()
    # The old version can't be built any more.
    (bin_ / "docker").write_text(docker + f"grep -q VERSION={good[:7]} .env && exit 1\nexit 0\n")
    assert run_update(tmp_path, server, bin_).returncode == 0
    assert started.exists()  # nothing newer: tried again next time
    new = commit(work, True, "fixed")
    assert run_update(tmp_path, server, bin_).returncode == 0
    assert head(server) == new and not started.exists()
