"""Offline tests. No macOS, real providers, credentials, networked git or external packages needed."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import plistlib
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]
SPEC=importlib.util.spec_from_file_location('ops_manager',ROOT/'scripts/watchlist/manager.py')
m=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(m)
A='a'*40;B='b'*40;C='c'*40

class ManagerTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.home=Path(self.temp.name)/'Users/test space';self.home.mkdir(parents=True)
        self.base=self.home/'Library/Application Support/tidal-macro/watchlist'
        p=patch.object(Path,'home',return_value=self.home);p.start();self.addCleanup(p.stop)
        prev=os.umask(0o077); self.addCleanup(os.umask,prev)
        m.layout(self.base)
        self.config=self.base/'config/backend.env'
    def fake_prepare(self,sha,gen,source,digest):
        for n in ('backend','.venv','scripts'): (gen/n).mkdir()
        (gen/'.venv/pyvenv.cfg').write_text('test-only')
        d=gen/'public/store';d.mkdir(parents=True);s='2025-03-06T10:00:00Z'
        vals=[{'checked':s},{'asOf':s,'series':{}},{'checked':s},{'reports':[]},
              {'snapshot':'d'*40,'marketAt':s,'newsAt':s}]
        (gen/'public/index.html').write_text('<!doctype html><title>fixture</title>')
        for k,v in zip(m.SNAP,vals): (d/k).write_text(json.dumps(v))
        return m.verify_snapshot(d)
    def deploy(self,op,sha=None,preflight=None):
        def fixture(_gen,db,install_db=None):
            with tempfile.TemporaryDirectory() as t:
                p=Path(t)/'db'
                if db is None:self.write_db(p,[])
                else:m.copy_db(db,p)
                if install_db:m.copy_db(p,install_db)
                return m.schema_signature(p)
        with patch.object(m,'prepare',side_effect=self.fake_prepare), patch.object(m,'preflight',side_effect=preflight or fixture),patch.object(m,'active',return_value=False),patch.object(m,'port_free'),contextlib.redirect_stdout(io.StringIO()):
            m.deploy(self.base,op,sha)
    @staticmethod
    def write_db(path,names):
        with contextlib.closing(sqlite3.connect(path)) as c:
            c.execute('CREATE TABLE IF NOT EXISTS entries(name TEXT)')
            c.executemany('INSERT INTO entries(name) VALUES(?)',[(n,) for n in names]);c.commit()
    def test_paths_config_is_not_shell(self):
        self.config.write_text('ALPACA_API_KEY=$(touch FAIL)\n')
        self.assertEqual(m.config(self.base)['ALPACA_API_KEY'],'$(touch FAIL)')
        m.layout(self.base);self.assertEqual(self.config.read_text(),'ALPACA_API_KEY=$(touch FAIL)\n')
        self.config.chmod(0o644)
        with self.assertRaises(m.Problem): m.config(self.base)
    def test_symlinks_and_writable_managed_dirs_refused(self):
        self.config.unlink();self.config.symlink_to(self.home/'unrelated')
        with self.assertRaises(m.Problem): m.layout(self.base)
        self.config.unlink();self.base.chmod(0o755)
        with self.assertRaises(m.Problem): m.layout(self.base)
    def test_origin_and_config_fields(self):
        for body in ('X=bad','ALPACA_API_KEY=foo\nALPACA_API_KEY=bar',
                     'WATCHLIST_ORIGIN=https://example.com','WATCHLIST_ORIGIN=http://0.0.0.0:8765',
                     'WATCHLIST_ORIGIN=https://foo.test.ts.net'):
            self.config.write_text(body)
            with self.assertRaises(m.Problem): m.config(self.base)
        self.config.write_text('WATCHLIST_ORIGIN=https://mac.test.ts.net\nWATCHLIST_TAILSCALE_USER=owner@example.com')
        self.assertEqual(len(m.config(self.base)),2)
    def test_only_reviewed_sha_and_nonshared_launchd(self):
        with self.assertRaises(m.Problem): m.prepare_target(self.base,'main')
        p=m.agent_plist();p.parent.mkdir(parents=True)
        p.write_bytes(plistlib.dumps({'Label':'somebodyelse'}))
        with self.assertRaises(m.Problem): m.stop_managed(self.base)
        self.assertTrue(p.exists())
        item=plistlib.loads(plistlib.dumps(m.plist_content(self.base)))
        self.assertEqual(item['Label'],m.LABEL);self.assertNotIn('ALPACA',str(item))
        self.assertIn('test space',item['ProgramArguments'][0])
    def test_pointer_and_cli_busy(self):
        self.deploy('install',A)
        with m.lock(self.base,'service.lock'):
            with self.assertRaises(m.Problem):self.deploy('update',B)
        p=self.base/'current';p.unlink();p.symlink_to('/tmp/outside')
        with self.assertRaises(m.Problem):m.selected(self.base)
    def test_update_rollback_preserve_later_writes(self):
        self.deploy('install',A);first=m.selected(self.base)
        d=m.db_for(self.base,first);self.write_db(d,['before-update'])
        self.deploy('update',B);second=m.selected(self.base);self.write_db(m.db_for(self.base,second),['after-update'])
        self.deploy('rollback');latest=m.selected(self.base)
        self.assertEqual(latest.name[:40],A);self.assertNotEqual(first,latest)
        with contextlib.closing(sqlite3.connect(m.db_for(self.base,latest))) as c:
            self.assertEqual(c.execute('SELECT * FROM entries').fetchall(),[('before-update',),('after-update',)])
        self.assertTrue(d.is_file());self.assertTrue(m.db_for(self.base,second).is_file())
        self.assertEqual(len(list((self.base/'backups').glob('*.sqlite3'))),2)
    def test_rollback_reuses_original_venv_without_git_or_pypi(self):
        self.deploy('install',A);original=m.selected(self.base)
        self.deploy('update',B)
        with patch.object(self,'fake_prepare',side_effect=AssertionError('unexpected reinstall')):
            self.deploy('rollback')
        previous_code=m.selected(self.base)
        self.assertEqual((previous_code/'.venv').resolve(),(original/'.venv').resolve())
        self.assertEqual((previous_code/'backend').resolve(),(original/'backend').resolve())
        self.assertNotEqual(m.db_for(self.base,previous_code),m.db_for(self.base,original))
    def test_refuse_schema_downgrade_no_switch(self):
        self.deploy('install',A);self.write_db(m.db_for(self.base,m.selected(self.base)),['saved'])
        self.deploy('update',B);current=m.selected(self.base);db=m.db_for(self.base,current)
        with contextlib.closing(sqlite3.connect(db)) as c: c.execute('CREATE TABLE new_feature(a int)');c.commit()
        with self.assertRaisesRegex(m.Problem,'schema changed'):self.deploy('rollback')
        self.assertEqual(m.selected(self.base),current)
    def test_update_rejects_legacy_target_even_when_it_can_open_the_newer_db(self):
        def program(gen,db,install_db=None):
            supported={A:1,B:2,C:3}[gen.name[:40]]
            with tempfile.TemporaryDirectory() as t:
                target=Path(t)/'db'
                if db is None:self.write_db(target,[])
                else:m.copy_db(db,target)
                with contextlib.closing(sqlite3.connect(target)) as conn:
                    conn.execute('CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY)')
                    for i in range(1,supported+1):
                        conn.execute('INSERT OR IGNORE INTO schema_migrations VALUES(?)',(i,))
                    if supported>=3:conn.execute('CREATE TABLE IF NOT EXISTS sessions(id INTEGER)')
                    conn.commit()
                if install_db:m.copy_db(target,install_db)
                return m.schema_signature(target)
        self.deploy('install',A,program)
        self.write_db(m.installed_db(self.base,m.selected(self.base)),['before-v2'])
        self.deploy('update',B,program);self.deploy('update',C,program)
        keep=m.selected(self.base);prev=m.selected(self.base,'previous');db=m.installed_db(self.base,keep)
        with contextlib.closing(sqlite3.connect(db)) as c:
            c.execute('INSERT INTO sessions VALUES(7)');c.commit()
        for older in (A,B):
            with self.subTest(older=older):
                backups=set((self.base/'backups').glob('*.sqlite3'))
                with self.assertRaisesRegex(m.Problem,'Target database schema does not support'):
                    self.deploy('update',older,program)
                self.assertEqual(m.selected(self.base),keep)
                self.assertEqual(m.selected(self.base,'previous'),prev)
                new=set((self.base/'backups').glob('*.sqlite3'))-backups
                self.assertEqual(len(new),1)
                with contextlib.closing(sqlite3.connect(next(iter(new)))) as backup:
                    self.assertEqual(backup.execute('SELECT * FROM sessions').fetchall(),[(7,)])
                    self.assertEqual(backup.execute('SELECT * FROM entries').fetchall(),[('before-v2',)])
    def test_update_rejects_unexpected_migrated_structure_despite_equal_versions(self):
        self.deploy('install',A)
        keep=m.selected(self.base);db=m.installed_db(self.base,keep);self.write_db(db,['saved'])
        with contextlib.closing(sqlite3.connect(db)) as c:
            c.execute('CREATE TABLE upstream_unknown(id INTEGER)');c.commit()
        with self.assertRaisesRegex(m.Problem,'Migrated database schema differs'):
            self.deploy('update',B)
        self.assertEqual(m.selected(self.base),keep);self.assertIsNone(m.selected(self.base,'previous'))
        backup,=list((self.base/'backups').glob('*.sqlite3'))
        self.assertEqual(m.schema_signature(backup),m.schema_signature(db))
    def test_update_refuses_lower_sqlite_user_version(self):
        self.deploy('install',A);curr=m.selected(self.base);db=m.installed_db(self.base,curr)
        with contextlib.closing(sqlite3.connect(db)) as c:c.execute('PRAGMA user_version=8');c.commit()
        with self.assertRaisesRegex(m.Problem,'Target database schema does not support'):
            self.deploy('update',B)
        self.assertEqual(m.selected(self.base),curr)
    def test_failed_preflight_does_not_switch(self):
        self.deploy('install',A);old=m.selected(self.base)
        def bad(*_,**__):raise m.Problem('fixture failure')
        with self.assertRaisesRegex(m.Problem,'fixture failure'): self.deploy('update',B,bad)
        self.assertEqual(m.selected(self.base),old);self.assertIsNone(m.selected(self.base,'previous'))
    def test_missing_or_empty_installed_database_never_treated_as_first_install(self):
        self.deploy('install',A);self.deploy('update',B)
        current=m.selected(self.base);previous=m.selected(self.base,'previous');data=m.db_for(self.base,current)
        data.rename(data.with_suffix('.held'))
        for op,sha in [('update',C),('rollback',None)]:
            with self.assertRaisesRegex(m.Problem,'database is missing'):self.deploy(op,sha)
            self.assertEqual(m.selected(self.base),current);self.assertEqual(m.selected(self.base,'previous'),previous)
        self.assertFalse(data.exists())
        with patch.object(m,'port_free'),self.assertRaisesRegex(m.Problem,'database is missing'):m.serve(self.base)
        data.touch()
        with self.assertRaisesRegex(m.Problem,'database is empty'):self.deploy('update',C)
    def test_matching_capability_but_different_private_body_is_rejected(self):
        with tempfile.TemporaryDirectory() as t:
            gen=Path(t);(gen/'public').mkdir()
            static=b'<html><head><meta name="tidal-watchlist-ui" content="1"></head><body>reviewed new</body></html>'
            marker=b'<meta name="tidal-watchlist-mode" content="private-v1">'
            (gen/'public/index.html').write_bytes(static)
            expected=static.replace(b'</head>',marker+b'</head>')
            for altered in [expected.replace(b'reviewed new',b'incompatible old'),expected.replace(marker,marker+marker)]:
                with patch.object(m,'get_local',return_value=altered):
                    with self.assertRaisesRegex(m.Problem,'exact reviewed public UI'):m.assert_contract(gen,8765)
    def test_snapshot_hash_and_time(self):
        self.deploy('install',A);d=m.selected(self.base)/'public/store'
        digest=m.verify_snapshot(d)['digest'];m.verify_snapshot(d,digest)
        (d/'market.json').write_text('{"series":{},"asOf":"2025-03-05T00:00:00Z"}')
        with self.assertRaises(m.Problem):m.verify_snapshot(d,digest)
        with self.assertRaisesRegex(m.Problem,'manifest/time'):m.verify_snapshot(d,m.verify_snapshot(d)['digest'])
        (d/'.env').write_text('not a private file here')
        with self.assertRaisesRegex(m.Problem,'five public files'):m.verify_snapshot(d)
    def test_db_backup_includes_wal(self):
        src=self.home/'test.sqlite3';dst=self.home/'backup.sqlite3'
        with contextlib.closing(sqlite3.connect(src)) as a:
            self.assertEqual(a.execute('PRAGMA journal_mode=WAL').fetchone(),('wal',))
            a.execute('CREATE TABLE x(a int)');a.execute('INSERT INTO x VALUES(5)');a.commit()
            m.copy_db(src,dst)
        with contextlib.closing(sqlite3.connect(dst)) as b:self.assertEqual(b.execute('select a from x').fetchall(),[(5,)])
    def test_refuse_dirty_git_words_and_real_secrets(self):
        with patch.dict(os.environ,{'ALPACA_API_KEY':'UNIT_ONLY_SENTINEL','PYTHONPATH':'bad','GIT_CONFIG_GLOBAL':'bad'},clear=False):
            for env in (m.cleanenv(),m.pip_env(),m.appenv(self.home,self.home/'db',{})):
                self.assertNotIn('UNIT_ONLY_SENTINEL',str(env));self.assertNotIn('PYTHONPATH',env)
        for ref in ['HEAD','feature/test','../escape','a'*39]:
            with self.assertRaises(m.Problem):m.materialize(ref,self.home)
    def test_public_bundle_preflight_matches_real_repo(self):
        self.assertIn('marketAt',m.verify_snapshot(ROOT/'public/store'))
    @unittest.skipUnless(importlib.util.find_spec('uvicorn') and importlib.util.find_spec('fastapi') and importlib.util.find_spec('websockets') and importlib.util.find_spec('websockets.sync'),
                         'optional real child process test needs uvicorn and fastapi')
    def test_child_uses_bound_socket_and_no_inherited_secrets(self):
        gen=self.home/'runtime';(gen/'.venv/bin').mkdir(parents=True)
        (gen/'.venv/bin/python').symlink_to(sys.executable)
        (gen/'backend').mkdir();(gen/'backend/__init__.py').touch()
        (gen/'public').mkdir()
        (gen/'public/index.html').write_text('<html><head><meta name="tidal-watchlist-ui" content="1"></head></html>')
        (gen/'backend/main.py').write_text("""import contextlib,os,sqlite3
