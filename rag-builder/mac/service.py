"""Entry point for the portable desktop bundles. All user data stays outside the app."""
import errno
import sqlite3
import os
from pathlib import Path
import sys
import threading
import time

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from server import Catalog, make_server
from pillow_heif import register_heif_opener

def watch_launcher(parent):
    while os.getppid() == parent:
        time.sleep(0.4)
    os._exit(0)

def main():
    if sys.platform == "darwin":
        threading.Thread(target=watch_launcher, args=(int(sys.argv[1]),), daemon=True).start()
    register_heif_opener()
    folder = (Path(os.environ["LOCALAPPDATA"]) / "Zhiku/data" if os.name == "nt"
              else Path.home() / "Library/Application Support/Zhiku/data")
    try:
        catalog = Catalog(folder, start=False, recover=False)
    except (OSError, sqlite3.Error):
        sys.exit(24)
    for attempt in range(9):
        try:
            server = make_server(catalog, 8766)
            break
        except OSError as exc:
            if exc.errno != errno.EADDRINUSE:
                sys.exit(21)
            if attempt == 8:
                sys.exit(20)
            time.sleep(0.2)
    with catalog.connect() as conn:
        conn.execute("UPDATE documents SET status='queued' WHERE status='running'")
    threading.Thread(target=catalog.loop, daemon=True, name="document-worker").start()
    if catalog.embedding.ready():
        catalog.prepare_model()
    sys.stdout.buffer.write(b"READY\n")
    sys.stdout.buffer.flush()
    server.serve_forever()

if __name__ == "__main__":
    main()
