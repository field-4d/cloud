r"""Reggie release operations. Uses gcloud authentication without reading credentials.
Run from Reggie_Online: python -B .\deployment_reggie\reggie_release.py --help
"""
import argparse
import base64
import datetime as dt
import hashlib
import json
import mimetypes
from pathlib import Path
import re
import shutil
import subprocess
import sys
from urllib.request import Request, urlopen

PROJECT = 'iucc-f4d'
PROJECT_NUMBER = '1000435921680'
BACKEND = 'frontend-bucket-reggie'
LIVE = 'field4d-frontend-site-reggie'
BACKUP = 'field4d-frontend-site-reggie-backup'
ROOT = Path(__file__).resolve().parent
FIELDS = ('size', 'md5Hash', 'crc32c', 'contentType', 'cacheControl',
          'contentEncoding', 'contentDisposition', 'contentLanguage', 'metadata')


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def canonical(obj):
    return {key: obj.get(key) for key in FIELDS}


def same_objects(expected, actual, subset=False):
    require(set(expected) <= set(actual) if subset else set(expected) == set(actual),
            'Object paths/count differ: expected=' + str(sorted(expected)) + ', actual=' + str(sorted(actual)))
    for name in expected:
        require(expected[name].get('crc32c') and expected[name].get('size') is not None,
                'Missing source checksum/size: ' + name)
        require(canonical(expected[name]) == canonical(actual[name]), 'Checksum or serving metadata mismatch: ' + name)


def stamp():
    return dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d_%H-%M-%S_%fZ')


def valid_name(name):
    require(name and not name.startswith('/') and not any(p in ('', '.', '..') for p in name.split('/'))
            and not any(c in name for c in '*?[]#\r\n\\'), 'Unsafe object path: ' + repr(name))


def ordered(names):
    return sorted(names, key=lambda name: (name == 'index.html', name))


