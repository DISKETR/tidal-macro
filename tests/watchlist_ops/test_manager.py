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
        d=gen/'public/store';d.mkdir(parents=True);s='2025-03-06T10:00:00Z'
        vals=[{'checked':s},{'asOf':s,'series':{}},{'checked':s},{'reports':[]},
              {'snapshot':'d'*40,'marketAt':s,'newsAt':s}]
        for k,v in zip(m.SNAP,vals): (d/k).write_text(json.dumps(v))
        return m.verify_snapshot(d)
    def deploy(self,op,sha=None,preflight=None):
        def fixture(_gen,db):
            if db is None:
                with tempfile.TemporaryDirectory() as t:
                    p=Path(t)/'db';self.write_db(p,[]);return m.schema_signature(p)
            return True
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
    def test_refuse_schema_downgrade_no_switch(self):
        self.deploy('install',A);self.write_db(m.db_for(self.base,m.selected(self.base)),['saved'])
        self.deploy('update',B);current=m.selected(self.base);db=m.db_for(self.base,current)
        with contextlib.closing(sqlite3.connect(db)) as c: c.execute('CREATE TABLE new_feature(a int)');c.commit()
        with self.assertRaisesRegex(m.Problem,'schema changed'):self.deploy('rollback')
        self.assertEqual(m.selected(self.base),current)
    def test_failed_preflight_does_not_switch(self):
        self.deploy('install',A);old=m.selected(self.base)
        def bad(*_):raise m.Problem('fixture failure')
        with self.assertRaisesRegex(m.Problem,'fixture failure'): self.deploy('update',B,bad)
        self.assertEqual(m.selected(self.base),old);self.assertIsNone(m.selected(self.base,'previous'))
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
    @unittest.skipUnless(importlib.util.find_spec('uvicorn') and importlib.util.find_spec('fastapi'),
                         'optional real child process test needs uvicorn and fastapi')
    def test_child_uses_bound_socket_and_no_inherited_secrets(self):
        gen=self.home/'runtime';(gen/'.venv/bin').mkdir(parents=True)
        (gen/'.venv/bin/python').symlink_to(sys.executable)
        (gen/'backend').mkdir();(gen/'backend/__init__.py').touch()
        (gen/'backend/main.py').write_text("""import contextlib,os,sqlite3
from fastapi import FastAPI
def create_app():
    assert not any(os.environ.get(k) for k in ('ALPACA_API_KEY','ALPACA_SECRET_KEY','FINNHUB_API_KEY'))
    with contextlib.closing(sqlite3.connect(os.environ['WATCHLIST_DB_PATH'])) as c:
        c.execute('CREATE TABLE IF NOT EXISTS entries(name TEXT)');c.commit()
    app=FastAPI()
    @app.get('/api/v1/health')
    def health(): return {'db':'ok','apiVersion':1}
    return app
""")
        with patch.dict(os.environ,{'ALPACA_API_KEY':'UNIT_ONLY_SENTINEL'},clear=False):
            result=m.preflight(gen,None)
        self.assertEqual(result[0][0][1],'entries')
    def test_real_bin_wrappers_refuse_linux_without_creating_home_files(self):
        if sys.platform=='darwin': self.skipTest('Linux boundary check')
        empty=self.home/'empty';empty.mkdir()
        for f in (ROOT/'scripts/watchlist').glob('*.sh'):
            p=subprocess.run([str(f)],env={'HOME':str(empty),'PATH':os.environ['PATH']},capture_output=True)
            self.assertNotEqual(p.returncode,0);self.assertIn(b'macOS',p.stderr)
        self.assertEqual(list(empty.iterdir()),[])
if __name__=='__main__':unittest.main()
