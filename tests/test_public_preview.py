from concurrent.futures import ThreadPoolExecutor
from threading import Event
import io
import json
from unittest import TestCase
from unittest.mock import patch
from urllib.error import URLError

from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.app import app
from backend.public_preview import actor_items, fetch_apify_profile, fetch_public_metadata, fetch_public_profile, parse_profile
from test_matches import MemberDatabaseCase


class PublicProfileTests(TestCase):
    def test_profile_links_and_usernames(self):
        for value, platform, expected in [
            (' @Artist.Name ', 'instagram', ('instagram', 'artist.name')),
            ('https://www.instagram.com/Artist/?igsh=abc', 'tiktok', ('instagram', 'artist')),
            ('instagram.com/artist/', 'instagram', ('instagram', 'artist')),
            ('https://www.tiktok.com/@Artist?lang=en', 'instagram', ('tiktok', 'artist')),
            ('http://instagram.com/artist', 'instagram', ('instagram', 'artist')),
            ('@artist_name', 'tiktok', ('tiktok', 'artist_name')),
        ]:
            self.assertEqual(parse_profile(value, platform), expected)
        for value in ['https://evil.test/artist', 'https://instagram.com.evil.test/artist',
                      'https://user@instagram.com/artist', 'https://user:secret@instagram.com/artist',
                      'https://instagram.com/reel/abc', 'https://tiktok.com/@artist/video/123',
                      'https://tiktok.com/artist', '..', '', 'a/b', 'a' * 31]:
            with self.subTest(value=value), self.assertRaises(HTTPException):
                parse_profile(value, 'instagram')

    def test_instagram_only_accepts_public_matching_profile(self):
        profile = {'username': 'artist', 'fullName': 'Artist', 'biography': 'I make music',
                   'isPrivate': False, 'latestPosts': [{'caption': 'Recording a song'}]}
        with patch('backend.public_preview.actor_items', return_value=[profile]):
            details, posts = fetch_apify_profile('instagram', 'artist')
            self.assertEqual(details['bio'], 'I make music')
            self.assertEqual(posts, [{'caption': 'Recording a song'}])
        for result in [[{**profile, 'isPrivate': True}], [{**profile, 'username': 'someone_else'}], []]:
            with patch('backend.public_preview.actor_items', return_value=result), self.assertRaises(HTTPException):
                fetch_apify_profile('instagram', 'artist')

    def test_tiktok_only_uses_matching_public_author(self):
        post = {'authorMeta': {'name': 'artist', 'nickName': 'Artist', 'signature': 'Animator'}, 'text': 'New animation'}
        other = {'authorMeta': {'name': 'someone_else'}, 'text': 'Not their work'}
        with patch('backend.public_preview.actor_items', return_value=[post, other]):
            details, posts = fetch_apify_profile('tiktok', 'artist')
            self.assertEqual(details['name'], 'Artist')
            self.assertEqual(posts, [{'caption': 'New animation'}])
        with patch('backend.public_preview.actor_items', return_value=[{
            **post, 'authorMeta': {**post['authorMeta'], 'privateAccount': True}
        }]), self.assertRaises(HTTPException):
            fetch_apify_profile('tiktok', 'artist')

    def test_free_instagram_metadata_and_tiktok_oembed(self):
        html = b'<meta property="og:url" content="https://www.instagram.com/artist/"><meta property="og:title" content="Artist (@artist) &bull; Instagram"><meta name="description" content="10 Followers - Artist (@artist) on Instagram: &quot;Music &amp; film&quot;">'
        with patch('backend.public_preview.urlopen', return_value=io.BytesIO(html)):
            details, posts = fetch_public_metadata('instagram', 'artist')
            self.assertEqual(details, {'name': 'Artist', 'bio': 'Music & film'})
            self.assertEqual(posts, [])
        data = {'author_url': 'https://www.tiktok.com/@artist', 'author_name': 'Artist'}
        with patch('backend.public_preview.urlopen', return_value=io.BytesIO(json.dumps(data).encode())):
            self.assertEqual(fetch_public_metadata('tiktok', 'artist')[0]['name'], 'Artist')

    def test_public_metadata_survives_an_unavailable_scraping_provider(self):
        public = ({'name': 'Artist', 'bio': ''}, [])
        with patch('backend.public_preview.fetch_public_metadata', return_value=public), patch(
            'backend.public_preview.fetch_apify_profile', side_effect=HTTPException(502, 'Unavailable')
        ):
            self.assertEqual(fetch_public_profile('tiktok', 'artist'), public)

    def test_provider_errors_do_not_expose_tokens_and_downloads_are_disabled(self):
        with patch.dict('os.environ', {'APIFY_TOKEN': 'fake-secret'}):
            with patch('backend.public_preview.urlopen', side_effect=URLError('fake-secret')):
                with self.assertRaises(HTTPException) as error:
                    actor_items('example', {})
                self.assertNotIn('fake-secret', error.exception.detail)
            payload = [{'authorMeta': {'name': 'artist'}, 'text': 'Music'}]
            with patch('backend.public_preview.urlopen', return_value=io.StringIO(json.dumps(payload))) as request:
                fetch_apify_profile('tiktok', 'artist')
                body = json.loads(request.call_args.args[0].data)
                self.assertFalse(body['shouldDownloadVideos'])
                self.assertEqual(body['resultsPerPage'], 3)


