"""Exercise real account email, project ownership and durable native conversions.

Build mrinterop-server and run `npm ci` first, then run from the repository root.
Set MRINTEROP_SAMPLE_DIR to a directory with the sample models.
Pass --browser to also start an isolated Next development server and drive Chromium.
No running user services or source assets are modified.
"""
import email
import http.cookiejar
import json
import os
import re
import shutil
import socketserver
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'target/client-application'
RVT, DWG = 'racbasicsampleproject.rvt', 'c3d-test.dwg'
if not os.environ.get('MRINTEROP_SAMPLE_DIR'):
    print(f'Skipped: set MRINTEROP_SAMPLE_DIR to a directory with {RVT} and {DWG}.')
    sys.exit(0)
SAMPLES = Path(os.environ['MRINTEROP_SAMPLE_DIR']).resolve()
OUT.mkdir(parents=True, exist_ok=True)
DATA = sorted(OUT.glob('run-*'))[-1] if '--pages-only' in sys.argv else OUT / f'run-{int(time.time())}'
DATA.mkdir(exist_ok=True)
API = 'http://127.0.0.1:8789'
WEB = 'http://localhost:4569'
messages = []


class SMTP(socketserver.StreamRequestHandler):
    def handle(self):
        self.wfile.write(b'220 localhost test inbox\r\n')
        while line := self.rfile.readline():
            command = line.decode().strip().upper()
            if command.startswith('EHLO'):
                self.wfile.write(b'250-localhost\r\n250 8BITMIME\r\n')
            elif command == 'DATA':
                self.wfile.write(b'354 Send message\r\n')
                content = []
                while (part := self.rfile.readline()) != b'.\r\n':
                    if not part:
                        return
                    content.append(part)
                messages.append(email.message_from_bytes(b''.join(content)))
                self.wfile.write(b'250 Accepted\r\n')
            elif command == 'QUIT':
                self.wfile.write(b'221 Bye\r\n')
                return
            else:
                self.wfile.write(b'250 OK\r\n')


class Client:
    def __init__(self):
        self.cookies = http.cookiejar.CookieJar()
        self.http = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cookies))

    def call(self, path, body=None, method=None, expected=200, origin=WEB, binary=False):
        headers = {'Origin': origin}
        if isinstance(body, bytes):
            headers['Content-Type'] = 'multipart/form-data; boundary=mrinterop-test'
        elif body is not None:
            headers['Content-Type'] = 'application/json'
            body = json.dumps(body).encode()
        request = urllib.request.Request(API + path, data=body, headers=headers, method=method)
        try:
            response = self.http.open(request, timeout=180)
        except urllib.error.HTTPError as error:
            response = error
        result = response.read()
        assert response.status == expected, (path, response.status, result[:1000])
        if binary:
            return result
        return json.loads(result) if result else None


def wait_for(fn, timeout=180):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        result = fn()
        if result:
            return result
        time.sleep(.5)
    raise AssertionError('Timed out waiting for expected state')


