"""Private, fail-closed macOS watchlist lifecycle. No provider API or trading calls here."""
import argparse
import contextlib
import datetime as dt
import fcntl
import hashlib
import getpass
import http.client
from html.parser import HTMLParser
import json
import os
from pathlib import Path, PurePosixPath
import plistlib
import re
import shutil
import socket
import sqlite3
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
import uuid
from urllib.parse import urlsplit

REMOTE = 'https://github.com/DISKETR/tidal-macro.git'
LABEL = 'com.tidalmacro.watchlist'
PORT = 8765
SHA = re.compile(r'[0-9a-f]{40}')
GEN = re.compile(r'[0-9a-f]{40}-[0-9a-f]{12}')
SNAP = ('calendar.json', 'market.json', 'news.json', 'report.json', 'version.json')
KEYS = {'ALPACA_API_KEY', 'ALPACA_SECRET_KEY', 'FINNHUB_API_KEY',
        'WATCHLIST_ORIGIN', 'WATCHLIST_TAILSCALE_USER'}
DEFAULT_ORIGIN = f'http://127.0.0.1:{PORT}'
TEMPLATE = f'''# One literal KEY=value per line. No shell interpolation or quoting.
WATCHLIST_ORIGIN={DEFAULT_ORIGIN}
WATCHLIST_TAILSCALE_USER=
ALPACA_API_KEY=
ALPACA_SECRET_KEY=
FINNHUB_API_KEY=
'''

class Problem(Exception):
    pass

def fail(msg):
    raise Problem(msg)

def root():
    return Path.home() / 'Library/Application Support/tidal-macro/watchlist'

def agent_plist():
    return Path.home() / 'Library/LaunchAgents' / (LABEL + '.plist')

def cleanenv():
    return {'HOME': str(Path.home()), 'PATH': '/usr/bin:/bin:/usr/sbin:/sbin',
            'LANG':'en_US.UTF-8', 'PYTHONNOUSERSITE':'1'}

