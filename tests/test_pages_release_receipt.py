"""Replay the observer as shipped, with independently computed fixture bytes."""
from copy import deepcopy
from datetime import datetime
from email.message import Message
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import tarfile
from textwrap import dedent
import types
import unittest
from urllib.error import HTTPError
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
RECEIPT = ROOT/'.github/workflows/pages-release-receipt.yml'
SHELL = RECEIPT.read_text()
SOURCE = SHELL.split("python3 -I -S - <<'PY'\n",1)[1].split('\n          PY\n',1)[0]
W = types.ModuleType('tidal_observer_test')
exec(compile(dedent(SOURCE), str(RECEIPT), 'exec'), vars(W))

H1, H2 = 'd'*40, 'e'*40
RUN, NO, JOB, DEPLOY, ART = 49955347549, 233, 153977068760, 153977211442, 17071531745
BASE = '2026-12-17T01:59:'
START, BUILT, UPLOAD_AT, DEPLOY_END, SEEN, EXPIRES = (
    BASE+'02Z',BASE+'28.024Z',BASE+'30Z',BASE+'45Z','2026-12-17T02:14:10Z','2026-12-18T01:59:28Z')


def jd(obj):
    return json.dumps(obj, separators=(',',':'), ensure_ascii=False).encode()


def artifact_parts(lead='已公开正文，不存到回执', *, snapshot=''):
    report = jd({'reports':[{'day':'2026-12-17','created':BASE+'27Z','sections':[{}]*7,'lead':lead}]})
    bodies = {'market':b'{}', 'news':b'[]', 'calendar':b'{}', 'report':report}
    index = {'built':BUILT,'snapshot':snapshot,'hash':sha256(b''.join(bodies.values())).hexdigest(),
        'reportHash':sha256(report).hexdigest(),
        'files':{n:sha256(x).hexdigest() for n,x in bodies.items() if n!='report'}}
    return {**{f'store/{n}.json':x for n,x in bodies.items()},
            'store/version.json':jd(index),'index.html':b'<!doctype html>'}


def zip_bytes(files, *, add=None):
    data = BytesIO()
    with tarfile.open(fileobj=data,mode='w') as out:
        for name, content in files.items():
            f=tarfile.TarInfo('./'+name)
            f.size=len(content)
            out.addfile(f,BytesIO(content))
        if add:
            f=tarfile.TarInfo(add);out.addfile(f,BytesIO())
    zipped=BytesIO()
    with ZipFile(zipped,'w') as z:
        z.writestr('artifact.tar', data.getvalue())
    return zipped.getvalue()


def repo():
    return {'id':1496372932,'full_name':'DISKETR/tidal-macro','default_branch':'main'}


def run_meta(attempt=1, *, end='48Z', head=H1):
    return {'id':RUN,'run_number':NO,'run_attempt':attempt,'workflow_id':453623303,
            'path':'.github/workflows/pages.yml','name':'Refresh and publish Macro','head_branch':'main',
            'head_sha':head,'event':'workflow_dispatch','status':'completed','conclusion':'success',
            'repository':repo(),'head_repository':repo(),
            'run_started_at':START if attempt==1 else BASE+'31Z','updated_at':BASE+end}


def event(attempt=1, **options):
    return {'action':'completed','workflow':{'id':453623303, 'path':'.github/workflows/pages.yml',
        'name':'Refresh and publish Macro'},'repository':repo(),'workflow_run':run_meta(attempt,**options)}


def job(n,name,label,start,step_start,step_end,end,attempt):
    return {'id':n,'name':name,'status':'completed','conclusion':'success','run_id':RUN,
            'head_branch':'main','head_sha':H1,'run_attempt':attempt,
            'started_at':BASE+start+'Z','completed_at':BASE+end+'Z',
            'steps':[{'number':9 if name=='build' else 2,'status':'completed','conclusion':'success',
                      'name':label,'started_at':BASE+step_start+'Z','completed_at':BASE+step_end+'Z'}]}


def blob_log(entries):
    return ''.join(BASE+at+'Z '+line+'\n' for at,line in entries).encode('utf-8')