def upload(client, project, path):
    body = (f'--mrinterop-test\r\nContent-Disposition: form-data; name="file"; filename="{path.name}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode() + path.read_bytes() + b'\r\n--mrinterop-test--\r\n')
    file = client.call(f'/api/projects/{project}/files', body)
    def ready():
        data = client.call(f'/api/projects/{project}')
        current = next(f for f in data['files'] if f['id'] == file['id'])
        assert current['status'] != 'failed', current
        return current if current['status'] == 'ready' else None
    return wait_for(ready)


def message_token(kind):
    message = messages[-1]
    payload = message.get_payload(decode=True).decode()
    return re.search(r'token=([a-f0-9]+)', payload)[1]


def signup(client, address):
    client.call('/api/auth/signup', {'email': address, 'name': 'Client test', 'password': 'correct-horse-model-export'})
    token = message_token('verify')
    client.call('/api/auth/verify', {'token': token})
    client.call('/api/auth/verify', {'token': token}, expected=400)
    client.call('/api/auth/login', {'email': address, 'password': 'correct-horse-model-export'})


def check_browser(project, run, config):
    global web
    from playwright.sync_api import sync_playwright, expect
    web_log = open(DATA / 'web.log', 'w')
    web = subprocess.Popen(['npm', 'run', 'dev', '--', '--port', '4569'], cwd=ROOT/'viewer', env={**env, 'MRINTEROP_API_URL': API, 'MRINTEROP_DIST_DIR': '.next-client-check'}, stdout=web_log, stderr=subprocess.STDOUT, start_new_session=True)
    def web_ready():
        try:
            return urllib.request.urlopen(WEB, timeout=3).status == 200
        except OSError:
            return False
    wait_for(web_ready, 90)
    with sync_playwright() as p:
        installed = sorted((Path.home()/'.cache/ms-playwright').glob('chromium-*/chrome-linux64/chrome'))
        browser_options = {'executable_path': str(installed[-1]) if installed else None, 'args': ['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader'], 'viewport': {'width':1440,'height':1000}}
        profile = DATA / f'browser-profile-{time.time_ns()}'
        browser = p.chromium.launch_persistent_context(str(profile), **browser_options)
        page = browser.new_page()
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        query = '?source=bookmark&tag=one&tag=two'
        for suffix in ['', f'/{project}', f'/{project}/config', f'/{project}/convert/{run["id"]}']:
            response = browser.request.get(WEB + '/project' + suffix + query, max_redirects=0)
            assert response.status == 308, (suffix, response.status)
            location = urlsplit(response.headers['location'])
            assert location.path == '/projects' + suffix, location
            assert parse_qs(location.query) == {'source': ['bookmark'], 'tag': ['one', 'two']}, location
        for path in ['/projects', f'/projects/{project}', f'/projects/{project}/config']:
            page.goto(WEB + path + query)
            page.wait_for_url('**/login?next=**')
            assert parse_qs(urlsplit(page.url).query)['next'] == [path + query], page.url
        page.goto(WEB)
        expect(page.get_by_role('heading',name='Convert Revit and DWG models to glTF and IFC.')).to_be_visible()
        navigation = page.get_by_role('navigation', name='Main navigation')
        expect(navigation.get_by_role('link')).to_have_count(1)
        expect(navigation.get_by_role('link', name='Log in', exact=True)).to_be_visible()
        page.screenshot(path=str(DATA/'landing-desktop.png'),full_page=True)
        page.set_viewport_size({'width':390,'height':844})
        expect(navigation.get_by_role('link', name='Log in', exact=True)).to_be_visible()
        page.screenshot(path=str(DATA/'landing-mobile.png'),full_page=True)
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.set_viewport_size({'width':1440,'height':1000})
        page.goto(WEB+f'/project/{project}/convert/{run["id"]}' + query)
        page.wait_for_url('**/login?next=**')
        conversion_path = f'/projects/{project}/convert/{run["id"]}'
        assert parse_qs(urlsplit(page.url).query)['next'] == [conversion_path + query], page.url
        page.screenshot(path=str(DATA/'login-desktop.png'),full_page=True)
        page.get_by_label('Email',exact=True).fill('owner@example.test')
        page.get_by_label('Password',exact=True).fill('correct-horse-model-export')
        page.get_by_role('button',name='Sign in',exact=True).click()
        page.wait_for_url(WEB + conversion_path + query)
        expect(page.get_by_role('link',name='Download IFC')).to_be_visible(timeout=30000)
        session = next(cookie for cookie in browser.cookies() if cookie['name'] == 'mrinterop_session')
        assert time.time() + 6 * 86400 < session['expires'] <= time.time() + 7 * 86400
        assert session['httpOnly'] and session['sameSite'] == 'Lax'
        page.goto(WEB)
        expect(page.get_by_role('navigation', name='Main navigation').get_by_role('link', name='Projects', exact=True)).to_be_visible()
        browser.close()
        browser = p.chromium.launch_persistent_context(str(profile), **browser_options)
        page = browser.new_page()
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(WEB)
        navigation = page.get_by_role('navigation', name='Main navigation')
        expect(navigation.get_by_role('link')).to_have_count(1)
        expect(navigation.get_by_role('link', name='Projects', exact=True)).to_be_visible()
        page.set_viewport_size({'width':390,'height':844})
        expect(navigation.get_by_role('link', name='Projects', exact=True)).to_be_visible()
        page.reload()
        expect(navigation.get_by_role('link', name='Projects', exact=True)).to_be_visible()
        navigation.get_by_role('link', name='Projects', exact=True).click()
        page.wait_for_url(WEB+'/projects')
        expect(page.get_by_role('heading', name='Projects', exact=True)).to_be_visible()
        project_link = page.get_by_role('link').filter(has_text='Riverside office')
        expect(project_link).to_have_attribute('href', f'/projects/{project}')
        project_link.click()
        page.wait_for_url(WEB + f'/projects/{project}')
        expect(page.get_by_label('Project name', exact=True)).to_have_value('Riverside office')
        expect(page.get_by_role('link', name='Manage configurations', exact=True)).to_have_attribute('href', f'/projects/{project}/config')
        expect(page.locator(f'a[href="{conversion_path}"]')).to_be_visible()
        # Configurations live on the project page: Revit category -> target rows, and the outcome beside them.
        page.set_viewport_size({'width':1440,'height':1000})
        page.get_by_role('button',name=re.compile(r'^RVT racbasicsampleproject')).click()
        page.get_by_role('combobox',name='Configuration',exact=True).click()
        page.get_by_role('option',name='Walls only · revision 2',exact=True).click()
        outcome=page.get_by_role('region',name='Expected outcome')
        expect(outcome.get_by_text('By IFC class',exact=True)).to_be_visible(timeout=120000)
        expect(outcome.get_by_role('list',name='Elements by IFC class').get_by_text('IfcWall',exact=True)).to_be_visible()
        flow=page.get_by_role('region',name='Mapping')
        expect(flow.get_by_role('group',name='Walls mapping')).to_be_visible()
        flow.get_by_role('button',name=re.compile(r'^Excluded \d+$')).click()
        expect(flow.get_by_role('group',name='Doors mapping')).to_contain_text('Not exported')
        flow.get_by_role('button',name=re.compile(r'^All \d+$')).click()
        flow.get_by_label('IFC class for Walls',exact=True).select_option('IfcBuildingElementProxy')
        expect(page.get_by_role('status').filter(has_text='Edited')).to_be_visible()
        expect(page.get_by_role('button',name='Save & convert',exact=True)).to_be_visible()
        expect(outcome.get_by_role('list',name='Elements by IFC class').get_by_text('IfcBuildingElementProxy',exact=True)).to_be_visible(timeout=60000)
        page.screenshot(path=str(DATA/'project-mapping-edited.png'),full_page=True)
        page.reload()
        expect(page.get_by_role('status').filter(has_text='Edited')).to_be_visible(timeout=30000)
        page.get_by_role('button',name='Save revision 3',exact=True).click()
        expect(page.get_by_role('combobox',name='Configuration',exact=True)).to_contain_text('Walls only · revision 3')
        expect(page.get_by_role('button',name='Convert',exact=True)).to_be_visible()
        flow.get_by_role('button',name=re.compile(r'^Walls [\d,]+$')).click()
        expect(flow.get_by_role('heading',name='Properties for Walls')).to_be_visible()
        page.get_by_role('button',name='Elements',exact=True).click()
        expect(page.get_by_role('grid',name='Elements')).to_be_visible(timeout=60000)
        page.screenshot(path=str(DATA/'project-mapping-desktop.png'),full_page=True)
        page.set_viewport_size({'width':1440,'height':1000})
        page.goto(WEB + conversion_path)
        expect(page.get_by_role('link',name='Download IFC')).to_be_visible(timeout=30000)
        # A fresh debug-build API parses the model on its first preview (~30 s).
        expect(page.get_by_role('grid',name='Elements')).to_be_visible(timeout=120000)
        page.screenshot(path=str(DATA/'conversion-desktop.png'),full_page=True)
        page.goto(WEB+f'/projects/{project}/config')
        expect(page.get_by_role('heading',name='Configurations',exact=True)).to_be_visible()
        page.get_by_role('navigation',name='Saved configurations').get_by_role('button').filter(has_text='Walls only').click()
        expect(page.get_by_label('Configuration name',exact=True)).to_have_value('Walls only')
        page.screenshot(path=str(DATA/'configuration-desktop.png'),full_page=True)
        page.get_by_role('button',name='New configuration',exact=True).click()
        page.get_by_role('combobox',name='Conversion',exact=True).click()
        page.get_by_role('option',name='DWG → glTF',exact=True).click()
        page.get_by_label('Configuration name',exact=True).fill('Browser DWG mapping')
        layers=page.get_by_label('Include layers')
        layers.fill('Layer one')
        layers.press('End')
        layers.press('Enter')
        layers.press_sequentially('Layer two')
        expect(layers).to_have_value('Layer one\nLayer two')
        rename=page.get_by_label('Rename parameters')
        rename.fill('')
        rename.press_sequentially('OWNER=Owner')
        rename.press('Tab')
        page.get_by_role('button',name='Save',exact=True).click()
        expect(page.get_by_text('Saved revision 1.',exact=True)).to_be_visible()
        page.screenshot(path=str(DATA/'dwg-configuration-desktop.png'),full_page=True)
        page.goto(WEB+f'/projects/{project}')
        expect(page.get_by_label('Project name',exact=True)).to_have_value('Riverside office')
        page.screenshot(path=str(DATA/'project-desktop.png'),full_page=True)
        for theme in ['light','dark']:
            page.emulate_media(color_scheme=theme)
            page.set_viewport_size({'width':390,'height':844})
            page.screenshot(path=str(DATA/f'project-mobile-{theme}.png'),full_page=True)
            assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth'), page.evaluate('({viewport:innerWidth,scroll:document.documentElement.scrollWidth})')
        page.set_viewport_size({'width':1440,'height':1000})
        page.goto(WEB+'/viewer')
        page.get_by_label('Local model file',exact=True).set_input_files(str(DATA/'drawing.glb'))
        expect(page.locator('#model-name')).to_have_text('drawing.glb',timeout=30000)
        expect(page.get_by_role('button',name='Fit all',exact=True)).to_be_visible()
        page.screenshot(path=str(DATA/'local-viewer.png'),full_page=True)
        page.goto(WEB+'/projects')
        page.get_by_role('button', name='Sign out', exact=True).click()
        page.wait_for_url(WEB+'/login')
        assert not any(cookie['name'] == 'mrinterop_session' for cookie in browser.cookies())
        page.goto(WEB)
        navigation = page.get_by_role('navigation', name='Main navigation')
        expect(navigation.get_by_role('link')).to_have_count(1)
        expect(navigation.get_by_role('link', name='Log in', exact=True)).to_be_visible()
        assert not errors, errors
        browser.close()
        shutil.rmtree(profile)
    report.append('Persistent HttpOnly session survives browser restart; landing has one Log in or Projects link on desktop and mobile; sign out clears the cookie')
    report.append('Browser landing, protected deep-link login, project, configuration and conversion pages, narrow light/dark layouts')
    report.append('Canonical /projects routes and navigation; legacy /project redirects preserve nested paths and repeated query parameters; protected routes retain their full login return path')


inbox = socketserver.ThreadingTCPServer(('127.0.0.1', 0), SMTP)
threading.Thread(target=inbox.serve_forever, daemon=True).start()
env = {**os.environ, 'MRINTEROP_DATA_DIR': str(DATA), 'MRINTEROP_API_ADDR': '127.0.0.1:8789', 'MRINTEROP_PUBLIC_URL': WEB, 'MRINTEROP_SMTP_HOST': '127.0.0.1', 'MRINTEROP_SMTP_PORT': str(inbox.server_address[1]), 'MRINTEROP_SMTP_ALLOW_INSECURE':'true', 'MRINTEROP_ROOT': str(ROOT)}
env.setdefault("MRINTEROP_CLI_PATH", str(ROOT / "node_modules/.bin/mrinterop"))
api_log = open(DATA / 'api.log', 'w')
server = subprocess.Popen([str(ROOT / 'target/debug/mrinterop-server')], env=env, stdout=api_log, stderr=subprocess.STDOUT, start_new_session=True)
web = None
class Report(list):
    def append(self, value):
        super().append(value)
        print(value, flush=True)

report = Report()
try:
    client = Client()
    def healthy():
        try:
            return client.call('/api/health')['ok']
        except OSError:
            return False
    wait_for(healthy, 20)
    if '--pages-only' in sys.argv:
        import sqlite3
        database=sqlite3.connect(DATA/'application.sqlite3')
        project=database.execute('select id from projects limit 1').fetchone()[0]
        config=json.loads(database.execute("select data from resources where kind='config' limit 1").fetchone()[0])
        run=json.loads(database.execute("select data from resources where kind='run' limit 1").fetchone()[0])
        check_browser(project,run,config)
        (DATA/'pages-report.json').write_text(json.dumps({'passed':report},indent=2))
        print('Page evidence:',DATA)
        sys.exit(0)
    client.call('/api/projects', expected=401)
    signup(client, 'owner@example.test')
    project = client.call('/api/projects', {'name': 'Riverside office'})['id']
    base = f'/api/projects/{project}'
    client.call('/api/projects', {'name': 'Cross-origin'}, expected=403, origin='https://foreign.test')
    other = Client()
    signup(other, 'other@example.test')
    other.call(base, expected=404)
    report.append('Real SMTP registration, one-use verification and private project access')
    file = upload(client, project, SAMPLES / RVT)
    mapping = client.call('/api/mapping/default')
    config = client.call(base + '/configurations', {'name': 'Walls only', 'kind': 'rvt-ifc', 'mapping': mapping})
    mapping['filter']['includeCategories'] = ['Walls']
    saved = client.call(base + '/configurations', {'id': config['id'], 'baseRevision': 1, 'name': 'Walls only', 'kind': 'rvt-ifc', 'mapping': mapping})
    assert saved['revision'] == 2 and saved['revisions'][0]['mapping']['filter']['includeCategories'] == []
    client.call(base + '/configurations', {'id': config['id'], 'baseRevision': 1, 'name': 'stale edit', 'kind': 'rvt-ifc', 'mapping': mapping}, expected=409)
    other.call(base + '/files/' + file['id'], expected=404)
    run = client.call(base + '/conversions', {'fileId': file['id'], 'configurationId': config['id'], 'revision': 2}, expected=202)
    def completed():
        current = client.call(base + '/conversions/' + run['id'])
        assert current['status'] != 'failed', current
        return current if current['status'] == 'succeeded' else None
    result = wait_for(completed)
    artifact = client.call(result['result']['url'], binary=True)
    assert artifact.startswith(b'ISO-10303-21;')
    (DATA/'model.ifc').write_bytes(artifact)
    other.call(result['result']['url'], expected=404)
    assert Client().call(result['result']['url'], expected=401)['error']
    report.append('Native RVT upload, immutable revisions, conflict detection, durable IFC and protected downloads')
    glb_run = client.call(base + '/conversions', {'fileId': file['id'], 'kind': 'rvt-glb'}, expected=202)
    def glb_done():
        r = client.call(base + '/conversions/' + glb_run['id'])
        assert r['status'] != 'failed', r
        return r if r['status'] == 'succeeded' else None
    glb = wait_for(glb_done)
    glb_bytes = client.call(glb['result']['url'], binary=True)
    assert glb_bytes.startswith(b'glTF')
    (DATA/'model.glb').write_bytes(glb_bytes)
    report.append('Native RVT to GLB conversion')
    dwg = upload(client, project, SAMPLES / DWG)
    drawing_run = client.call(base + '/conversions', {'fileId':dwg['id'],'kind':'dwg-glb'},expected=202)
    def drawing_done():
        r=client.call(base+'/conversions/'+drawing_run['id'])
        assert r['status']!='failed',r
        return r if r['status']=='succeeded' else None
    drawing = wait_for(drawing_done)
    drawing_bytes=client.call(drawing['result']['url'],binary=True)
    assert drawing_bytes.startswith(b'glTF')
    (DATA/'drawing.glb').write_bytes(drawing_bytes)
    client.call(base+'/conversions',{'fileId':dwg['id'],'kind':'rvt-ifc'},expected=400)
    client.call(base+'/configurations',{'name':'Invalid drawing','kind':'dwg-glb','mapping':{}},expected=400)
    report.append('Native DWG preparation, shared Node mapping, durable GLB and incompatible mapping rejection')
    if '--ifc' in sys.argv:
        import ifcopenshell
        document=ifcopenshell.open(str(DATA/'model.ifc'))
        assert document.schema=='IFC4' and len(document.by_type('IfcElement'))==60
        report.append('IfcOpenShell parses the IFC4 result and confirms the 60 mapped elements')
    # The same authenticated session and run URLs survive an API restart.
    os.killpg(server.pid,signal.SIGTERM)
    server.wait(timeout=15)
    server = subprocess.Popen([str(ROOT / 'target/debug/mrinterop-server')], env=env, stdout=api_log, stderr=subprocess.STDOUT, start_new_session=True)
    wait_for(healthy, 20)
    assert client.call(base + '/conversions/' + run['id'])['status'] == 'succeeded'
    report.append('Sessions, projects and completed runs survive service restart')
    client.call('/api/auth/forgot', {'email': 'other@example.test'})
    reset = message_token('reset')
    other.call('/api/auth/reset', {'token': reset, 'password': 'a-new-secure-test-password'})
    other.call('/api/auth/session', expected=401)
    other.call('/api/auth/reset', {'token': reset, 'password': 'another-test-password'}, expected=400)
    report.append('Password recovery, token consumption and session revocation')
    if '--browser' in sys.argv:
        check_browser(project,run,config)
    client.call('/api/auth/logout', {})
    client.call('/api/auth/session', expected=401)
    (DATA/'report.json').write_text(json.dumps({'passed':report},indent=2))
    print('\n'.join(report))
    print('Evidence:',DATA)
finally:
    if web:
        os.killpg(web.pid,signal.SIGTERM)
        web.wait(timeout=15)
    os.killpg(server.pid,signal.SIGTERM)
    server.wait(timeout=15)
    inbox.shutdown()
    inbox.server_close()