from fastapi import FastAPI,WebSocket
from fastapi.responses import HTMLResponse
from pathlib import Path
def create_app():
    assert not any(os.environ.get(k) for k in ('ALPACA_API_KEY','ALPACA_SECRET_KEY','FINNHUB_API_KEY'))
    with contextlib.closing(sqlite3.connect(os.environ['WATCHLIST_DB_PATH'])) as c:
        c.execute('CREATE TABLE IF NOT EXISTS entries(name TEXT)');c.commit()
    app=FastAPI()
    @app.get('/api/v1/health')
    def health(): return {'db':'ok','apiVersion':1}
    @app.get('/api/v1/watchlist')
    def wl():return {'version':0,'symbols':[]}
    @app.get('/tidal-macro/')
    def ui():
        page=(Path(os.environ['WATCHLIST_PUBLIC_DIR'])/'index.html').read_text()
        return HTMLResponse(page.replace('</head>','<meta name="tidal-watchlist-mode" content="private-v1"></head>'))
    @app.websocket('/ws/v1/quotes')
    async def ws(sock:WebSocket):
        assert sock.headers['origin']==os.environ['WATCHLIST_ORIGIN']
        await sock.accept()
        await sock.send_json({'type':'status','stream':'idle','epoch':'test-only','seq':1})
        await sock.close()
    return app
