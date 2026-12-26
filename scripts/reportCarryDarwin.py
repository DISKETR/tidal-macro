"""Darwin-only relative I/O for the verified report carry signer.

Node owns and passes the three directory descriptors. Absolute names only
check visibility. No file is opened, replaced or removed by an absolute path.
"""
import json
import os
import re
import stat
import sys

WORK, STORE, RUNNER = 3, 4, 5
TARGET = 'version.json'
SOURCES = ('market.json', 'news.json', 'calendar.json', 'report.json')
CREATE = os.O_WRONLY | os.O_EXCL | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK
READ = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK


def check(ok):
    if not ok:
        raise ValueError('unsafe carry')


def entry(directory, name):
    return os.stat(name, dir_fd=directory, follow_symlinks=False)


def identity(s):
    return (s.st_dev, s.st_ino, s.st_size, s.st_mode, s.st_uid, s.st_gid,
            s.st_nlink, s.st_mtime_ns, s.st_ctime_ns)


def regular(s):
    return stat.S_ISREG(s.st_mode) and s.st_nlink == 1


def private(s):
    return regular(s) and s.st_uid == os.getuid() and stat.S_IMODE(s.st_mode) == 0o600


def output(s):
    return (regular(s) and s.st_uid == os.getuid() and s.st_mode & 0o600 == 0o600
            and not s.st_mode & 0o7022)


def visible(pins):
    for fd, pin in zip((WORK, STORE, RUNNER), pins):
        path = pin['path']
        check(os.path.realpath(path) == path)
        for s in (os.fstat(fd), os.lstat(path)):
            check(stat.S_ISDIR(s.st_mode) and s.st_uid == os.getuid() and not s.st_mode & 0o022)
            check((str(s.st_dev), str(s.st_ino), s.st_mode) == (pin['dev'], pin['ino'], pin['mode']))


def verify(directory, name, expected, allowed):
    fd = os.open(name, READ, dir_fd=directory)
    try:
        before = os.fstat(fd)
        check(allowed(before) and before.st_size == len(expected))
        with open(fd, 'rb', closefd=False) as stream:
            check(stream.read(len(expected) + 1) == expected)
        check(identity(before) == identity(os.fstat(fd)) == identity(entry(directory, name)))
    finally:
        os.close(fd)


def consume(name):
    fd = os.open(name, CREATE, 0o600, dir_fd=RUNNER)
    try:
        first = os.fstat(fd)
        check(private(first) and first.st_size == 0 and identity(first) == identity(entry(RUNNER, name)))
        os.fsync(fd)
    finally:
        os.close(fd)


def publish(pins, suffix, version, token, sources):
    visible(pins)
    check(os.fstat(WORK).st_dev == os.fstat(STORE).st_dev)
    original = entry(STORE, TARGET)
    check(output(original))
    for name in SOURCES:
        source = entry(STORE, name)
        check(regular(source) and not os.path.samestat(original, source))

    draft = '.tidal-report-carry-version-' + suffix + '.tmp'
    proof = 'tidal-report-carry-' + suffix + '.json'
    fd = os.open(draft, CREATE, 0o600, dir_fd=WORK)
    renamed = False
    try:
        first = os.fstat(fd)
        check(private(first) and not os.path.samestat(first, original))
        check(os.write(fd, version) == len(version))
        if first.st_gid != original.st_gid:
            os.fchown(fd, original.st_uid, original.st_gid)
        os.fchmod(fd, stat.S_IMODE(original.st_mode))
        os.fsync(fd)
        ready = os.fstat(fd)
        check(output(ready) and ready.st_gid == original.st_gid and ready.st_mode == original.st_mode)
        check(ready.st_size == len(version) and identity(ready) == identity(entry(WORK, draft)))
        for name in SOURCES:
            verify(STORE, name, sources[name], regular)
        verify(RUNNER, proof, token, private)
        verify(WORK, '.tidal-report-carry-pending', b'', private)
        visible(pins)
        check(identity(original) == identity(entry(STORE, TARGET)))
        consume(proof + '.used')
        visible(pins)
        check(identity(original) == identity(entry(STORE, TARGET)))
        check(identity(ready) == identity(entry(WORK, draft)))
        os.replace(draft, TARGET, src_dir_fd=WORK, dst_dir_fd=STORE)
        renamed = True
        os.fsync(STORE)
        os.fsync(WORK)
        visible(pins)
        landed = entry(STORE, TARGET)
        check(output(landed) and os.path.samestat(ready, landed) and landed.st_gid == ready.st_gid
              and landed.st_mode == ready.st_mode and landed.st_size == ready.st_size)
        verify(STORE, TARGET, version, lambda s: identity(s) == identity(landed))
        for name in SOURCES:
            verify(STORE, name, sources[name], regular)
        check(identity(landed) == identity(entry(STORE, TARGET)))
    finally:
        try:
            if not renamed:
                try:
                    if os.path.samestat(os.fstat(fd), entry(WORK, draft)):
                        os.unlink(draft, dir_fd=WORK)
                except FileNotFoundError:
                    pass
        finally:
            os.close(fd)


def main():
    stream = sys.stdin.buffer
    header = json.loads(stream.readline(65536))
    check(len(header['pins']) == 3)
    for field in ('run', 'attempt'):
        check(re.fullmatch(r'[1-9][0-9]{0,18}', header[field]))
    sizes = header['sizes']
    check(len(sizes) == 5)
    parts = []
    for size, limit in zip(sizes, (4096, 8 << 20, 2 << 20, 2 << 20, 4 << 20)):
        check(type(size) is int and 0 < size <= limit)
        parts.append(stream.read(size))
        check(len(parts[-1]) == size)
    check(not stream.read(1))
    publish(header['pins'], header['run'] + '-' + header['attempt'], header['version'].encode(),
            parts[0], dict(zip(SOURCES, parts[1:])))
    print('OK')


if __name__ == '__main__':
    main()
