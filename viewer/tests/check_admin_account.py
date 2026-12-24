"""Check admin environment provisioning against an isolated, real API process.

Build mrinterop-server first, then run from the repository root.
Uses only the Python standard library.
"""
import http.cookiejar
import hashlib
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
BINARY = ROOT / 'target/debug/mrinterop-server'
OUT = ROOT / 'target/admin-account'
ORIGIN = 'http://localhost:4567'
EMAIL = 'admin@example.test'
PASSWORD = 'initial-secure-admin-password'
CLEANUP = []


class AdminAccount(unittest.TestCase):
    def setUp(self):
        OUT.mkdir(parents=True, exist_ok=True)
        temporary = tempfile.TemporaryDirectory(prefix='data-', dir=OUT)
        def remove_data():
            size = sum(path.stat().st_size for path in Path(temporary.name).rglob('*') if path.is_file())
            temporary.cleanup()
            CLEANUP.append({'path': temporary.name, 'removed_bytes': size})
        self.addCleanup(remove_data)
        self.data = Path(temporary.name)
        self.database = self.data / 'application.sqlite3'
        self.process = None
        self.log = (OUT / f'{self._testMethodName}.log').open('w+')
        self.addCleanup(self.log.close)
        self.addCleanup(self.stop)

    def stop(self):
        if self.process is not None:
            self.process.terminate()
            try:
                self.process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=5)
            self.process = None

    def start(self, admin=None, error=None):
        self.stop()
        env = {key: value for key, value in os.environ.items()
               if not key.startswith(('MRINTEROP_ADMIN_', 'MRINTEROP_SMTP_'))}
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        self.url = f'http://127.0.0.1:{port}'
        env.update(MRINTEROP_API_ADDR=f'127.0.0.1:{port}',
                   MRINTEROP_DATA_DIR=str(self.data), MRINTEROP_PUBLIC_URL=ORIGIN)
        env.update(admin or {})
        self.http = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.process = subprocess.Popen([str(BINARY)], env=env,
                                        stdout=self.log, stderr=subprocess.STDOUT)
        if error:
            self.assertNotEqual(self.process.wait(timeout=15), 0)
            self.log.seek(0)
            output = self.log.read()
            self.assertIn(error, output)
            secret = (admin or {}).get('MRINTEROP_ADMIN_PASSWORD')
            if secret:
                self.assertNotIn(secret, output)
            self.assertEqual(self.rows('SELECT COUNT(*) FROM users'), [(0,)])
            return
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if self.process.poll() is not None:
                self.log.seek(0)
                self.fail(f'API exited before becoming ready: {self.log.read()}')
            try:
                with urllib.request.urlopen(self.url + '/api/health', timeout=.5) as response:
                    if response.status == 200:
                        return
            except (OSError, urllib.error.URLError):
                time.sleep(.05)
        self.fail('API did not become ready within 15 seconds')

    def rows(self, sql, args=()):
        with sqlite3.connect(self.database) as connection:
            return connection.execute(sql, args).fetchall()

    def call(self, path, body=None, expected=200):
        request = urllib.request.Request(self.url + path,
                                        data=None if body is None else json.dumps(body).encode(),
                                        headers={'Origin': ORIGIN, 'Content-Type': 'application/json'})
        try:
            response = self.http.open(request, timeout=10)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            result = response.read()
            self.assertEqual(response.status, expected, result)
            return json.loads(result)

    def login(self, password=PASSWORD):
        self.call('/api/auth/login', {'email': EMAIL, 'password': password})
        return self.call('/api/auth/session')

    def credentials(self, **overrides):
        return {'MRINTEROP_ADMIN_EMAIL': EMAIL,
                'MRINTEROP_ADMIN_PASSWORD': PASSWORD, **overrides}

    def test_disabled_by_default_and_empty_values(self):
        for config in [None, {'MRINTEROP_ADMIN_EMAIL': '', 'MRINTEROP_ADMIN_PASSWORD': ''}]:
            with self.subTest(config=config):
                self.start(config)
                self.assertEqual(self.rows('SELECT COUNT(*) FROM users'), [(0,)])
                self.call('/api/auth/session', expected=401)

    def test_creation_restarts_and_removing_credentials(self):
        self.start(self.credentials(MRINTEROP_ADMIN_EMAIL=' Admin@Example.Test ',
                                    MRINTEROP_ADMIN_NAME=' Site administrator '))
        account = self.login()
        self.assertTrue(account['isAdmin'])
        self.assertTrue(account['verified'])
        self.assertEqual(account['email'], EMAIL)
        self.assertEqual(account['name'], 'Site administrator')
        stored = self.rows('SELECT id,email,name,password,verified,is_admin FROM users')
        self.assertTrue(stored[0][3].startswith('$argon2id$'))
        self.assertNotIn(PASSWORD, stored[0][3])
        project = self.call('/api/projects', {'name': 'Admin project'})
        self.start(self.credentials(MRINTEROP_ADMIN_PASSWORD='another-initial-password',
                                    MRINTEROP_ADMIN_NAME='Replacement name'))
        self.assertEqual(self.rows('SELECT id,email,name,password,verified,is_admin FROM users'), stored)
        self.assertEqual(self.login(), account)
        self.call('/api/auth/login', {'email': EMAIL, 'password': 'another-initial-password'}, expected=401)
        reset_token = 'isolated-admin-password-reset'
        with sqlite3.connect(self.database) as connection:
            connection.execute('INSERT INTO tokens VALUES(?,?,?,?)',
                               (hashlib.sha256(reset_token.encode()).hexdigest(),
                                account['id'], 'reset', int(time.time()) + 60))
        reset_password = 'new-admin-password-after-reset'
        self.call('/api/auth/reset', {'token': reset_token, 'password': reset_password})
        self.call('/api/auth/session', expected=401)
        self.start(self.credentials())
        self.assertEqual(self.login(reset_password), account)
        self.call('/api/auth/login', {'email': EMAIL, 'password': PASSWORD}, expected=401)
        self.start()
        self.assertEqual(self.login(reset_password), account)
        self.assertEqual(self.call('/api/projects/' + project['id'])['id'], project['id'])

    def test_existing_v1_database_and_account_are_preserved(self):
        self.start(self.credentials())
        account = self.login()
        self.assertEqual(account['name'], 'Admin')
        project = self.call('/api/projects', {'name': 'Existing project'})
        stored_hash = self.rows('SELECT password FROM users')[0][0]
        self.stop()
        with sqlite3.connect(self.database) as connection:
            connection.executescript('ALTER TABLE users DROP COLUMN is_admin; '
                                     'UPDATE users SET verified=0; PRAGMA user_version=1;')
            connection.execute('INSERT INTO users VALUES(?,?,?,?,0)',
                               ('regular-user', 'other@example.test', 'Other user', stored_hash))
        self.start(self.credentials(MRINTEROP_ADMIN_PASSWORD='ignored-for-existing-account'))
        self.assertEqual(self.login(), account)
        self.assertEqual(self.rows('PRAGMA user_version'), [(2,)])
        self.assertEqual(self.rows('SELECT password FROM users WHERE email=?', (EMAIL,)), [(stored_hash,)])
        self.assertEqual(self.rows('SELECT verified,is_admin FROM users WHERE id=?', ('regular-user',)), [(0, 0)])
        self.assertEqual(self.call('/api/projects/' + project['id'])['id'], project['id'])

    def test_signup_cannot_assign_admin_or_verification(self):
        self.start()
        self.call('/api/auth/signup', {'email': EMAIL, 'name': 'Regular user',
                                      'password': PASSWORD, 'isAdmin': True,
                                      'is_admin': 1, 'verified': True}, expected=503)
        account = self.login()
        self.assertFalse(account['isAdmin'])
        self.assertFalse(account['verified'])
        self.call('/api/projects', expected=403)

    def test_invalid_configuration_stops_startup_without_disclosing_password(self):
        cases = [
            ({'MRINTEROP_ADMIN_EMAIL': EMAIL}, 'Set both MRINTEROP_ADMIN_EMAIL'),
            ({'MRINTEROP_ADMIN_PASSWORD': PASSWORD}, 'Set both MRINTEROP_ADMIN_EMAIL'),
            (self.credentials(MRINTEROP_ADMIN_EMAIL='invalid-email'), 'Enter a valid email'),
            (self.credentials(MRINTEROP_ADMIN_EMAIL='bad\nemail@example.test'), 'Enter a valid email'),
            (self.credentials(MRINTEROP_ADMIN_PASSWORD='short'), 'at least 12 characters'),
            (self.credentials(MRINTEROP_ADMIN_PASSWORD='é' * 129), 'up to 256 bytes'),
            (self.credentials(MRINTEROP_ADMIN_NAME=' '), 'Enter your name'),
            (self.credentials(MRINTEROP_ADMIN_NAME='a' * 121), 'Enter your name'),
        ]
        for config, error in cases:
            with self.subTest(error=error):
                self.start(config, error=error)


if __name__ == '__main__':
    result = unittest.main(verbosity=2, exit=False).result
    (OUT / 'cleanup.json').write_text(json.dumps(CLEANUP, indent=2) + '\n')
    sys.exit(0 if result.wasSuccessful() else 1)