class Release:
    def __init__(self):
        executable = shutil.which('gcloud.cmd') or shutil.which('gcloud')
        require(executable, 'gcloud is not installed/on PATH')
        # Invoke the SDK Python entry directly on Windows: no cmd.exe interpolation.
        entry = Path(executable).parent.parent / 'lib' / 'gcloud.py'
        self.cli = [sys.executable, str(entry)] if entry.is_file() else [executable]

    def run(self, *args, json_result=False, binary=False):
        command = self.cli + list(args) + ['--project=' + PROJECT, '--quiet']
        if json_result:
            command.append('--format=json')
        result = subprocess.run(command, capture_output=True)
        require(result.returncode == 0, 'gcloud failed: ' + ' '.join(args[:3]) + '\n' + result.stderr.decode('utf-8', errors='replace'))
        if binary:
            return result.stdout
        text = result.stdout.decode('utf-8-sig')
        return json.loads(text) if json_result else text

    def save(self, identifier, filename, value):
        folder = ROOT / 'backup-evidence' / identifier
        folder.mkdir(parents=True, exist_ok=True)
        destination = folder / filename
        destination.write_text(json.dumps(value, indent=2) + '\n', encoding='utf-8')
        return destination

    def targets(self):
        backend = self.run('compute', 'backend-buckets', 'describe', BACKEND, json_result=True)
        require(backend.get('selfLink', '').startswith('https://www.googleapis.com/compute/v1/projects/' + PROJECT + '/'), 'Wrong backend project')
        require(backend.get('bucketName') == LIVE, 'Backend resolves to an unexpected live storage bucket; stop')
        require(backend.get('enableCdn') is False, 'CDN settings changed; review hostname-scoped invalidation before releasing')
        live = self.run('storage', 'buckets', 'describe', 'gs://' + LIVE, '--raw', json_result=True)
        backup = self.run('storage', 'buckets', 'describe', 'gs://' + BACKUP, '--raw', json_result=True)
        for bucket in (live, backup):
            require(str(bucket.get('projectNumber')) == PROJECT_NUMBER, 'Bucket project ownership conflict')
        require(live['name'] != backup['name'], 'Live and backup must be separate')
        require(backup.get('labels', {}).get('purpose') == 'release-backups'
                and backup.get('labels', {}).get('site') == 'reggie-online', 'Backup purpose labels do not match')
        iam = backup.get('iamConfiguration', {})
        require(iam.get('uniformBucketLevelAccess', {}).get('enabled') is True
                and iam.get('publicAccessPrevention') == 'enforced', 'Backup is not protected by uniform access and enforced PAP')
        policy = self.run('storage', 'buckets', 'get-iam-policy', 'gs://' + BACKUP, json_result=True)
        require(not any(member in ('allUsers', 'allAuthenticatedUsers') for binding in policy.get('bindings', []) for member in binding.get('members', [])), 'Public backup IAM grant found')
        return {'backend': backend, 'liveBucket': live, 'backupBucket': backup, 'backupIam': policy}

    def inventory(self, url):
        bucket, _, prefix = url.removeprefix('gs://').partition('/')
        prefix = prefix.rstrip('/') + '/' if prefix else ''
        rows = self.run('storage', 'ls', '--json', 'gs://' + bucket + '/' + prefix + '**')
        result = {}
        for row in json.loads(rows):
            if row.get('type') != 'cloud_object':
                continue
            metadata = row['metadata']
            require(metadata['bucket'] == bucket and metadata['name'].startswith(prefix), 'Inventory escaped requested prefix')
            name = metadata['name'][len(prefix):]
            valid_name(name)
            require(name not in result, 'Duplicate inventory object')
            result[name] = metadata
        return result

    def copy(self, source, destination, generation='0', extra=()):
        self.run('storage', 'cp', source, destination, '--if-generation-match=' + str(generation), *extra)

    def backup(self):
        settings = self.targets()  # Resolve backend before any copies.
        original = self.inventory('gs://' + LIVE)
        require('index.html' in original, 'Live bucket has no index.html')
        identifier = 'backup_' + stamp()
        prefix = 'gs://' + BACKUP + '/' + identifier + '/'
        for name in ordered(original):
            obj = original[name]
            self.copy('gs://' + LIVE + '/' + name + '#' + obj['generation'], prefix + name)
        copied = self.inventory(prefix)
        same_objects(original, copied)
        current = self.inventory('gs://' + LIVE)
        same_objects(original, current)
        require(all(current[name]['generation'] == obj['generation'] and current[name]['metageneration'] == obj['metageneration'] for name, obj in original.items()), 'Live changed during backup; snapshot is not approved')
        manifest = {'schema': 1, 'verification': 'PASS', 'backupId': identifier, 'sourceBucket': LIVE,
                    'backupBucket': BACKUP, 'backupPrefix': prefix, 'objectCount': len(original),
                    'sourceObjects': original, 'backupObjects': copied, 'createdUtc': dt.datetime.now(dt.timezone.utc).isoformat()}
        local_manifest = self.save(identifier, 'manifest.json', manifest)
        manifest_url = 'gs://' + BACKUP + '/_manifests/' + identifier + '.json'
        self.copy(str(local_manifest), manifest_url, extra=('--content-type=application/json', '--cache-control=no-store'))
        require(json.loads(self.run('storage', 'cat', manifest_url)) == manifest, 'Manifest commit read-back failed')
        self.save(identifier, 'settings.json', settings)
        result = {'result': 'PASS', 'backupId': identifier, 'backupPrefix': prefix, 'manifestUrl': manifest_url, 'objectCount': len(original), 'objects': {name: canonical(obj) for name, obj in original.items()}}
        self.save(identifier, 'backup-result.json', result)
        return result

    def verify(self, identifier, check_targets=True):
        require(re.fullmatch(r'backup_[0-9_-]+Z', identifier), 'Invalid backup ID')
        if check_targets:
            self.targets()
        manifest = json.loads(self.run('storage', 'cat', 'gs://' + BACKUP + '/_manifests/' + identifier + '.json'))
        expected_prefix = 'gs://' + BACKUP + '/' + identifier + '/'
        require(manifest.get('verification') == 'PASS' and manifest.get('backupId') == identifier
                and manifest.get('sourceBucket') == LIVE and manifest.get('backupBucket') == BACKUP
                and manifest.get('backupPrefix') == expected_prefix, 'Manifest target/purpose conflict')
        current = self.inventory(expected_prefix)
        same_objects(manifest['sourceObjects'], current)
        same_objects(manifest['backupObjects'], current)
        require(len(current) == manifest['objectCount'], 'Manifest count mismatch')
        require(all(obj['generation'] == current[name]['generation'] and obj['metageneration'] == current[name]['metageneration'] for name, obj in manifest['backupObjects'].items()), 'Backup was changed after verification')
        return manifest, current

    def restore_test(self, identifier):
        manifest, objects = self.verify(identifier)
        destination = 'gs://' + BACKUP + '/_restore-tests/' + identifier + '_' + stamp() + '/'
        for name in ordered(objects):
            self.copy(manifest['backupPrefix'] + name + '#' + objects[name]['generation'], destination + name)
        restored = self.inventory(destination)
        same_objects(manifest['sourceObjects'], restored)
        hashes = {}
        for name in objects:
            source_bytes = self.run('storage', 'cat', manifest['backupPrefix'] + name + '#' + objects[name]['generation'], binary=True)
            restored_bytes = self.run('storage', 'cat', destination + name + '#' + restored[name]['generation'], binary=True)
            require(source_bytes == restored_bytes, 'Restored bytes differ: ' + name)
            hashes[name] = hashlib.sha256(restored_bytes).hexdigest()
        result = {'result': 'PASS', 'backupId': identifier, 'restorePrefix': destination, 'objectCount': len(restored),
                  'pathsChecksumsAndServingMetadataMatch': True, 'byteComparison': 'PASS', 'sha256': hashes}
        self.save(identifier, 'restore-test-result.json', result)
        return result

    def served_index(self, expected):
        request = Request('https://storage.googleapis.com/' + LIVE + '/index.html?release-check=' + stamp(), headers={'Cache-Control': 'no-cache'})
        with urlopen(request, timeout=45) as response:
            content = response.read()
            require(response.status == 200, 'Served index did not return 200')
            require(base64.b64encode(hashlib.md5(content).digest()).decode() == expected['md5Hash'], 'Served index differs from expected release')
            require(response.headers.get_content_type() == expected['contentType'].split(';')[0], 'Served index MIME differs')
        return {'status': 200, 'md5MatchesExpected': True}

    def publish(self, directory):
        directory = Path(directory).resolve()
        require((directory / 'index.html').is_file(), 'Build output has no index.html')
        files = {}
        for file in directory.rglob('*'):
            require(not file.is_symlink(), 'Do not publish symlinks')
            if file.is_file():
                name = file.relative_to(directory).as_posix()
                valid_name(name)
                require(not any(part.startswith('.') for part in file.relative_to(directory).parts), 'Hidden files are not deployable')
                require(name not in ('package.json', 'package-lock.json'), 'Use built output, not a React source directory')
                files[name] = file
        # This must finish successfully before any live write. No bypass switch.
        safety = self.backup()
        source_manifest, _ = self.verify(safety['backupId'], check_targets=False)
        live_before = source_manifest['sourceObjects']
        for name, file in files.items():
            if re.search(r'[-.][A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$', name) and name in live_before:
                checksum = base64.b64encode(hashlib.md5(file.read_bytes()).digest()).decode()
                require(checksum == live_before[name].get('md5Hash'), 'Refusing to overwrite a retained hashed asset with different bytes: ' + name)
        for name in ordered(files):
            file = files[name]
            content_type = {'.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml'}.get(file.suffix.lower()) or mimetypes.guess_type(name)[0] or 'application/octet-stream'
            immutable = re.search(r'[-.][A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$', name) is not None
            cache = 'no-store' if name == 'index.html' else ('public,max-age=31536000,immutable' if immutable else 'no-cache')
            expected_md5 = base64.b64encode(hashlib.md5(file.read_bytes()).digest()).decode()
            generation = live_before.get(name, {}).get('generation', '0')
            self.copy(str(file), 'gs://' + LIVE + '/' + name, generation=generation,
                      extra=('--content-type=' + content_type, '--cache-control=' + cache))
            obj = self.run('storage', 'objects', 'describe', 'gs://' + LIVE + '/' + name, '--raw', json_result=True)
            require(obj.get('md5Hash') == expected_md5 and obj.get('contentType') == content_type and obj.get('cacheControl') == cache, 'Published object verification failed: ' + name)
        live_after = self.inventory('gs://' + LIVE)
        require(set(live_before) <= set(live_after), 'Older live assets disappeared')
        result = {'result': 'PASS', 'safetyBackup': safety['backupPrefix'], 'publishedObjects': len(files), 'servedIndex': self.served_index(live_after['index.html'])}
        self.save(safety['backupId'], 'publish-result.json', result)
        return result

    def rollback(self, identifier):
        manifest, selected = self.verify(identifier)
        safety = self.backup()  # Save current version before rollback writes too.
        manifest, selected = self.verify(identifier, check_targets=False)
        current = self.inventory('gs://' + LIVE)
        for name in ordered(selected):
            self.copy(manifest['backupPrefix'] + name + '#' + selected[name]['generation'], 'gs://' + LIVE + '/' + name,
                      generation=current.get(name, {}).get('generation', '0'))
        restored = self.inventory('gs://' + LIVE)
        same_objects(manifest['sourceObjects'], restored, subset=True)
        result = {'result': 'PASS', 'restoredBackup': manifest['backupPrefix'], 'safetyBackup': safety['backupPrefix'], 'servedIndex': self.served_index(manifest['sourceObjects']['index.html'])}
        self.save(safety['backupId'], 'rollback-result.json', result)
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='action', required=True)
    commands.add_parser('backup', help='Private, generation-pinned verified snapshot')
    for action in ('verify', 'restore-test', 'rollback'):
        commands.add_parser(action).add_argument('--backup-id', required=True)
    commands.add_parser('publish').add_argument('--build-dir', required=True)
    args = parser.parse_args()
    release = Release()
    if args.action == 'backup':
        result = release.backup()
    elif args.action == 'verify':
        manifest, objects = release.verify(args.backup_id)
        result = {'result': 'PASS', 'backupPrefix': manifest['backupPrefix'], 'objectCount': len(objects)}
    elif args.action == 'restore-test':
        result = release.restore_test(args.backup_id)
    elif args.action == 'publish':
        result = release.publish(args.build_dir)
    else:
        result = release.rollback(args.backup_id)
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('FAILED: ' + str(error), file=sys.stderr)
        sys.exit(1)