def original_build_log(digest,size, aid=ART):
    return blob_log([
        ('19.0211220', "Download action repository 'actions/upload-pages-artifact@v4' (SHA:7b1f4a764d45c48632c6b24a0339c27f5614fb0b)"),
        ('19.6138504', "Download action repository 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02' (SHA:ea165f8d65b6e75b540449e92b4886f43607fa02)"),
        ('28.2102013','##[group]Run actions/upload-pages-artifact@v4'),
        ('28.2185020','##[group]Run echo ::group::Archive artifact'),
        ('28.2488297','##[group]Run actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02'),
        ('29.8896057','SHA256 digest of uploaded artifact zip is '+digest),
        ('30.2656432','Artifact github-pages.zip successfully finalized. Artifact ID '+str(aid)),
        ('30.2658418',f'Artifact github-pages has been successfully uploaded! Final size is {size} bytes. Artifact ID is {aid}')
    ])


def original_deploy_log(aid=ART, head=H1):
    return blob_log([
        ('39.0000001',"Download action repository 'actions/deploy-pages@v4' (SHA:d6db90164ac5ed86f2b6aed7e0febac5b3c0c03e)"),
        ('39.1411456','##[group]Run actions/deploy-pages@v4'),
        ('40.1502616','Creating Pages deployment with payload:'),
        ('40.1503701','{'),
        ('40.1504608',f'\t"artifact_id": {aid},'),
        ('40.1505789',f'\t"pages_build_version": "{head}",'),
        ('40.1561302','\t"oidc_token": "[FIXTURE, NEVER ACTUAL TOKEN]"'),
        ('40.1562066','}'),
        ('40.6534737',f'Created deployment for {head}, ID: {head}'),
        ('45.8233902','Reported success!')
    ])


class Simulate:
    def __init__(self, *, retry=False, content=None):
        self.parts=artifact_parts() if content is None else content
        self.zip = zip_bytes(self.parts)
        self.actual = sha256(self.zip).hexdigest()
        build = job(JOB,'build','Run actions/upload-pages-artifact@v4','18','28','30','31',1)
        deploy = job(DEPLOY,'deploy','Publish static report','38','39','45','46',2 if retry else 1)
        self.rows = {1:[build] if retry else [build,deploy]}
        if retry:
            self.rows[2]=[deepcopy(build),deploy]  # Earlier build should be bound to actual attempt 1.
        self.meta = {'id':ART,'name':'github-pages','digest':'sha256:'+self.actual,
            'created_at':UPLOAD_AT,'expires_at':EXPIRES,'expired':False,'size_in_bytes':len(self.zip),
            'workflow_run':{'id':RUN,'repository_id':1496372932,'head_repository_id':1496372932,
                            'head_branch':'main','head_sha':H1}}
        self.logs_by_id = {JOB:original_build_log(self.actual,len(self.zip)), DEPLOY:original_deploy_log()}
        self.query=[]
        self.pages=[]
        self.edge_error=(None,ValueError('public sample unavailable'))
        self.fault = 0

    def workflow(self,sha):
        self.query.append(('ref',sha))
        return (ROOT/W.SOURCE).read_bytes()

    def api(self,route):
        self.query.append(('api',route))
        if route == 'artifacts/'+str(ART):
            return self.meta
        attempt = int(route.split('/')[3])
        if '/jobs?' in route:
            return {'jobs':self.rows[attempt],'total_count':len(self.rows[attempt])}
        return run_meta(attempt)

    def logs(self,job):
        self.query.append(('log',job))
        return self.logs_by_id[job]
    def zipped(self, aid, size):
        self.query.append(('zip',aid))
        return self.zip
    def page(self,name,size):
        self.pages.append(name)
        if self.fault == len(self.pages):
            if self.edge_error[0] is not None:
                return self.edge_error[0]
            raise self.edge_error[1]
        return self.parts[f'store/{name}.json']

    def observe(self,context=None):
        return W.observe(event() if context is None else context,self,lambda:SEEN)


