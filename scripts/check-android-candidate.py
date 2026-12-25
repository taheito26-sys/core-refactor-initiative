"""Check the final manifests and embedded Capacitor configuration before publishing."""
import json
import os
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET
from zipfile import ZipFile

sdk = Path(os.environ['ANDROID_HOME'])
apksigner = sdk / 'build-tools/35.0.0/apksigner'
analyzer = sdk / 'cmdline-tools/latest/bin/apkanalyzer'
version = json.loads(Path('android/candidate.json').read_text())
android = '{http://schemas.android.com/apk/res/android}'
sms = {'android.permission.READ_SMS', 'android.permission.RECEIVE_SMS'}


def require(condition, message):
    if not condition:
        raise SystemExit(message)


for variant in ('debug', 'lite'):
    apk = Path(sys.argv[1]) / f"raseed-v{version['versionName']}-{variant}.apk"
    subprocess.run([apksigner, 'verify', apk], check=True)
    manifest = ET.fromstring(subprocess.check_output([analyzer, 'manifest', 'print', apk]))
    require(manifest.get('package') == 'com.taheito26sys.corerefactorinitiative', 'Wrong package')
    require(manifest.get(android + 'versionName') == version['versionName'], 'Wrong version')
    require(manifest.get(android + 'versionCode') == str(version['versionCode']), 'Wrong version code')
    app = manifest.find('application')
    for name in ['allowBackup', 'usesCleartextTraffic', 'debuggable']:
        default = 'false' if name == 'debuggable' else None
        require(app.get(android + name, default) == 'false', f'{name} must be disabled')
    for name in ['networkSecurityConfig', 'dataExtractionRules']:
        require(app.get(android + name), f'{name} is missing')
    permissions = {node.get(android + 'name') for node in manifest if node.tag.startswith('uses-permission')}
    require(permissions & sms == (sms if variant == 'debug' else set()), 'Wrong SMS permissions')
    receiver = any(node.get(android + 'name', '').endswith('.SmsReceiver') for node in app.findall('receiver'))
    require(receiver == (variant == 'debug'), 'Wrong SMS receiver setting')
    with ZipFile(apk) as archive:
        config = json.loads(archive.read('assets/capacitor.config.json'))
        require(config['server']['url'] == 'https://qtrp2ptracker.vercel.app', 'Unexpected origin')
        require(config['server']['cleartext'] is False, 'Cleartext must be disabled')
        for name in ['webContentsDebuggingEnabled', 'allowMixedContent']:
            require(config['android'][name] is False, f'{name} must be disabled')
    print(f'{apk.name} passed Android package checks')