""")
        with patch.dict(os.environ,{'ALPACA_API_KEY':'UNIT_ONLY_SENTINEL'},clear=False):
            result=m.preflight(gen,None)
        self.assertEqual(result[0][0][1],'entries')
        (gen/'public/index.html').write_text('<html><head></head></html>')
        with self.assertRaisesRegex(m.Problem,'Missing watchlist UI'):m.preflight(gen,None)
    def test_public_capability_is_not_private_authorization(self):
        public='<head><meta name="tidal-watchlist-ui" content="1"></head>'
        private=public.replace('</head>','<meta name="tidal-watchlist-mode" content="private-v1"></head>')
        self.assertTrue(m.capabilities(public,False));self.assertFalse(m.capabilities(public,True))
        self.assertTrue(m.capabilities(private,True));self.assertFalse(m.capabilities(private,False))
        self.assertFalse(m.capabilities(private.replace('content="1"','content="2"'),True))
        self.assertFalse(m.capabilities(public+'<meta name="tidal-watchlist-mode" content="private-v1">',False))
    def test_preflight_rejects_incomplete_private_server(self):
        with tempfile.TemporaryDirectory() as t:
            gen=Path(t);(gen/'public').mkdir()
            full='<head><meta name="tidal-watchlist-ui" content="1"><meta name="tidal-watchlist-mode" content="private-v1"></head>'
            plain=full.replace('<meta name="tidal-watchlist-mode" content="private-v1">','')
            (gen/'public/index.html').write_text(plain)
            with patch.object(m,'get_local',return_value=plain.encode()):
                with self.assertRaisesRegex(m.Problem,'Private server'):m.assert_contract(gen,8765)
            with patch.object(m,'get_local',side_effect=[full.encode(),b'{"version": 0}']):
                with self.assertRaisesRegex(m.Problem,'API contract'):m.assert_contract(gen,8765)
            with patch.object(m,'get_local',side_effect=[full.encode(),b'{"version": 0,"symbols":[]}']),patch.object(m,'run',side_effect=m.Problem('no websocket')):
                with self.assertRaisesRegex(m.Problem,'websocket'):m.assert_contract(gen,8765)
    def test_real_bin_wrappers_refuse_linux_without_creating_home_files(self):
        if sys.platform=='darwin': self.skipTest('Linux boundary check')
        empty=self.home/'empty';empty.mkdir()
        for f in (ROOT/'scripts/watchlist').glob('*.sh'):
            p=subprocess.run([str(f)],env={'HOME':str(empty),'PATH':os.environ['PATH']},capture_output=True)
            self.assertNotEqual(p.returncode,0);self.assertIn(b'macOS',p.stderr)
        self.assertEqual(list(empty.iterdir()),[])
if __name__=='__main__':unittest.main()
