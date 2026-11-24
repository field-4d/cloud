"""Offline safety tests: no GCP calls, builds or live writes."""
import base64
from copy import deepcopy
import hashlib
from pathlib import Path
import unittest
from unittest.mock import Mock
import reggie_release as release


def obj(name, generation='1'):
    return {'name': name, 'generation': generation, 'metageneration': '1', 'size': '1', 'md5Hash': 'md5', 'crc32c': 'crc', 'contentType': 'text/html', 'cacheControl': 'no-store'}


class ReleaseSafety(unittest.TestCase):
    def test_header_corruption_is_not_a_valid_backup(self):
        expected = {'index.html': obj('index.html')}
        actual = deepcopy(expected)
        actual['index.html']['cacheControl'] = 'public,max-age=3600'
        with self.assertRaisesRegex(RuntimeError, 'metadata mismatch'):
            release.same_objects(expected, actual)

    def test_missing_or_extra_objects_fail_snapshot_verification(self):
        with self.assertRaisesRegex(RuntimeError, 'paths/count differ'):
            release.same_objects({'index.html': obj('index.html')}, {})
        with self.assertRaisesRegex(RuntimeError, 'paths/count differ'):
            release.same_objects({'index.html': obj('index.html')}, {'index.html': obj('index.html'), 'extra.js': obj('extra.js')})

    def test_failed_backup_blocks_all_publication_writes(self):
        client = release.Release.__new__(release.Release)
        client.backup = Mock(side_effect=RuntimeError('backup verification failed'))
        client.copy = Mock()
        with self.assertRaisesRegex(RuntimeError, 'backup verification failed'):
            client.publish(release.ROOT.parent / 'frontend_reggie')
        client.copy.assert_not_called()

    def test_failed_manifest_reverification_blocks_all_publication_writes(self):
        client = release.Release.__new__(release.Release)
        client.backup = Mock(return_value={'backupId': 'backup_test', 'backupPrefix': 'private-snapshot'})
        client.verify = Mock(side_effect=RuntimeError('manifest verification failed'))
        client.copy = Mock()
        with self.assertRaisesRegex(RuntimeError, 'manifest verification failed'):
            client.publish(release.ROOT.parent / 'frontend_reggie')
        client.copy.assert_not_called()
    def test_source_changed_during_backup_is_not_committed(self):
        client = release.Release.__new__(release.Release)
        source = {'index.html': obj('index.html')}
        copied = {'index.html': obj('index.html', '9')}
        changed = {'index.html': obj('index.html', '2')}
        client.targets = Mock(return_value={})
        client.inventory = Mock(side_effect=[source, copied, changed])
        client.copy = Mock()
        client.save = Mock()
        with self.assertRaisesRegex(RuntimeError, 'Live changed during backup'):
            client.backup()
        client.save.assert_not_called()
        self.assertIn('#1', client.copy.call_args.args[0])

    def test_publish_assets_first_index_last_and_keep_old_assets(self):
        client = release.Release.__new__(release.Release)
        source = {'index.html': obj('index.html'), 'assets/old-abcdefgh.js': obj('assets/old-abcdefgh.js')}
        client.backup = Mock(return_value={'backupId': 'backup_test', 'backupPrefix': 'private-snapshot'})
        client.verify = Mock(return_value=({'sourceObjects': source}, {}))
        client.copy = Mock()
        def metadata(*args, **kwargs):
            name = args[3].split('/')[-1]
            data = (release.ROOT.parent / 'frontend_reggie' / name).read_bytes()
            return {'md5Hash': base64.b64encode(hashlib.md5(data).digest()).decode(), 'contentType': 'text/html' if name == 'index.html' else 'image/png', 'cacheControl': 'no-store' if name == 'index.html' else 'no-cache'}
        client.run = Mock(side_effect=metadata)
        client.inventory = Mock(return_value=source)
        client.served_index = Mock(return_value={'status': 200})
        client.save = Mock()
        result = client.publish(release.ROOT.parent / 'frontend_reggie')
        destinations = [call.args[1] for call in client.copy.call_args_list]
        self.assertTrue(destinations[0].endswith('/logo.png'))
        self.assertTrue(destinations[-1].endswith('/index.html'))
        self.assertEqual(len(destinations), 2)
        self.assertEqual(result['result'], 'PASS')

    def test_rollback_assets_first_entry_point_last(self):
        client = release.Release.__new__(release.Release)
        selected = {'index.html': obj('index.html', '9'), 'logo.png': obj('logo.png', '8')}
        manifest = {'backupPrefix': 'gs://private/selected/', 'sourceObjects': deepcopy(selected)}
        client.verify = Mock(return_value=(manifest, selected))
        client.backup = Mock(return_value={'backupId': 'backup_safety', 'backupPrefix': 'private-safety'})
        client.inventory = Mock(side_effect=[deepcopy(selected), deepcopy(selected)])
        client.copy = Mock()
        client.served_index = Mock(return_value={'status': 200})
        client.save = Mock()
        client.rollback('backup_selected')
        destinations = [call.args[1] for call in client.copy.call_args_list]
        self.assertTrue(destinations[0].endswith('/logo.png'))
        self.assertTrue(destinations[-1].endswith('/index.html'))


if __name__ == '__main__':
    unittest.main(verbosity=2)