def run(cmd, cwd=None, timeout=120, check=True, env=None, out=None):
    try:
        p = subprocess.run(cmd, cwd=cwd, env=env or cleanenv(), stdin=subprocess.DEVNULL,
                           stdout=out if out is not None else subprocess.PIPE, stderr=subprocess.DEVNULL,
                           timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        fail('Command unavailable or timed out: ' + Path(cmd[0]).name)
    if check and p.returncode:
        fail('Command failed: ' + Path(cmd[0]).name + ' (exit ' + str(p.returncode) + ')')
    return p

def secure_chain(path):
    """Reject links from HOME down; never write through redirects to other folders."""
    home = Path.home()
    if not path.is_relative_to(home): fail('Unexpected path outside home')
    for q in [home, *(home / Path(*path.relative_to(home).parts[:i]) for i in range(1,len(path.relative_to(home).parts)+1))]:
        if q.is_symlink(): fail('Symlink in managed path')
        if q.exists() and q.stat().st_uid != os.getuid(): fail('Unexpected owner in managed path')

def private_dir(p):
    secure_chain(p)
    p.mkdir(parents=True, exist_ok=True, mode=0o700)
    if not p.is_dir() or p.stat().st_mode & 0o077: fail('Private directory must be owner-only: '+p.name)

def regular(p, private=False):
    if p.is_symlink() or not p.is_file(): fail('Missing or unsafe file: '+p.name)
    if private:
        s=p.stat()
        if s.st_uid != os.getuid() or stat.S_IMODE(s.st_mode) != 0o600 or s.st_nlink!=1:
            fail('Private file must be an owner-only regular file (0600): '+p.name)

def layout(base):
    for p in [base, base/'generations', base/'config', base/'data', base/'backups']:
        private_dir(p)
    c=base/'config/backend.env'
    # Only initialize missing files. Do not touch credentials already supplied.
    if not c.exists() and not c.is_symlink():
        with c.open('x') as fp: fp.write(TEMPLATE)
    regular(c, True)

@contextlib.contextmanager
def lock(base,name):
    fd=os.open(base/name,os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW,0o600)
    try:
        regular(base/name, True)
        try: fcntl.flock(fd, fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError: fail('Busy: '+name+' (stop the supervised or foreground instance first)')
        yield fd
    finally: os.close(fd)

def config(base):
    p=base/'config/backend.env'; regular(p,True)
    if p.stat().st_size>8192: fail('Config file too large')
    result={}
    for line in p.read_text().splitlines():
        if not line.strip() or line.lstrip().startswith('#'): continue
        k,eq,v=line.partition('=')
        if not eq or k not in KEYS or k in result or any(ord(ch)<32 or ord(ch)==127 for ch in v):
            fail('Invalid config entry (value not displayed)')
        result[k]=v
    origin=result.get('WATCHLIST_ORIGIN',DEFAULT_ORIGIN)
    if origin!=DEFAULT_ORIGIN:
        if not re.fullmatch(r'https://[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net',origin) or not result.get('WATCHLIST_TAILSCALE_USER'):
            fail('Use exact private HTTPS ts.net origin plus WATCHLIST_TAILSCALE_USER')
    return result

def selected(base, name='current'):
    p=base/name
    if not p.is_symlink():
        if p.exists(): fail('Refusing to replace non-managed pointer: '+name)
        return None
    target=os.readlink(p); parts=PurePosixPath(target).parts
    if len(parts)!=2 or parts[0]!='generations' or not GEN.fullmatch(parts[1]): fail('Invalid release pointer')
    dest=base/target; secure_chain(dest)
    if not dest.is_dir(): fail('Missing generation')
    return dest

def link(base, name, generation):
    if generation.parent!=base/'generations' or not GEN.fullmatch(generation.name): fail('Invalid generation')
    selected(base,name)
    tmp=base/('.link-'+uuid.uuid4().hex); tmp.symlink_to('generations/'+generation.name)
    os.replace(tmp,base/name)

def copy_db(src, dst):
    if dst.exists() or dst.is_symlink(): fail('Backup destination exists')
    if not src.exists() and not src.is_symlink(): return False
    regular(src,True)
    with contextlib.closing(sqlite3.connect(src.resolve().as_uri()+'?mode=ro',uri=True)) as a, \
            contextlib.closing(sqlite3.connect(str(dst))) as b:
        deadline=time.monotonic()+30
        def progress(_status,_remaining,_total):
            if time.monotonic()>deadline: fail('SQLite backup timed out; original unchanged')
        a.backup(b,pages=256,progress=progress,sleep=.1); b.commit()
        if b.execute('PRAGMA integrity_check').fetchone()!=('ok',): fail('Database integrity check failed')
    return True

def verify_snapshot(folder, expected=None):
    """An optional exporter supplies one immutable public bundle and its out-of-band digest."""
    h=hashlib.sha256(); data={}
    if folder.is_symlink() or not folder.is_dir(): fail('Snapshot directory missing or linked')
    if set(p.name for p in folder.iterdir()) != set(SNAP): fail('Snapshot bundle must contain exactly five public files')
    for name in SNAP:
        p=folder/name; regular(p)
        if p.stat().st_size>16_000_000: fail('Snapshot file too large')
        raw=p.read_bytes()
        try: data[name]=json.loads(raw)
        except (ValueError,UnicodeError): fail('Invalid snapshot JSON: '+name)
        if not isinstance(data[name],dict): fail('Unexpected snapshot format: '+name)
        h.update(name.encode()+b'\0'+hashlib.sha256(raw).digest())
    def stamp(value):
        try: x=dt.datetime.fromisoformat(value.replace('Z','+00:00'))
        except (ValueError,AttributeError): fail('Invalid snapshot timestamp')
        if x.tzinfo is None: fail('Timezone missing from snapshot')
        return x
    market,news,cal,v=(data[n] for n in ('market.json','news.json','calendar.json','version.json'))
    for doc,k in [(market,'asOf'),(news,'checked'),(cal,'checked')]: stamp(doc.get(k))
    if not isinstance(market.get('series'),dict): fail('Missing market series')
    digest=h.hexdigest()
    if expected is not None:
        if expected!=digest: fail('Snapshot digest mismatch')
        if not v.get('snapshot') or not SHA.fullmatch(v['snapshot']): fail('Missing source snapshot SHA')
        if stamp(v.get('marketAt'))!=stamp(market['asOf']) or stamp(v.get('newsAt'))!=stamp(news['checked']):
            fail('Snapshot manifest/time mismatch')
    return {'digest':digest,'marketAt':market['asOf'],'newsAt':news['checked'],'calendarAt':cal['checked']}

def materialize(sha,dest):
    """Fetch main only; never execute or copy the user's working tree."""
    if not SHA.fullmatch(sha): fail('Pass the full, independently reviewed main commit SHA')
    with tempfile.TemporaryDirectory() as d:
        ge=dict(cleanenv(), GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM='1', GIT_TERMINAL_PROMPT='0')
        gitdir=Path(d)/'origin.git'
        run(['/usr/bin/git','-c','core.hooksPath=/dev/null','clone','--quiet','--bare','--single-branch',
             '--filter=blob:none','--no-tags','--branch','main',REMOTE,str(gitdir)],timeout=300,env=ge)
        def git(*xs,**kwargs): return run(['/usr/bin/git','--git-dir',str(gitdir),*xs],env=ge,**kwargs)
        # Untrusted ~/.gitconfig rewriting the remote is excluded from the entire retrieval.
        git('merge-base','--is-ancestor',sha,'refs/heads/main')
        arc=Path(d)/'release.tar'
        with arc.open('xb') as fp: git('archive','--format=tar',sha,'backend','public','scripts/watchlist',out=fp,timeout=300)
        with tarfile.open(arc) as f:
            for m in f:
                path=PurePosixPath(m.name)
                if path.is_absolute() or '..' in path.parts or not path.parts: fail('Invalid release path')
                if m.isdir(): continue
                if not m.isfile() or m.size>32_000_000: fail('Release must contain only regular files')
                p=dest.joinpath(*path.parts);p.parent.mkdir(parents=True,mode=0o700,exist_ok=True)
                with f.extractfile(m) as src, p.open('xb') as dst: shutil.copyfileobj(src,dst)
                p.chmod(0o700 if m.mode&0o111 else 0o600)

def pip_env():
    e=cleanenv();e['PIP_CONFIG_FILE']=os.devnull;return e

def prepare(sha,gen, bundle=None, digest=None):
    materialize(sha,gen)
    for rel in ['backend/main.py','backend/requirements.txt','public/index.html','scripts/watchlist/manager.py']:
        regular(gen/rel)
    snapdir=gen/'public/store'
    stamp=verify_snapshot(snapdir)
    if bundle:
        if set(p.name for p in bundle.iterdir())!=set(SNAP): fail('Bundle must contain exactly five public files')
        stage=gen/'snapshot-staging';stage.mkdir(mode=0o700)
        for n in SNAP:
            regular(bundle/n)
            if (bundle/n).stat().st_size>16_000_000: fail('Snapshot file too large')
            shutil.copyfile(bundle/n,stage/n)
        stamp=verify_snapshot(stage,digest)
        for n in SNAP: os.replace(stage/n,snapdir/n)
        stage.rmdir()
    req=gen/'backend/requirements.txt'
    pins=[s.strip() for s in req.read_text().splitlines() if s.strip() and not s.strip().startswith('#')]
    if not pins or any(not re.fullmatch(r'[A-Za-z0-9_.-]+(?:\[[A-Za-z0-9_.,-]+\])?==[A-Za-z0-9._+-]+',s) for s in pins):
        fail('Unexpected requirement: require reviewed, pinned package names only')
    run([sys.executable,'-I','-m','venv',str(gen/'.venv')],timeout=120)
    py=str(gen/'.venv/bin/python')
    run([py,'-I','-m','pip','--isolated','--disable-pip-version-check','install','--only-binary=:all:',
         '--index-url','https://pypi.org/simple','-r',str(req)],cwd=gen,timeout=400,env=pip_env())
    return stamp

def appcmd(gen,port):
    return [str(gen/'.venv/bin/python'),'-m','uvicorn','backend.main:create_app','--factory','--host','127.0.0.1',
            '--port',str(port),'--workers','1','--ws-max-size','16384','--no-proxy-headers','--no-access-log','--log-level','critical']

def appenv(gen,db,settings):
    return dict(cleanenv(),**settings,WATCHLIST_DB_PATH=str(db),WATCHLIST_PUBLIC_DIR=str(gen/'public'),
                PYTHONUNBUFFERED='1')

def health(port):
    c=http.client.HTTPConnection('127.0.0.1',port,timeout=1)
    try:
        c.request('GET','/api/v1/health'); res=c.getresponse()
        if res.status!=200: return False
        payload=json.loads(res.read(8192))
        return isinstance(payload,dict) and payload.get('apiVersion')==1 and payload.get('db')=='ok'
    except (ValueError,OSError,http.client.HTTPException): return False
    finally: c.close()

class Capabilities(HTMLParser):
    def __init__(self):
        super().__init__();self.in_head=False;self.saw_head=False;self.closed=False;self.tags={};self.misplaced=False
    def handle_starttag(self,tag,attrs):
        if tag=='head' and not self.saw_head: self.in_head=self.saw_head=True
        if tag=='meta':
            a=dict(attrs);key=a.get('name')
            if key in ('tidal-watchlist-ui','tidal-watchlist-mode'):
                if not self.in_head or len(attrs)!=len(a): self.misplaced=True
                self.tags.setdefault(key,[]).append(a.get('content'))
    def handle_endtag(self,tag):
        if tag=='head' and self.in_head: self.in_head=False;self.closed=True

def capabilities(html,private):
    p=Capabilities();p.feed(html);p.close()
    return (p.closed and not p.misplaced and p.tags.get('tidal-watchlist-ui')==['1']
            and p.tags.get('tidal-watchlist-mode',[])==(['private-v1'] if private else []))

def get_local(port,path,limit):
    c=http.client.HTTPConnection('127.0.0.1',port,timeout=3)
    try:
        c.request('GET',path)
        r=c.getresponse()
        if r.status!=200: fail('Candidate private path unavailable: '+path)
        data=r.read(limit+1)
        if len(data)>limit: fail('Unexpected candidate response size')
        return data
    finally: c.close()

def assert_contract(gen,port):
    # The public capability declares UI support, not permission. Only the private service injects mode.
    public=gen/'public/index.html';regular(public)
    if public.stat().st_size>16_000_000 or not capabilities(public.read_text(),False):
        fail('Missing watchlist UI capability or private mode present in public build')
    raw=public.read_bytes()
    marker=b'<meta name="tidal-watchlist-mode" content="private-v1">'
    page=get_local(port,'/tidal-macro/',16_000_000)
    expected=raw.replace(b'</head>',marker+b'</head>',1)
    if raw==expected or page!=expected or not capabilities(page.decode(),True):
        fail('Private server did not serve exact reviewed public UI with one authorized marker')
    w=json.loads(get_local(port,'/api/v1/watchlist',16384))
    if not isinstance(w,dict) or type(w.get('version')) is not int or not isinstance(w.get('symbols'),list):
        fail('Candidate watchlist API contract mismatch')
    # Use the reviewed release's installed dependency to validate a real websocket handshake.
    # No subscriptions, keys, symbol list, account lookup, or upstream network traffic.
    probe=(
        "import json,sys;from websockets.sync.client import connect;"
        "p=sys.argv[1];s=connect('ws://127.0.0.1:'+p+'/ws/v1/quotes',"
        "origin='http://127.0.0.1:'+p,proxy=None,open_timeout=3,close_timeout=2,max_size=16384);"
        "m=json.loads(s.recv(timeout=3));s.close();"
        "sys.exit(0 if (m.get('type')=='status' and m.get('stream')=='idle' "
        "and m.get('seq')==1 and m.get('epoch')) else 1)"
    )
    run([str(gen/'.venv/bin/python'),'-I','-c',probe,str(port)],timeout=10)
    if not health(port): fail('Candidate failed post-handshake health check')

def preflight(gen,db,install_db=None):
    """Only a *copy* of the DB, zero provider credentials, and loopback."""
    with tempfile.TemporaryDirectory() as tmp:
        dbcopy=Path(tmp)/'watchlist.sqlite3'
        if db is not None and not copy_db(db,dbcopy): fail('Expected source database disappeared')
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0));sock.listen(16);port=sock.getsockname()[1]
            settings={'WATCHLIST_ORIGIN':f'http://127.0.0.1:{port}'}
            cmd=appcmd(gen,port)
            # Give this exact instance its pre-bound socket; no race with another listener.
            i=cmd.index('--host');cmd[i:i+4]=['--fd',str(sock.fileno())]
            p=subprocess.Popen(cmd,cwd=gen,env=appenv(gen,dbcopy,settings),pass_fds=(sock.fileno(),),
                               stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            try:
                for _ in range(70):
                    if p.poll() is not None: break
                    if health(port): break
                    time.sleep(0.2)
                else: fail('Credential-free candidate health timed out; current and data unchanged')
                if p.poll() is not None or not health(port): fail('Candidate health failed; current and data unchanged')
                assert_contract(gen,port)
            finally:
                if p.poll() is None:
                    p.terminate()
                    try: p.wait(5)
                    except subprocess.TimeoutExpired: p.kill();p.wait()
        signature=schema_signature(dbcopy)
        if not signature[0]: fail('Preflight database has no application schema')
        # First install creates a verified DB *before* switching; later missing DB is never a new install.
        if install_db is not None:
            if not copy_db(dbcopy,install_db) or schema_signature(install_db)!=signature:
                fail('Could not initialize the checked database; release not selected')
        return signature

def schema_signature(db):
    regular(db,True)
    with contextlib.closing(sqlite3.connect(db.as_uri()+'?mode=ro',uri=True)) as c:
        if c.execute('PRAGMA integrity_check').fetchone()!=('ok',): fail('Invalid candidate database')
        schema=c.execute("SELECT type,name,tbl_name,sql FROM sqlite_master "
                         "WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").fetchall()
        migrations=(c.execute('SELECT * FROM schema_migrations ORDER BY 1').fetchall()
                    if any(x[0]=='table' and x[1]=='schema_migrations' for x in schema) else [])
        # Ignore deployment timestamps: require known version identifiers, not when a migration ran.
        return [schema, c.execute('PRAGMA user_version').fetchone(), [row[0] for row in migrations]]

def db_for(base,gen):
    d=base/'data'/gen.name
    private_dir(d)
    p=d/'watchlist.sqlite3'
    if p.exists() or p.is_symlink(): regular(p,True)
    return p

def installed_db(base,gen):
    d=base/'data'/gen.name;p=d/'watchlist.sqlite3'
    secure_chain(d)
    if not d.is_dir() or not p.exists():
        fail('Active database is missing; stopped. Restore a verified backup manually; pointers unchanged')
    private_dir(d);regular(p,True)
    if p.stat().st_size<512 or not schema_signature(p)[0]:
        fail('Active database is empty or invalid; stopped. Verify backups before recovery')
    return p

def domain(): return f'gui/{os.getuid()}'
def active(): return run(['/bin/launchctl','print',domain()+'/'+LABEL],check=False).returncode==0

def plist_content(base):
    return {'Label':LABEL,'ProgramArguments':[str(base/'current/.venv/bin/python'),'-I',
                str(base/'current/scripts/watchlist/manager.py'),'serve'],
            'RunAtLoad':True,'KeepAlive':{'SuccessfulExit':False},'ThrottleInterval':15,
            'StandardOutPath':'/dev/null','StandardErrorPath':'/dev/null','Umask':0o077,
            'EnvironmentVariables':{'PYTHONNOUSERSITE':'1'},'ProcessType':'Background'}

def verified_plist(base):
    p=agent_plist();secure_chain(p)
    if p.exists():
        regular(p,True)
        try: value=plistlib.loads(p.read_bytes())
        except Exception: fail('Unreadable LaunchAgent; will not replace or unload it')
        if value!=plist_content(base): fail('Different LaunchAgent already uses this label; left untouched')
        return True
    return False

def stop_managed(base):
    exists=verified_plist(base)
    if active():
        if not exists: fail('Different/unidentified service uses this label; left untouched')
        run(['/bin/launchctl','bootout',domain(),str(agent_plist())])
    # Do not signal unknown PIDs or force-stop a manually launched foreground instance.

def bootstrap(base):
    if not verified_plist(base): fail('Managed LaunchAgent is not installed')
    run(['/bin/launchctl','bootstrap',domain(),str(agent_plist())])

def port_free():
    with socket.socket() as s:
        try: s.bind(('127.0.0.1',PORT))
        except OSError: fail('Local port 8765 is in use; no process was killed')

def backup(base,old):
    if old is None: return None
    src=installed_db(base,old)
    name=old.name+'-'+uuid.uuid4().hex+'.sqlite3';dst=base/'backups'/name
    if not copy_db(src,dst): fail('Active database disappeared; refusing to switch')
    return dst

def prepare_target(base, sha, source=None, digest=None):
    gen=base/'generations'/(sha+'-'+uuid.uuid4().hex[:12])
    if not SHA.fullmatch(sha): fail('Provide a full lowercase reviewed main SHA')
    private_dir(gen)
    stamp=prepare(sha,gen,source,digest)
    (gen/'build-info.json').write_text(json.dumps({'sha':sha,'snapshot':stamp,'codeGeneration':gen.name})+'\n')
    return gen

def offline_target(base, prev, current):
    """Reuse the previous installation, including its original non-relocated venv."""
    meta=json.loads((prev/'build-info.json').read_text())
    code=meta.get('codeGeneration','')
    if not GEN.fullmatch(code) or code[:40]!=prev.name[:40] or meta['sha']!=code[:40]:
        fail('Previous generation identity mismatch')
    src=base/'generations'/code
    secure_chain(src)
    if not src.is_dir(): fail('Previous immutable release is unavailable')
    # Bind only explicit internal code directories, never credentials or an old database.
    for n in ('backend','.venv','scripts','public'):
        if (src/n).is_symlink() or not (src/n).is_dir(): fail('Invalid retained release layout')
    regular(src/'.venv/pyvenv.cfg');regular(src/'public/index.html')
    gen=base/'generations'/(code[:40]+'-'+uuid.uuid4().hex[:12]);private_dir(gen)
    for n in ('backend','.venv','scripts'):
        (gen/n).symlink_to(os.path.relpath(src/n,gen),target_is_directory=True)
    # The deployed public tree contains only regular files from git archive; do not follow links.
    if any(p.is_symlink() or not (p.is_dir() or p.is_file()) for p in (src/'public').rglob('*')):
        fail('Unexpected linked or special public file; refusing rollback')
    shutil.copytree(src/'public',gen/'public')
    snapshot=verify_snapshot(current/'public/store')
    cur_meta=json.loads((current/'build-info.json').read_text())
    if cur_meta.get('snapshot')!=snapshot: fail('Current public snapshot verification failed')
    for n in SNAP: shutil.copyfile(current/'public/store'/n,gen/'public/store'/n)
    (gen/'build-info.json').write_text(json.dumps({'sha':code[:40],'snapshot':snapshot,'codeGeneration':code})+'\n')
    return gen

def deploy(base,action,sha=None,source=None,digest=None):
    current=selected(base); prev=selected(base,'previous')
    if current: installed_db(base,current)
    if action=='install' and current is not None: fail('Already installed; use update')
    if action in {'update','rollback'} and current is None: fail('No active release')
    if action=='rollback' and not prev: fail('No previous release')
    if bool(source)!=bool(digest): fail('Snapshot bundle and digest must be supplied together')
    if source and (source.is_symlink() or not source.is_dir() or not re.fullmatch('[a-f0-9]{64}',digest)):
        fail('Invalid snapshot bundle or digest')
    if action!='rollback' and current and current.name[:40]==sha and not source:
        print('Already on requested SHA; nothing changed.');return
    # Explicit maintenance: never stop someone’s unknown process, or risk two active writers.
    if active(): fail('First run stop.sh and wait for it to stop; update/rollback leaves the service stopped')
    with lock(base,'service.lock'):
        port_free()
        if action=='rollback':
            sha=prev.name[:40];gen=offline_target(base,prev,current)
        else: gen=prepare_target(base,sha,source,digest)
        if current:
            old=verify_snapshot(current/'public/store');new=verify_snapshot(gen/'public/store')
            def stamp(s): return dt.datetime.fromisoformat(s.replace('Z','+00:00'))
            if any(stamp(new[k])<stamp(old[k]) for k in ('marketAt','newsAt','calendarAt')):
                fail('Refusing to replace newer public data; supply a verified snapshot bundle')
        saved=backup(base,current)
        db=db_for(base,gen)
        expected=None
        if saved:
            # The installed DB cannot tell us what an older program understands:
            # it can retain unknown tables/versions while that program starts.
            # Read what the target actually creates on an empty credential-free DB.
            source_schema=schema_signature(saved)
            expected=preflight(gen,None)
            if action=='rollback' and source_schema!=expected:
                fail('Database schema changed; automatic rollback refused. Current version and backups kept')
            if source_schema[1][0]>expected[1][0] or not set(source_schema[2]).issubset(expected[2]):
                fail('Target database schema does not support the current version; update refused. Current version and backups kept')
        migrated=preflight(gen,saved,install_db=db)
        if expected is not None and migrated!=expected:
            fail('Migrated database schema differs from the verified target; update refused. Current version and backups kept')
        installed_db(base,gen)
        # Never restore old snapshots over newer SQLite writes; previous generation is untouched.
        if current: link(base,'previous',current)
        link(base,'current',gen)
        print('Selected',sha,'(stopped).')
        print('Public macro bundle:',json.loads((gen/'build-info.json').read_text())['snapshot']['marketAt'])
        print('Configuration:',base/'config/backend.env')
        print('Next: edit config privately, run doctor.sh, then start.sh or install-launchd.sh.')

def show_status(base):
    cur=selected(base);prev=selected(base,'previous')
    print('Current SHA:',cur.name[:40] if cur else 'none')
    print('Previous SHA:',prev.name[:40] if prev else 'none')
    print('LaunchAgent loaded:', 'yes' if active() else 'no')
    cfg=config(base)
    print('Local HTTP health:',('ready' if health(PORT) else 'not ready') if cfg.get('WATCHLIST_ORIGIN',DEFAULT_ORIGIN)==DEFAULT_ORIGIN else 'test through authorized private HTTPS origin')
    if cur: print('Bundled public market timestamp:',json.loads((cur/'build-info.json').read_text())['snapshot']['marketAt'])

def serve(base):
    with lock(base,'service.lock') as fd:
        cur=selected(base)
        if not cur: fail('No active release')
        port_free()
        cfg=config(base); db=installed_db(base,cur)
        if not cfg.get('ALPACA_API_KEY') or not cfg.get('ALPACA_SECRET_KEY'):
            fail('Missing Alpaca configuration; no service started')
        os.set_inheritable(fd,True)
        os.chdir(cur)
        cmd=appcmd(cur,PORT)
        os.execve(cmd[0],cmd,appenv(cur,db,cfg))

def configure_first_time(base):
    p=base/'config/backend.env'; cfg=config(base)
    if cfg.get('ALPACA_API_KEY') and cfg.get('ALPACA_SECRET_KEY'): return
    if p.read_text()!=TEMPLATE or not (sys.stdin.isatty() and sys.stderr.isatty()):
        fail('Release installed. Edit config/backend.env privately, then rerun setup with the same SHA')
    # Do not allow getpass to fall back to echoing input in a redirected/non-tty process.
    try:
        with open('/dev/tty','r+') as tty:
            import warnings
            with warnings.catch_warnings():
                warnings.simplefilter('error',getpass.GetPassWarning)
                vals={k:getpass.getpass(k+' (hidden; Finnhub optional): ',stream=tty) for k in
                      ('ALPACA_API_KEY','ALPACA_SECRET_KEY','FINNHUB_API_KEY')}
    except (OSError,EOFError,getpass.GetPassWarning):
        fail('No private terminal for credential entry. Edit config/backend.env privately')
    if not vals['ALPACA_API_KEY'] or not vals['ALPACA_SECRET_KEY']: fail('Credentials not saved; required fields missing')
    if any(len(v)>2048 or any(ord(ch)<32 or ord(ch)==127 for ch in v) for v in vals.values()): fail('Invalid credential input')
    new=''.join((line.rstrip('\n')+vals[line.split('=',1)[0]]+'\n') if line.split('=',1)[0] in vals else line
                for line in TEMPLATE.splitlines(keepends=True))
    regular(p,True)
    if p.read_text()!=TEMPLATE: fail('Configuration changed externally; refusing to overwrite')
    tmp=p.parent/('.new-'+uuid.uuid4().hex)
    with tmp.open('x') as f: f.write(new)
    os.replace(tmp,p)

def register(base):
    current=selected(base)
    if not current: fail('No active release')
    installed_db(base,current)
    cfg=config(base)
    if not cfg.get('ALPACA_API_KEY') or not cfg.get('ALPACA_SECRET_KEY'): fail('Complete config before registration')
    found=verified_plist(base)
    if active():
        if not found: fail('LaunchAgent collision; no changes')
        print('LaunchAgent already loaded.');return
    with lock(base,'service.lock'): port_free()
    if not found:
        p=agent_plist();secure_chain(p);p.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        with p.open('xb') as f: plistlib.dump(plist_content(base),f)
    bootstrap(base)
    if cfg.get('WATCHLIST_ORIGIN',DEFAULT_ORIGIN)!=DEFAULT_ORIGIN:
        print('LaunchAgent registered; check health on the authorized private HTTPS origin (not checked here).')
        return
    for _ in range(25):
        if health(PORT):
            print('LaunchAgent registered; loopback backend health observed. Provider feed not tested.');return
        time.sleep(.2)
    fail('LaunchAgent registered, but loopback backend health was NOT confirmed. Run status.sh / doctor.sh')

def main():
    if sys.version_info<(3,11): fail('Python 3.11+ is required')
    if sys.platform!='darwin' or os.getuid()==0: fail('Only run as a normal logged-in macOS user')
    os.umask(0o077)
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['setup','install','update','rollback','doctor','status','serve','register','stop','uninstall','snapshot-digest'])
    parser.add_argument('argument',nargs='?')
    parser.add_argument('--public-store',type=Path)
    parser.add_argument('--store-sha256')
    a=parser.parse_args()
    if a.action=='snapshot-digest':
        if not a.argument: fail('Pass the directory containing exactly five public store files')
        print(verify_snapshot(Path(a.argument))['digest']);return
    if a.action in {'setup','install','update'} and not SHA.fullmatch(a.argument or ''): fail('Pass the full, independently reviewed main SHA')
    if a.argument and a.action not in {'setup','install','update'}: fail('Unexpected argument')
    if a.action not in {'setup','install','update'} and (a.public_store or a.store_sha256): fail('Unexpected snapshot options')
    base=root();secure_chain(base)
    if a.action not in {'setup','install'} and not base.is_dir(): fail('Not installed; no files changed')
    layout(base)
    if a.action=='serve': return serve(base)
    with lock(base,'operations.lock'):
        if a.action=='setup':
            current=selected(base)
            if current is None: deploy(base,'install',a.argument,a.public_store,a.store_sha256)
            elif current.name[:40]!=a.argument or a.public_store or a.store_sha256:
                fail('Use update for another version or snapshot; existing installation untouched')
            configure_first_time(base);register(base);return
        if a.action in {'install','update','rollback'}:
            return deploy(base,a.action,a.argument,a.public_store,a.store_sha256)
        if a.action=='status': return show_status(base)
        if a.action=='doctor':
            cfg=config(base);cur=selected(base);missing=[k for k in ('ALPACA_API_KEY','ALPACA_SECRET_KEY') if not cfg.get(k)]
            if not cur: fail('No active release')
            data=installed_db(base,cur)
            # The service can write concurrently: use a read-only handle, no checkpoint or mutation.
            if data.exists():
                with contextlib.closing(sqlite3.connect(data.as_uri()+'?mode=ro',uri=True)) as conn:
                    if conn.execute('PRAGMA quick_check').fetchone()!=('ok',): fail('SQLite integrity check failed')
            v=json.loads((cur/'build-info.json').read_text())
            if v.get('snapshot')!=verify_snapshot(cur/'public/store'): fail('Public snapshot integrity mismatch')
            if missing: fail('Missing configuration names: '+', '.join(missing))
            print('Local configuration and files passed. No provider, Mac sleep, Safari or remote network test.');return
        if a.action in {'stop','uninstall'}:
            stop_managed(base)
            with lock(base,'service.lock'):
                if a.action=='uninstall' and verified_plist(base): agent_plist().unlink()
            print('Service stopped; config, databases, backups and releases retained.');return
        if a.action=='register': return register(base)

if __name__=='__main__':
    try: main()
    except Problem as e: sys.exit(str(e))
    except (OSError,ValueError,sqlite3.Error,tarfile.TarError,KeyError) as e:
        sys.exit('Operation failed: '+type(e).__name__+' (sensitive details omitted)')
