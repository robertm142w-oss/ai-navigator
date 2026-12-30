"""Prepare the pinned upstream web runtime, without executing npm lifecycle scripts."""
import argparse
import base64
import hashlib
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = '@huggingface/transformers@3.7.2'
SHA512 = '6SOxo6XziupnQ5Vs5vbbs74CNB6ViHLHGQJjY6zj88JeiDtJ2d/ADKxaay688Sf2KcjtdF3dyBL11C5pJS2NxQ=='
FILES = {
    'package/dist/transformers.min.js': 'transformers.min.js',
    'package/dist/ort-wasm-simd-threaded.jsep.mjs': 'ort-wasm-simd-threaded.jsep.mjs',
    'package/dist/ort-wasm-simd-threaded.jsep.wasm': 'ort-wasm-simd-threaded.jsep.wasm',
    'package/LICENSE': 'TRANSFORMERS-LICENSE.txt',
}

def build(archive):
    with tempfile.TemporaryDirectory(prefix='word-local-ai-') as temporary:
        work = Path(temporary)
        if not archive:
            subprocess.run(['npm', 'pack', PACKAGE, '--ignore-scripts', '--silent', '--pack-destination', str(work)], check=True)
            archive = work / 'huggingface-transformers-3.7.2.tgz'
        digest = base64.b64encode(hashlib.sha512(archive.read_bytes()).digest()).decode()
        if digest != SHA512:
            raise SystemExit('Local AI archive integrity mismatch')
        stage = work / 'runtime'
        stage.mkdir()
        with tarfile.open(archive, 'r:gz') as source:
            for name, target in FILES.items():
                m = source.getmember(name)
                if not m.isfile() or m.size <= 0:
                    raise SystemExit('Invalid upstream runtime file: ' + name)
                with source.extractfile(m) as stream, (stage / target).open('wb') as out:
                    shutil.copyfileobj(stream, out)
        for p in (ROOT / 'third-party/local-ai').iterdir():
            if p.is_file():
                shutil.copy2(p, stage / p.name)
        dest = ROOT / 'www/tools/vendor/local-ai'
        dest.mkdir(parents=True, exist_ok=True)
        for p in stage.iterdir():
            shutil.copy2(p, dest / p.name)
        print('Prepared verified local AI web runtime; model weights not included.')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--archive', type=Path)
    build(parser.parse_args().archive)