class PublicPreviewDatabaseTests(MemberDatabaseCase):
    def setUp(self):
        super().setUp()
        self.connection.execute('truncate public.public_profile_previews')
        self.fetch = self.enterContext(patch('backend.public_preview.fetch_public_profile', return_value=(
            {'name': 'Public Artist', 'bio': 'I make music'}, [{'caption': 'New song'}]
        )))
        self.infer = self.enterContext(patch('backend.public_preview.infer_profile_with_openrouter',
                                            return_value={'roles': ['musician'], 'styles': []}))
        self.guest = self.enterContext(TestClient(app))

    def lookup(self, profile='artist', platform='instagram', client=None):
        return (client or self.guest).post('/demo/profile', json={'profile': profile, 'platform': platform})

    def test_lookup_is_cached_and_never_authenticates_or_creates_members(self):
        response = self.lookup()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['roles'], ['musician'])
        self.assertNotIn('set-cookie', response.headers)
        self.assertEqual(response.headers['cache-control'], 'no-store')
        self.assertEqual(self.lookup('@ARTIST').json(), response.json())
        self.fetch.assert_called_once()
        self.assertEqual(self.connection.execute('select count(*) from public.member_profiles').fetchone()[0], 3)
        self.assertEqual(self.connection.execute('select count(*) from public.member_sessions').fetchone()[0], 3)
        self.assertEqual(self.connection.execute('select count(*) from public.member_likes').fetchone()[0], 0)
        for path in ['/me', '/me/profile', '/matches']:
            self.assertEqual(self.guest.get(path).status_code, 401)
        self.assertEqual(self.guest.post('/likes', json={'target_member_id': str(self.ids[0])}).status_code, 401)
        feed = self.guest.get('/demo/feed?platform=instagram&username=artist')
        self.assertEqual(feed.status_code, 200, feed.text)
        self.assertEqual(feed.json(), [])

    def test_preview_ranking_never_uses_signed_in_identity(self):
        self.lookup()
        with patch('backend.public_preview.rank_member_feed', return_value=[]) as rank:
            response = self.clients[0].get('/demo/feed?platform=instagram&username=artist&roles=musician')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIsNone(rank.call_args.args[1])
        self.assertEqual(rank.call_args.args[2]['roles'], ['musician'])

    def test_local_role_choices_do_not_edit_the_shared_snapshot(self):
        self.lookup()
        with patch('backend.public_preview.rank_member_feed', return_value=[]) as rank:
            response = self.guest.get('/demo/feed?platform=instagram&username=artist&roles=dancer')
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(rank.call_args.args[2]['roles'], ['dancer'])
        snapshot = self.connection.execute("select profile from public.public_profile_previews").fetchone()[0]
        self.assertEqual(snapshot['roles'], ['musician'])
        self.assertEqual(self.guest.get('/demo/feed?platform=instagram&username=artist&roles=admin').status_code, 422)

    def test_known_catalog_does_not_call_paid_providers(self):
        self.connection.execute("update public.creators set profile_url = 'https://www.instagram.com/fictional_0/' where username = 'fictional_0'")
        response = self.lookup('fictional_0')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['name'], 'Fictional creator 0')
        self.fetch.assert_not_called()
        self.infer.assert_not_called()
        self.assertEqual(self.connection.execute('select count(*) from public.public_profile_previews').fetchone()[0], 0)

    def test_shared_paid_lookup_budget_and_failure_reservation(self):
        self.fetch.side_effect = HTTPException(404, 'Public profile unavailable.')
        self.assertEqual(self.lookup().status_code, 404)
        self.assertEqual(self.lookup().status_code, 429)
        self.fetch.assert_called_once()
        self.connection.execute("""
            insert into public.public_profile_previews (platform, username)
            select 'instagram', 'budget_' || i from generate_series(1, 999) i
        """)
        self.assertEqual(self.lookup('another_artist').status_code, 429)
        self.fetch.assert_called_once()

    def test_parallel_requests_reserve_only_one_paid_lookup(self):
        started, release = Event(), Event()
        def fetch(*args):
            started.set()
            release.wait(5)
            return {'name': 'Artist', 'bio': ''}, []
        self.fetch.side_effect = fetch
        with ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(self.lookup, client=self.clients[0])
            try:
                self.assertTrue(started.wait(5))
                self.assertEqual(self.lookup(client=self.clients[1]).status_code, 429)
            finally:
                release.set()
            self.assertEqual(first.result().status_code, 200)
        self.fetch.assert_called_once()

    def test_platforms_are_separate_and_expired_preview_does_not_scrape(self):
        self.assertEqual(self.lookup(platform='instagram').status_code, 200)
        self.assertEqual(self.lookup(platform='tiktok').status_code, 200)
        self.assertEqual(self.fetch.call_count, 2)
        self.connection.execute("update public.public_profile_previews set requested_at = now() - interval '25 hours'")
        self.assertEqual(self.guest.get('/demo/feed?platform=instagram&username=artist').status_code, 404)
        self.assertEqual(self.fetch.call_count, 2)

    def test_preview_cache_has_no_browser_policies(self):
        self.assertTrue(self.connection.execute("select relrowsecurity from pg_class where oid = 'public.public_profile_previews'::regclass").fetchone()[0])
        self.assertEqual(self.connection.execute("select count(*) from pg_policies where schemaname = 'public' and tablename = 'public_profile_previews'").fetchone()[0], 0)
