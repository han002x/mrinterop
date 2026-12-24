"""Interrupt a real worker and verify durable failure/retry through the public API.

Uses the latest isolated check_client_app.py dataset, never a user data directory.
Run after check_client_app.py. Skips if that check has not produced a dataset.
"""
import http.cookiejar
import json
import os
from pathlib import Path
import signal
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
RUNS = sorted((ROOT/'target/client-application').glob('run-*'))
if not RUNS:
    print('Skipped: run check_client_app.py with MRINTEROP_SAMPLE_DIR set first.')
    sys.exit(0)
DATA = RUNS[-1]
DB = sqlite3.connect(DATA/'application.sqlite3')
PROJECT = DB.execute('select id from projects limit 1').fetchone()[0]
resources = [(kind,json.loads(data)) for kind,data in DB.execute('select kind,data from resources where project=?',(PROJECT,))]
FILE = next(data for kind,data in resources if kind=='file' and data['source']=='rvt' and data['status']=='ready')
CONFIG = next(data for kind,data in resources if kind=='config' and data['kind']=='rvt-ifc')
BASE = f'/api/projects/{PROJECT}'
http = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
env = {**os.environ,'MRINTEROP_DATA_DIR':str(DATA),'MRINTEROP_API_ADDR':'127.0.0.1:8789','MRINTEROP_PUBLIC_URL':'http://localhost:4569','MRINTEROP_ROOT':str(ROOT)}
env.setdefault("MRINTEROP_CLI_PATH", str(ROOT / "node_modules/.bin/mrinterop"))
log = open(DATA/'recovery.log','w')


def launch():
    return subprocess.Popen([str(ROOT/'target/debug/mrinterop-server')],env=env,stdout=log,stderr=log,start_new_session=True)


def call(path,body=None):
    headers={'Origin':'http://localhost:4569'}
    if body is not None:
        headers['Content-Type']='application/json'
    request=urllib.request.Request('http://127.0.0.1:8789'+path,headers=headers,data=None if body is None else json.dumps(body).encode())
    return json.load(http.open(request,timeout=30))


def wait(fn,timeout=180):
    until=time.monotonic()+timeout
    while time.monotonic()<until:
        try:
            result=fn()
            if result:
                return result
        except ConnectionError:
            pass
        except urllib.error.URLError:
            pass
        time.sleep(.1)
    raise AssertionError('Timed out waiting for recovery')


def children(pid):
    result=set()
    for path in Path(f'/proc/{pid}/task').glob('*/children'):
        try:result.update(int(s) for s in path.read_text().split())
        except FileNotFoundError:pass
    return sorted(result)


def stopped(pid):
    path=Path(f'/proc/{pid}/stat')
    return not path.exists() or path.read_text().rsplit(')',1)[1].strip().startswith('Z')


server=launch()
try:
    wait(lambda:call('/api/health'))
    call('/api/auth/login',{'email':'owner@example.test','password':'correct-horse-model-export'})
    run=call(BASE+'/conversions',{'fileId':FILE['id'],'configurationId':CONFIG['id'],'revision':CONFIG['revision']})
    wait(lambda:call(BASE+'/conversions/'+run['id'])['status']=='running')
    guards=wait(lambda:children(server.pid))
    workers=wait(lambda:children(guards[0]))
    server.terminate()
    server.wait(timeout=10)
    wait(lambda:all(stopped(pid) for pid in guards+workers),timeout=10)
    server=launch()
    wait(lambda:call('/api/health'))
    interrupted=call(BASE+'/conversions/'+run['id'])
    assert interrupted['status']=='failed',interrupted
    retry=call(BASE+'/conversions/'+run['id']+'/retry',{})
    assert retry['id']!=run['id'] and retry['mapping']==run['mapping'] and retry['configuration']==run['configuration']
    def complete():
        current=call(BASE+'/conversions/'+retry['id'])
        assert current['status']!='failed',current
        return current if current['status']=='succeeded' else None
    wait(complete)
    report={'passed':True,'interruptedRun':run['id'],'retryRun':retry['id'],'workerProcessesStopped':guards+workers}
    (DATA/'recovery-report.json').write_text(json.dumps(report,indent=2))
    print('Actual worker interruption stopped child processes; restart marked the run failed; a new retry preserved its snapshot and completed.')
finally:
    os.killpg(server.pid,signal.SIGTERM)
    server.wait(timeout=15)
