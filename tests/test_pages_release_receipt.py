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
from tempfile import TemporaryDirectory
from textwrap import dedent
import types
import unittest
from unittest.mock import patch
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


def dated_artifact(rows, *, built=BUILT):
    parts=artifact_parts()
    prototype=json.loads(parts['store/report.json'])['reports'][0]
    report=jd({'reports':[{**prototype,'day':day,'created':created} for day,created in rows]})
    parts['store/report.json']=report
    marker=json.loads(parts['store/version.json'])
    marker.update(built=built,reportHash=sha256(report).hexdigest(),
                  hash=sha256(b''.join(parts[f'store/{key}.json']
                                       for key in ('market','news','calendar','report'))).hexdigest())
    parts['store/version.json']=jd(marker)
    return parts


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


def expected_locator(parts, run=RUN, build_attempt=1):
    # Independent wire format: no observer constants, parsed marker or payload.
    bodies = [parts[f'store/{part}.json'] for part in ('market','news','calendar','report')]
    aggregate = sha256(b''.join(bodies)).hexdigest()
    report = sha256(bodies[-1]).hexdigest()
    version = sha256(parts['store/version.json']).hexdigest()
    common = ('1496372932\n453623303\nhttps://disketr.github.io/tidal-macro/\n'
              f'{run}\n{build_attempt}\n{H1}\n{aggregate}\n{report}\n')
    old = ('tidal-pages-edge-locator-v1\n' + common).encode('ascii')
    new = ('tidal-pages-edge-locator-v2\n' + common + version + '\n').encode('ascii')
    return ('tidal-pages-edge-v1-' + sha256(old).hexdigest(),
            'tidal-pages-edge-v2-' + sha256(new).hexdigest())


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
        self.assertTrue(proof['name'].startswith('tidal-pages-edge-v2-'))
        self.assertEqual(proof['name'],expected_locator(t.parts)[1])
        self.assertEqual(proof['schema'],'tidal-pages-edge-witness-v1')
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
        self.assertEqual(r['name'],expected_locator(t.parts,build_attempt=1)[1])
        self.assertNotEqual(r['name'],expected_locator(t.parts,build_attempt=2)[1])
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
        args=[RUN,1,H1,d['aggregateSha256'],d['reportSha256'],d['versionSha256']]
        self.assertEqual(result['name'],W.lookup_name(*args))
        self.assertEqual(W.lookup_name(RUN+1,*args[1:]),expected_locator(t.parts,run=RUN+1)[1])
        for i,value in enumerate((RUN+1,2,H2,'e'*64,'f'*64,'a'*64)):
            other=args.copy();other[i]=value
            self.assertNotEqual(W.lookup_name(*args),W.lookup_name(*other))
        with self.assertRaisesRegex(ValueError,'Missing exact'):
            W.lookup_name(RUN,None,H1,args[3],args[4],args[5])
        with self.assertRaises(TypeError):  # No legacy five-field fallback.
            W.lookup_name(*args[:5])
        for bad in (None,'','A'*64,'a'*63,'a'*65,'0'*64+'\n',0):
            with self.subTest(version=bad), self.assertRaisesRegex(ValueError,'Missing exact'):
                W.lookup_name(*args[:5],bad)
        # Trailing JSON space leaves semantic content unchanged, but changes the exact locator.
        changed=sha256(t.parts['store/report.json']+b' ').hexdigest()
        self.assertNotEqual(result['name'],W.lookup_name(*args[:4],changed,args[5]))

    def test_locator_distinguishes_raw_marker_bytes_even_with_same_report_and_aggregate(self):
        parts=artifact_parts()
        raw=parts['store/version.json']
        changed=raw.replace(BUILT.encode(),(BASE+'28.025Z').encode())
        self.assertNotEqual(json.loads(changed),json.loads(raw))
        self.assertEqual(json.loads(raw+b' '),json.loads(raw))
        legacy, current = set(), set()
        for marker in (raw,changed,raw+b' '):
            variant={**parts,'store/version.json':marker}
            old, expected = expected_locator(variant)
            t=Simulate(content=variant)
            proof=t.observe()
            self.assertEqual(t.pages,['version','report','version'])
            self.assertEqual(proof['state'],'edge-matched')
            self.assertEqual(proof['payload']['versionSha256'],sha256(marker).hexdigest())
            self.assertEqual(proof['name'],expected)
            legacy.add(old)
            current.add(proof['name'])
        self.assertEqual(len(legacy),1)  # v1 missed the marker itself.
        self.assertEqual(len(current),3)

    def test_changed_public_marker_or_expiry_during_sample_never_names_a_receipt(self):
        raw=artifact_parts()['store/version.json']
        for altered in (raw+b' ',raw.replace(BUILT.encode(),(BASE+'28.025Z').encode())):
            for step in (1,3):
                t=Simulate()
                t.fault=step
                t.edge_error=(altered,None)
                proof=t.observe()
                self.assertEqual(proof['state'],'deployment-artifact-verified')
                self.assertNotIn('name',proof)
                self.assertEqual(len(t.pages),step)
        t=Simulate()
        times=iter((SEEN,SEEN,EXPIRES))
        proof=W.observe(event(),t,lambda:next(times))
        self.assertEqual(t.pages,['version','report','version'])
        self.assertEqual(proof['state'],'deployment-artifact-verified')
        self.assertNotIn('name',proof)

    def test_invalid_original_marker_never_reaches_public_sample(self):
        parts=artifact_parts()
        for fault, message in (('hash','Invalid original'),('built','Invalid UTC'),('files','File digests')):
            marker=json.loads(parts['store/version.json'])
            if fault=='files':
                marker['files']['market']='0'*64
            else:
                del marker[fault]
            t=Simulate(content={**parts,'store/version.json':jd(marker)})
            with self.assertRaisesRegex(ValueError,message):
                t.observe()
            self.assertEqual(t.pages,[])

    def test_report_history_offsets_use_beijing_day_without_rewriting_original_bytes(self):
        rows=(
            ('2026-12-16','2026-12-15T23:30:00-01:00'),         # UTC next day
            ('2026-12-15','2026-12-16T03:10:01+14:00'),         # UTC and Beijing previous day
            ('2026-12-14','2026-12-13T17:15:12.000001+00:30'),  # UTC same, Beijing next day
            ('2026-12-17','2026-12-16T23:00:00.000000-02:30'),  # UTC next, negative fractional offset
        )
        t=Simulate(content=dated_artifact(rows),retry=True)
        record=t.observe(event(2))
        self.assertEqual(t.pages,['version','report','version'])
        self.assertEqual(record['name'],expected_locator(t.parts,build_attempt=1)[1])
        marker,report,_,rh,_=W.inspect_original(t.zip,t.meta)
        self.assertEqual(marker,t.parts['store/version.json'])
        self.assertEqual(report,t.parts['store/report.json'])
        self.assertEqual(rh,sha256(report).hexdigest())
        self.assertEqual(record['payload']['reportSha256'],rh)
        self.assertEqual(record['payload']['versionSha256'],sha256(marker).hexdigest())
        self.assertEqual([(head['day'],head['created']) for head in json.loads(report)['reports']],list(rows))
        for history in (
            [('2026-12-16',rows[-1][1])],    # nominal date isn't necessarily the issue day
            [*rows,('2026-12-17','2026-12-17T01:00:00Z')],  # same Beijing day
        ):
            with self.subTest(history=history):
                bad=Simulate(content=dated_artifact(history))
                with self.assertRaisesRegex(ValueError,'Original report date'):
                    bad.observe()
                self.assertEqual(bad.pages,[])

    def test_report_issue_comparison_retains_microseconds_and_exact_locator(self):
        equal=(
            '2026-12-17T01:59:28.024Z',
            '2026-12-17T01:59:28.024000-00:00',
            '2026-12-17T09:59:28.024000+08:00',
            '2026-12-16T20:59:28.024000-05:00',
        )
        names=set()
        for created in equal:
            with self.subTest(created=created):
                t=Simulate(content=dated_artifact([('2026-12-17',created)]))
                proof=t.observe()
                self.assertEqual(proof['state'],'edge-matched')
                self.assertEqual(proof['name'],expected_locator(t.parts)[1])
                names.add(proof['name'])
        # Equivalent timestamps still occupy different original report bytes.
        self.assertEqual(len(names),len(equal))
        for created in ('2026-12-17T01:59:28.024001Z','2026-12-17T09:59:28.024001+08:00',
                        '2026-12-16T20:59:28.024001-05:00'):
            with self.subTest(created=created):
                t=Simulate(content=dated_artifact([('2026-12-17',created)]))
                with self.assertRaisesRegex(ValueError,'Original report date'):
                    t.observe()
                self.assertEqual(t.pages,[])

    def test_report_issue_parser_rejects_non_exact_civil_clocks(self):
        suffix=(
            '', '+08', '+0800', '+24:00', '+23:60', '-00:60', '+08:00:00', '+08:00.1',
            '.Z', '.0000000Z', '.0240000+00:00', '.0000001-00:00', 'z', 'Z\n',
            '\n+08:00', '+08:\n00', 'Z ', '+０８:００', '+08:０0',
        )
        invalid=[*(('2026-12-17T01:59:27'+end) for end in suffix),
            '2026-12-17T01:59Z', '2026-12-17\n01:59:27Z', '2026-12-17 01:59:27Z',
            '2026-12-16T24:00:00Z', '2026-12-17T01:59:60Z', '2026-12-17T01:60:00+01:00',
            '2026-12-17T01:59:27,5Z', '2026-02-29T01:59:27Z', '2024-02-30T01:59:27+01:00',
            '2026-13-01T01:59:27Z', '２０２６-12-17T01:59:27Z',
            '0000-12-17T01:59:27Z','10000-12-17T01:59:27-03:00',None,0]
        for created in invalid:
            with self.subTest(created=created):
                t=Simulate(content=dated_artifact([('2026-12-17',created)]))
                with self.assertRaises(ValueError):
                    t.observe()
                self.assertEqual(t.pages,[])

    def test_report_issue_clock_limits_utc_and_beijing_range(self):
        # Call the artifact path directly: a fictitious upload clock cannot
        # hide a bad report timestamp by failing a later observe() gate.
        built='9999-12-31T15:59:59.999999Z'
        for day,created in (
            ('0001-01-01','0001-01-01T23:59:00+23:59'),  # earliest UTC instant
            ('9999-12-31','9999-12-30T16:00:59.999999-23:59'),  # latest Beijing instant
            ('2024-02-29','2024-02-28T18:00:00+00:30'),  # valid leap day in Beijing
        ):
            with self.subTest(created=created):
                t=Simulate(content=dated_artifact([(day,created)],built=built))
                self.assertEqual(W.inspect_original(t.zip,t.meta)[1],t.parts['store/report.json'])
        for day,created in (
            ('0001-01-01','0001-01-01T00:00:00+00:01'),  # UTC underflow
            ('9999-12-31','9999-12-31T23:59:00-00:01'),  # UTC overflow
            ('9999-12-31','9999-12-31T16:00:00Z'),       # Beijing overflow
        ):
            with self.subTest(created=created):
                t=Simulate(content=dated_artifact([(day,created)],built=built))
                with self.assertRaises(ValueError):
                    W.inspect_original(t.zip,t.meta)

    def test_report_offset_does_not_change_strict_marker_built_clock(self):
        t=Simulate(content=dated_artifact([('2026-12-17',BASE+'27Z')],
                                         built='2026-12-17T09:59:28.024+08:00'))
        with self.assertRaisesRegex(ValueError,'Invalid UTC receipt clock'):
            t.observe()
        self.assertEqual(t.pages,[])

    def test_runner_offers_only_one_bounded_receipt_after_successful_verification_and_write(self):
        for case in ('matched','unavailable','receipt-conflict','output-unavailable'):
            with self.subTest(case=case), TemporaryDirectory() as directory:
                root=Path(directory)
                summary=root/'summary'
                output=root/'output'
                receipt=root/'tidal-pages-receipt'/'receipt.json'
                (root/'event.json').write_bytes(jd(event()))
                env={'GITHUB_ACTIONS':'true','GITHUB_EVENT_NAME':'workflow_run',
                     'GITHUB_REPOSITORY':'DISKETR/tidal-macro','GITHUB_REF':'refs/heads/main',
                     'GITHUB_STEP_SUMMARY':str(summary),'GITHUB_OUTPUT':str(output),
                     'RUNNER_TEMP':directory,'GITHUB_EVENT_PATH':str(root/'event.json')}
                t=Simulate()
                if case=='unavailable':
                    t.fault=3
                if case=='receipt-conflict':
                    receipt.parent.mkdir()
                    receipt.write_bytes(b'do not overwrite')
                if case=='output-unavailable':
                    env['GITHUB_OUTPUT']=str(root/'missing'/'output')
                # Synthetic runner only: no inherited environment, network, real tokens or uploads.
                fake_os=types.SimpleNamespace(environ=env,fstat=W.os.fstat)
                observe=W.observe
                with (patch.object(W,'os',fake_os),patch.object(W,'ReadOnly',return_value=t),
                      patch.object(W,'observe',lambda e,client:observe(e,client,lambda:SEEN))):
                    W.runner()
                self.assertEqual(t.pages,['version','report','version'])
                self.assertNotIn('FIXTURE',summary.read_text())
                if case=='matched':
                    self.assertEqual(list(receipt.parent.iterdir()),[receipt])
                    body=receipt.read_bytes()
                    self.assertLessEqual(len(body),2048)
                    expected=expected_locator(t.parts)[1]
                    self.assertEqual(json.loads(body)['name'],expected)
                    self.assertEqual(output.read_text(),'receipt_name='+expected+'\n')
                else:
                    self.assertFalse(Path(env['GITHUB_OUTPUT']).exists())
                    if case=='unavailable':
                        self.assertFalse(receipt.exists())
                    else:
                        self.assertIn('No receipt:',summary.read_text())
                    if case=='receipt-conflict':
                        self.assertEqual(receipt.read_bytes(),b'do not overwrite')
                    if case=='output-unavailable':
                        self.assertTrue(receipt.is_file())  # Local JSON alone cannot trigger upload.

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