class ObserverTest(unittest.TestCase):
    def test_actual_workflow_is_read_only_and_only_edge_uploads(self):
        self.assertIn('workflow_run:',SHELL)
        self.assertIn('types: [completed]',SHELL)
        self.assertIn('workflows: [Refresh and publish Macro]',SHELL)
        self.assertRegex(SHELL,r'(?m)^permissions:\n  actions: read\n\n')
        self.assertRegex(SHELL,r'(?m)^\s+if: steps\.observe\.outputs\.receipt_name != \'\'$')
        self.assertNotRegex(SHELL,r'(?mi)^[ \t]+(contents|pages|id-token|deployments):\s')
        self.assertNotRegex(SHELL,r'(?mi)^\s+(workflow_dispatch|schedule|pull_request_target|concurrency):')
        self.assertNotIn('actions/checkout',SHELL)
        self.assertIn('overwrite: false',SHELL)
        self.assertEqual(sha256((ROOT/W.SOURCE).read_bytes()).hexdigest(),W.SOURCE_HASH)

    def test_exact_origin_digests_and_scope(self):
        t=Simulate(); proof=t.observe()
        self.assertEqual(t.pages,['version','report','version'])
        self.assertEqual(proof['state'],'edge-matched')
        self.assertEqual(proof['artifact']['id'],ART)
        self.assertEqual(proof['artifact']['zipSha256'],t.actual)
        self.assertEqual(proof['payload']['reportSha256'],sha256(t.parts['store/report.json']).hexdigest())
        self.assertEqual(proof['payload']['versionSha256'],sha256(t.parts['store/version.json']).hexdigest())
        self.assertTrue(proof['name'].startswith('tidal-pages-edge-v1-'))
        self.assertNotIn('FIXTURE',json.dumps(proof))
        self.assertNotIn('正文',json.dumps(proof,ensure_ascii=False))
        self.assertNotIn('latest',json.dumps(proof))

    def test_fork_workflow_repo_branch_and_non_deploy_event_rejected(self):
        faults=(
            lambda e: e['workflow'].update(id=9),
            lambda e: e['workflow_run'].update(workflow_id=9),
            lambda e: e['workflow_run'].update(path='.github/workflows/forged.yml'),
            lambda e: e['workflow_run'].update(event='pull_request'),
            lambda e: e['workflow_run']['head_repository'].update(id=3),
            lambda e: e['workflow_run'].update(head_branch='fork'),
            lambda e: e['repository'].update(default_branch='dev'),
            lambda e: e['workflow_run'].update(run_attempt=9),
        )
        for fault in faults:
            with self.subTest(fault=fault):
                t=Simulate(); e=event(); fault(e)
                with self.assertRaises(ValueError):
                    t.observe(e)
                self.assertFalse(t.query)

    def test_definition_title_and_dynamic_title_are_distinct(self):
        tag='mac-'+'b'*40
        t=Simulate(content=artifact_parts(snapshot='b'*40))
        expected_api=t.api
        def api(path):
            value=expected_api(path)
            if path.startswith('runs/') and not '/jobs?' in path:
                value.update(name=tag,display_title=tag)
            return value
        t.api=api
        e=event()
        e['workflow_run'].update(name=W.WORKFLOW,display_title=tag)
        for row in t.rows[1]:
            row['workflow_name']=tag
        record=t.observe(e)
        self.assertEqual(record['state'],'edge-matched')
        self.assertEqual(record['source']['triggerMode'],'mac')
        self.assertNotIn(tag,json.dumps(record))
        for snapshot in ('', 'c'*40):
            other=Simulate(content=artifact_parts(snapshot=snapshot))
            with self.assertRaisesRegex(ValueError,'does not match the selected artifact snapshot'):
                other.observe(e)
            self.assertEqual(other.pages,[])
        no_tag=Simulate(content=artifact_parts(snapshot='b'*40))
        with self.assertRaisesRegex(ValueError,'no matching execution title'):
            no_tag.observe()
        no_field=artifact_parts()
        altered=json.loads(no_field['store/version.json'])
        del altered['snapshot']
        no_field['store/version.json']=jd(altered)
        with self.assertRaisesRegex(ValueError,'pinned snapshot field'):
            Simulate(content=no_field).observe()

    def test_untrusted_or_conflicting_original_execution_titles(self):
        for bad_name in ('mac-escaped', 'mac-'+'F'*40, 'pull_request', 'schedule', '<script>', 1):
            e=event(); e['workflow_run']['name']=bad_name
            t=Simulate()
            with self.assertRaisesRegex(ValueError,'allowed source event'):
                t.observe(e)
            self.assertEqual(t.query,[])
        e=event(); e['workflow_run'].update(name='mac-'+'a'*40,display_title='mac-'+'b'*40)
        with self.assertRaisesRegex(ValueError,'display fields disagree'):
            Simulate().observe(e)
        e=event(); e['workflow_run'].update(name='mac-'+'a'*40)
        t=Simulate();t.rows[1][-1]['workflow_name']='mac-'+'b'*40
        with self.assertRaisesRegex(ValueError,'between evidence surfaces'):
            t.observe(e)
        e=event();e['workflow'].update(name='mac-'+'b'*40)
        with self.assertRaisesRegex(ValueError,'Unexpected source workflow'):
            Simulate().observe(e)
        e=event();e['workflow_run'].update(name='workflow_dispatch',display_title='workflow_dispatch')
        self.assertEqual(Simulate().observe(e)['source']['triggerMode'],'workflow_dispatch')

    def test_scheduled_occurrence_reserves_empty_snapshot(self):
        for snapshot in ('', 'a'*40):
            t=Simulate(content=artifact_parts(snapshot=snapshot))
            expect=t.api
            def api(path):
                value=expect(path)
                if path.startswith('runs/') and '/jobs?' not in path:
                    value.update(event='schedule',name='schedule',display_title='schedule')
                return value
            t.api=api
            e=event()
            e['workflow_run'].update(event='schedule',name='schedule',display_title='schedule')
            for row in t.rows[1]:
                row['workflow_name']='schedule'
            if snapshot:
                with self.assertRaisesRegex(ValueError,'Scheduled artifact carries a Mac snapshot'):
                    t.observe(e)
                self.assertEqual(t.pages,[])
            else:
                value=t.observe(e)
                self.assertEqual(value['state'],'edge-matched')
                self.assertEqual(value['source']['triggerMode'],'schedule')

    def test_exact_original_workflow_bytes_required(self):
        t=Simulate(); t.workflow=lambda _sha: b'observe another workflow'
        with self.assertRaisesRegex(ValueError,'pinned public bytes'):
            t.observe()

    def test_partial_failure_is_not_same_as_deploy_failure(self):
        t=Simulate()
        old=t.api
        def result(route):
            x=old(route)
            if route=='runs/'+str(RUN)+'/attempts/1':
                x['conclusion']='failure'
            return x
        t.api=result
        e=event();e['workflow_run']['conclusion']='failure'
        self.assertEqual(t.observe(e)['state'],'edge-matched')
        for failure in ('failure','skipped','cancelled'):
            t=Simulate();t.rows[1][-1]['steps'][0]['conclusion']=failure
            with self.assertRaisesRegex(ValueError,'triggering attempt'):
                t.observe()

    def test_original_attempt_reuse_checked_separately(self):
        t=Simulate(retry=True)
        r=t.observe(event(2))
        self.assertEqual((r['build']['attempt'],r['deployment']['attempt']), (1,2))
        self.assertIn(('api',f'runs/{RUN}/attempts/1/jobs?per_page=100'),t.query)
        t=Simulate(retry=True);t.rows[2][-1]['run_attempt']=1
        with self.assertRaisesRegex(ValueError,'triggering attempt'):
            t.observe(event(2))

    def test_new_run_identical_sha_cannot_borrow_receipt_or_bytes(self):
        t=Simulate();t.meta['workflow_run']['id']-=1
        with self.assertRaisesRegex(ValueError,'different run'):
            t.observe()
        t=Simulate();t.logs_by_id[DEPLOY]=original_deploy_log(ART-1)
        with self.assertRaisesRegex(ValueError,'actual original artifact'):
            t.observe()
        t=Simulate();t.logs_by_id[DEPLOY]=original_deploy_log(ART,H2)
        with self.assertRaisesRegex(ValueError,'inconsistent'):
            t.observe()

    def test_resolution_log_validity_and_missing_log(self):
        t=Simulate()
        t.logs_by_id[DEPLOY]=t.logs_by_id[DEPLOY].replace(b'd6db90164ac5ed86f2b6aed7e0febac5b3c0c03e',b'f'*40)
        with self.assertRaisesRegex(ValueError,'resolved'):
            t.observe()
        t=Simulate(); t.logs_by_id[DEPLOY]=t.logs_by_id[DEPLOY].replace(b'Reported success!',b'Reported failure.')
        with self.assertRaisesRegex(ValueError,'unambiguous original deployment'):
            t.observe()
        t=Simulate();t.logs_by_id[DEPLOY]+=b'2026-12-17T01:59:45.9000000Z Reported success!\n'
        with self.assertRaisesRegex(ValueError,'unambiguous original deployment'):
            t.observe()

    def test_corrupt_zip_expired_and_untrusted_tar_never_diagnostic(self):
        t=Simulate();t.zip=t.zip[:-1]+b'X'
        with self.assertRaisesRegex(ValueError,'raw ZIP SHA'):
            t.observe()
        t=Simulate();t.meta.update(expired=True)
        with self.assertRaisesRegex(ValueError,'expired'):
            t.observe()
        t=Simulate();t.meta.update(expires_at='2026-12-17T02:14:10Z')
        with self.assertRaisesRegex(ValueError,'not available'):
            t.observe()
        t=Simulate(); mutant=zip_bytes(t.parts,add='../private')
        artifact={**t.meta,'digest':'sha256:'+sha256(mutant).hexdigest(),'size_in_bytes':len(mutant)}
        with self.assertRaisesRegex(ValueError,'Unexpected.*tar member'):
            W.inspect_original(mutant,artifact)
        t=Simulate();p=artifact_parts();p['store/news.json']=b'["mixed response"]'
        t=Simulate(content=p)
        with self.assertRaisesRegex(ValueError,'four-file'):
            t.observe()

    def test_stale_mixed_or_second_marker_changed_is_diagnostic_only(self):
        for step in (1,2,3):
            t=Simulate(); t.fault=step; t.edge_error=(b'stale unrelated public response',None)
            result=t.observe()
            self.assertEqual(result['state'],'deployment-artifact-verified')
            self.assertNotIn('name',result)
            self.assertNotIn('observed',result)
            self.assertEqual(len(t.pages),step)
        t=Simulate();t.fault=2
        self.assertEqual(t.observe()['state'],'deployment-artifact-verified')

    def test_locator_requires_exact_build_and_both_original_hashes(self):
        t=Simulate(); result=t.observe()
        d=result['payload']
        args=[RUN,1,H1,d['aggregateSha256'],d['reportSha256']]
        self.assertEqual(result['name'],W.lookup_name(*args))
        for i,value in enumerate((RUN+1,2,H2,'e'*64,'f'*64)):
            other=args.copy();other[i]=value
            self.assertNotEqual(W.lookup_name(*args),W.lookup_name(*other))
        with self.assertRaisesRegex(ValueError,'Missing exact'):
            W.lookup_name(RUN,None,H1,args[3],args[4])
        # Trailing JSON space leaves semantic content unchanged, but changes the exact locator.
        self.assertNotEqual(result['name'],W.lookup_name(*args[:4],sha256(t.parts['store/report.json']+b' ').hexdigest()))

    def test_empty_expired_or_evidence_upload_does_not_reuse_workflow_credentials(self):
        class Response(BytesIO):
            status=200
            def __init__(self,url,data):
                super().__init__(data);self.url=url;self.headers=Message()
                self.headers['Content-Length']=str(len(data))
            def geturl(self):return self.url
        def opener(location):
            class Fake:
                def __init__(self):self.seen=[]
                def open(self,req,timeout):
                    self.seen.append((req.full_url,req.get_header('Authorization')))
                    if len(self.seen)==1:
                        hdr=Message();hdr['Location']=location
                        raise HTTPError(req.full_url,302,'Signed',hdr,BytesIO())
                    return Response(req.full_url,b'read')
            return Fake()
        reader=W.ReadOnly('example-gha-secret')
        reader.opener=opener('https://trustedartifact.blob.core.windows.net/z?known=a')
        self.assertEqual(reader.zipped(ART,4),b'read')
        self.assertEqual(reader.opener.seen[0][1],'Bearer example-gha-secret')
        self.assertIsNone(reader.opener.seen[1][1])
        for host in ('https://evil.test?known=x','https://user@trusted.blob.core.windows.net/x?x=y',
                     'https://blob.core.windows.net.evil.test/?x=y','http://artifact.blob.core.windows.net/?x=y',
                     'https://artifact.blob.core.windows.net:9000/?x=y'):
            reader.opener=opener(host)
            with self.assertRaisesRegex(ValueError,'storage route'):
                reader.zipped(ART,4)
            self.assertEqual(len(reader.opener.seen),1)


if __name__=='__main__':
    unittest.main()
