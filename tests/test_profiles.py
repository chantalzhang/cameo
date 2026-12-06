import os
import unittest
from unittest.mock import patch
from uuid import UUID

from fastapi.testclient import TestClient
import psycopg
from psycopg.conninfo import make_conninfo

from backend.app import app
from backend.auth import AuthUser, get_current_user


USER_ID = UUID('00000000-0000-0000-0000-000000000011')
OTHER_ID = UUID('00000000-0000-0000-0000-000000000012')
PROFILE = {"id": str(USER_ID), "display_name": "Demo", "bio": "Model", "instagram_username": "demo"}


class ProfileTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(app.dependency_overrides, {
            get_current_user: lambda: AuthUser(id=USER_ID),
        }))
        self.enterContext(patch.dict(os.environ, {"DATABASE_URL": "postgresql://test/db"}))
        self.connect = self.enterContext(patch('backend.profiles.psycopg.connect'))
        self.connection = self.connect.return_value.__enter__.return_value
        self.client = self.enterContext(TestClient(app))

    def test_authentication_required(self):
        with patch.dict(app.dependency_overrides, {}, clear=True):
            for method in ('get', 'put'):
                response = getattr(self.client, method)('/me/profile')
                self.assertEqual(response.status_code, 401)
        self.connect.assert_not_called()

    def test_get_own_profile(self):
        self.connection.execute.return_value.fetchone.return_value = PROFILE
        response = self.client.get('/me/profile')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), PROFILE)
        self.assertEqual(self.connection.execute.call_args.args[1], (USER_ID,))
        self.assertEqual(self.connect.call_args.kwargs['sslmode'], 'require')

    def test_missing_profile(self):
        self.connection.execute.return_value.fetchone.return_value = None
        self.assertEqual(self.client.get('/me/profile').status_code, 404)

    def test_save_uses_verified_id(self):
        self.connection.execute.return_value.fetchone.return_value = PROFILE
        response = self.client.put('/me/profile', json={"display_name": "Demo", "bio": "Model"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.connection.execute.call_args.args[1], (USER_ID, 'Demo', 'Model', None))

    def test_rejects_identity_override_and_invalid_fields(self):
        for body in ({'id': str(OTHER_ID)}, {'bio': 'x' * 2001},
                     {'display_name': 'x' * 101}, {'instagram_username': 'bad/name'}):
            with self.subTest(body=list(body)):
                self.assertEqual(self.client.put('/me/profile', json=body).status_code, 422)
        self.connection.execute.assert_not_called()

    def test_commit_failure_does_not_return_success(self):
        self.connection.execute.return_value.fetchone.return_value = PROFILE
        self.connect.return_value.__exit__.side_effect = psycopg.OperationalError('commit failed')
        response = self.client.put('/me/profile', json={'display_name': 'Demo'})
        self.assertEqual(response.status_code, 503)

    def test_configuration_and_database_failures_are_sanitized(self):
        with patch.dict(os.environ, {'DATABASE_URL': ''}):
            self.assertEqual(self.client.get('/me/profile').status_code, 503)
        self.connect.assert_not_called()
        self.connect.side_effect = psycopg.OperationalError('private connection details')
        response = self.client.get('/me/profile')
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json(), {'detail': 'Profile unavailable.'})


@unittest.skipUnless(os.environ.get('TEST_DATABASE_URL'), 'Needs a disposable PostgreSQL database')
class ProfileDatabaseTests(unittest.TestCase):
    def setUp(self):
        connection = psycopg.connect(os.environ['TEST_DATABASE_URL'], autocommit=True)
        self.addCleanup(connection.close)
        connection.execute('delete from auth.users where id in (%s, %s)', (USER_ID, OTHER_ID))
        connection.execute('insert into auth.users (id) values (%s), (%s)', (USER_ID, OTHER_ID))
        self.addCleanup(connection.execute, 'delete from auth.users where id in (%s, %s)',
                        (USER_ID, OTHER_ID))
        self.user_id = USER_ID
        self.enterContext(patch.dict(app.dependency_overrides, {
            get_current_user: lambda: AuthUser(id=self.user_id),
        }))
        self.enterContext(patch.dict(os.environ, {
            'DATABASE_URL': make_conninfo(os.environ['TEST_DATABASE_URL'], sslmode='disable'),
        }))
        self.client = self.enterContext(TestClient(app))

    def test_profile_persists_updates_and_is_private(self):
        self.assertEqual(self.client.get('/me/profile').status_code, 404)
        for name in ('Initial', 'Updated'):
            response = self.client.put('/me/profile', json={'display_name': name, 'bio': 'Private'})
            self.assertEqual(response.status_code, 200)
        self.assertEqual(self.client.get('/me/profile').json()['display_name'], 'Updated')
        self.user_id = OTHER_ID
        self.assertEqual(self.client.get('/me/profile').status_code, 404)
        self.assertEqual(self.client.put('/me/profile', json={'display_name': 'Other'}).status_code, 200)
        self.user_id = USER_ID
        self.assertEqual(self.client.get('/me/profile').json()['bio'], 'Private')

    def test_put_replaces_optional_fields(self):
        self.client.put('/me/profile', json={'instagram_username': 'demo', 'bio': 'Old'})
        response = self.client.put('/me/profile', json={'display_name': 'Demo'})
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json()['instagram_username'])
        self.assertEqual(response.json()['bio'], '')


if __name__ == '__main__':
    unittest.main()
