"""PWA regression checks (Python Playwright + installed Chromium or WebKit)."""
import argparse
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMB/6kCtkAAAAAASUVORK5CYII="
SYNTHETIC = {
    "recipes": [{"id": "recipe-test", "name": "测试配方", "artistPrompt": "test artist"}],
    "characters": [{"id": "character-test", "name": "测试人物", "fullPrompt": "test character"}],
    "words": [{"id": "word-test", "kind": "scene", "name": "测试散词", "content": "test scene"}],
    "collections": [{"id": "folder-test", "libraryType": "artworks", "name": "测试文件夹"}],
    "artworks": [{"id": 1, "blob": f"data:image/png;base64,{PIXEL}", "recipeId": "recipe-test",
                  "characterIds": ["character-test"], "exampleWordIds": ["word-test"], "folderId": "folder-test"}],
    "vibeRecords": [{"id": "vibe-test", "type": "asset", "name": "测试 Vibe",
                     "image": f"data:image/png;base64,{PIXEL}"}],
}


class StaticServer(SimpleHTTPRequestHandler):
    def do_GET(self):
        if getattr(self.server, "drop_requests", False):
            self.close_connection = True
        else:
            super().do_GET()

    def log_message(self, *_):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_POST(self):
        self.send_response(204)
        self.end_headers()


def import_backup(page, data):
    page.locator("#importFile").set_input_files(
        {"name": "test.json", "mimeType": "application/json", "buffer": json.dumps(data).encode()}
    )
    page.locator("#confirmRestorePreview").click()
    page.wait_for_function("""() => !document.getElementById('restorePreviewDialog').open ||
      document.getElementById('toast').textContent.startsWith('恢复失败：')""")
    assert not page.locator("#restorePreviewDialog").is_visible(), page.locator("#toast").inner_text()


def verify_records(page):
    records = page.evaluate("""async () => {
      const readAll = typeof StudioStorage === 'undefined' ? dbAll : StudioStorage.dbAll;
      const readPeople = typeof Characters === 'undefined' ? characters : Characters.characters;
      const readWords = typeof Words === 'undefined' ? words : Words.words;
      const readPresets = typeof Settings === 'undefined' ? apiPresets : Settings.apiPresets;
      const [artwork] = await readAll('artworks');
      const [recipe] = await readAll('recipes');
      const [folder] = await readAll('collections');
      const [vibe] = await readAll('vibes');
      const [character] = readPeople();
      const [word] = readWords();
      return {
        counts: [(await readAll('artworks')).length, (await readAll('recipes')).length, readPeople().length, readWords().length],
        names: [recipe.name, character.name, word.name, folder.name, vibe.name],
        links: [artwork.recipeId === recipe.id, artwork.characterIds.includes(character.id),
                artwork.exampleWordIds.includes(word.id), artwork.folderId === folder.id],
        png: Array.from(new Uint8Array(await artwork.blob.arrayBuffer())),
        credentials: [Boolean(document.querySelector('#token').value), readPresets().length]
      };
    }""")
    assert records["counts"] == [1, 1, 1, 1], records
    assert records["names"] == ["测试配方", "测试人物", "测试散词", "测试文件夹", "测试 Vibe"], records
    assert all(records["links"]), records
    assert bytes(records["png"]) == base64.b64decode(PIXEL)
    return records


def open_app(page, url):
    page.goto(url)
    page.wait_for_function("document.documentElement.dataset.stage === 'ready'")
    assert not page.locator("#updateTutorial").count()
    notice = page.get_by_role("button", name="知道了", exact=True)
    if notice.is_visible():
        notice.click()


def install_worker(page):
    page.wait_for_function("document.getElementById('pwaOffline').textContent.includes('离线文件已就绪')")
    page.reload()
    page.wait_for_function("navigator.serviceWorker.controller && document.documentElement.dataset.stage === 'ready'")


def exercise(browser, context, engine, url, fixture):
    context.set_default_timeout(12000)
    # Start with the pre-PWA release at the same origin, then publish the new files.
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    open_app(page, url)
    import_backup(page, SYNTHETIC)
    verify_records(page)
    page.evaluate("""() => {
      document.getElementById('rememberToken').checked = true;
      document.getElementById('token').value = 'synthetic-token-for-tests';
      saveSettings();
    }""")
    shutil.copyfile(ROOT / 'download/nai-lens-studio-v2.32.13-standalone.html', fixture / 'index.html')
    open_app(page, url)
    verify_records(page)
    shutil.copyfile(ROOT / "index.html", fixture / "index.html")
    open_app(page, url)
    install_worker(page)
    assert verify_records(page)["credentials"][0]
    if engine == "chromium":
        cdp = context.new_cdp_session(page)
        manifest = cdp.send("Page.getAppManifest")
        assert not manifest["errors"] and manifest["data"], manifest
        install_errors = cdp.send("Page.getInstallabilityErrors")["installabilityErrors"]
        assert install_errors == [], install_errors
        assert json.loads(manifest["data"])["display"] == "standalone"
    print("PASS  Pages scope, offline worker, existing same-origin data and Chromium manifest check where available")

    assets = page.evaluate("""async () => Array.from(
      await (await caches.open((await caches.keys()).find(name => name.startsWith('nai-lens-shell:')))).keys(),
      request => request.url
    )""")
    assert len(assets) >= 24 and all(asset.startswith(url) for asset in assets), assets
    assert all("/download/" not in asset and "synthetic-token" not in asset for asset in assets), assets
    # Fetch an allowlisted asset as an API response, plus arbitrary private GET and POST URLs.
    for path, options in [
        ("assets/pwa.css", {"cache": "no-store", "headers": {"Authorization": "Bearer synthetic"}}),
        ("assets/pwa.css", {}),
        ("assets/pwa.css?private=synthetic", {}),
        ("api/generate", {"method": "POST", "body": "synthetic"}),
    ]:
        from_worker = page.evaluate("""async ([path, options]) => {
          await fetch(path, options);
          const entries = performance.getEntriesByName(new URL(path, location.href).href);
          return entries.at(-1)?.workerStart;
        }""", [path, options])
        if engine == "chromium":
            # Reading Resource Timing synchronously with fetch can see an earlier stylesheet entry.
            if path != "assets/pwa.css":
                assert not from_worker, (path, from_worker)
    context.set_offline(True)
    open_app(page, url)
    records = verify_records(page)
    assert records["credentials"][0]
    assert not page.evaluate("fetch('./assets/pwa.css', { cache: 'no-store' }).then(() => true, () => false)")
    assert not page.evaluate("fetch('./assets/pwa.css').then(() => true, () => false)")
    assert not page.evaluate("fetch('./api/generate', { method: 'POST' }).then(() => true, () => false)")
    page.locator("#exportBtn").click()
    page.wait_for_function("document.getElementById('backupSummary').textContent.includes('1 张')")
    with page.expect_download() as download_info:
        page.locator("#backupSubmitBtn").click()
    backup = json.loads(Path(download_info.value.path()).read_text())
    assert "synthetic-token" not in json.dumps(backup)
    assert not errors, errors
    context.set_offline(False)
    isolated = browser.new_context(accept_downloads=True)
    target = isolated.new_page()
    open_app(target, url)
    assert target.evaluate("Promise.all([StudioStorage.dbAll('artworks'), StudioStorage.dbAll('recipes')]).then(stores => stores.every(store => !store.length))")
    import_backup(target, backup)
    import_backup(target, backup)
    assert verify_records(target)["credentials"] == [False, 0]
    isolated.close()
    print("PASS  offline originals and links, API bypass, full backup into isolated storage, repeat restore without duplicates")

    (fixture / "index.html").write_text((ROOT / "index.html").read_text().replace("</title>", " PWA update</title>"))
    # Delay the corrected shell metadata until the integrity failure has been observed.
    (fixture / "pwa-shell.js").write_bytes((ROOT / "pwa-shell.js").read_bytes().replace(b'Generated by', b'Updated by'))
    stale = subprocess.run([sys.executable, str(fixture / "tools/pwa-shell.py"), "--check"], capture_output=True)
    assert stale.returncode != 0 and b'Offline shell is stale' in stale.stderr
    failed_install = page.evaluate("""async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const terminalState = new Promise(resolve => {
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          worker.addEventListener('statechange', () => {
            if (['installed', 'redundant'].includes(worker.state)) resolve(worker.state);
          });
        }, { once: true });
      });
      await reg.update();
      return Promise.race([
        terminalState,
        new Promise(resolve => setTimeout(() => resolve('timeout'), 5000))
      ]);
    }""")
    assert failed_install == "redundant", failed_install
    context.set_offline(True)
    open_app(page, url)
    original_title = page.title()
    assert "PWA update" not in original_title
    verify_records(page)
    context.set_offline(False)
    subprocess.run([sys.executable, str(fixture / "tools/pwa-shell.py")], check=True)
    other = context.new_page()
    open_app(other, url + "index.html")
    page.evaluate("document.getElementById('checkUpdate').click()")
    page.wait_for_function("document.getElementById('pwaOffline').textContent.includes('新版已就绪')")
    page.evaluate("document.getElementById('laterUpdate').click()")
    assert page.locator('#pwaOffline').get_attribute('data-state') == 'later'
    page.evaluate("document.getElementById('applyUpdate').click()")
    page.wait_for_function("document.getElementById('pwaOffline').textContent.includes('个镜头台窗口')")
    assert other.title() == original_title
    assert page.title() == original_title
    observer = context.new_page()
    observer.goto(url.removesuffix("nai-lens-studio/"))
    other.close()
    page.evaluate('''() => {
      document.getElementById('wordEditorDialog').showModal();
      document.getElementById('applyUpdate').click();
    }''')
    assert page.locator('#pwaOffline').get_attribute('data-state') == 'blocked'
    page.evaluate("document.getElementById('wordEditorDialog').close()")
    assert page.evaluate('''async () => {
      const original=window.fetch;
      window.fetch=async () => new Promise(resolve => {
        window.endTestJob=()=>resolve(new Response('',{status:429}));
      });
      const endpoint=document.getElementById('endpoint'), before=endpoint.value;
      endpoint.value='https://example.invalid/ai/generate-image';
      try {
        const job=document.getElementById('generateBtn').onclick();
        await new Promise(resolve=>setTimeout(resolve,50));
        document.getElementById('applyUpdate').click();
        const held=Generation.active && document.getElementById('pwaOffline').dataset.state==='blocked';
        window.endTestJob();
        await job;
        return held;
      } finally {window.fetch=original; endpoint.value=before;}
    }''')
    page.evaluate("document.getElementById('applyUpdate').click()")
    page.wait_for_function("document.getElementById('pwaOffline').dataset.state === 'prepared'")
    assert page.title() == original_title
    page.close()
    # Client shutdown and activation do not happen in the same browser task.
    observer.wait_for_function("""async scope => {
      const registration = await navigator.serviceWorker.getRegistration(scope);
      return registration?.active?.state === 'activated' && !registration.waiting;
    }""", arg=url)
    observer.close()
    page = context.new_page()
    open_app(page, url)
    page.wait_for_function("document.title.includes('PWA update')")
    verify_records(page)
    assert page.evaluate("(async () => (await caches.keys()).filter(name => name.startsWith('nai-lens-shell:')).length)()") == 1
    print("PASS  mixed-release rejection, waiting update, activation, obsolete shell cleanup")


def migration(browser, url):
    # Start from a real lower IDB version, keep the old connection open on purpose.
    context = browser.new_context(service_workers='block')
    context.set_default_timeout(10000)
    owner = context.new_page()
    owner.goto(url.removesuffix('nai-lens-studio/'))
    owner.evaluate('''() => new Promise((resolve,reject) => {
      const open=indexedDB.open('nai_shot_studio',4);
      open.onupgradeneeded = () => {
        const images=open.result.createObjectStore('artworks',{keyPath:'id',autoIncrement:true});
        images.createIndex('createdAt','createdAt');
        images.add({id:44,category:'legacy',createdAt:100,unknownField:'kept',blob:new Blob(['test'])});
      };
      open.onsuccess=()=>{window.owner=open.result;resolve();};
      open.onerror=()=>reject(open.error);
    })''')
    page=context.new_page()
    page.goto(url)
    page.wait_for_function("document.documentElement.dataset.stage==='blocked'")
    owner.evaluate('owner.close()')
    open_app(page,url)
    for _ in range(2):
        assert page.evaluate('''async () => {
          const [image]=await StudioStorage.dbAll('artworks');
          return Library.recipes.length===1 && image.id===44 && image.recipeId===Library.recipes[0].id &&
            image.unknownField==='kept' && await image.blob.text()==='test';
        }''')
        open_app(page,url)
    page.close()
    owner.evaluate('''() => new Promise((resolve,reject) => {
      const open=indexedDB.open('nai_shot_studio',6);
      open.onsuccess=()=>{open.result.close();resolve();};
      open.onerror=()=>reject(open.error);
    })''')
    page=context.new_page()
    page.goto(url)
    page.wait_for_function("document.documentElement.dataset.stage==='blocked'")
    assert page.evaluate("!StudioStorage.ready")
    context.close()
    print('PASS blocked v4 to v5 upgrade, repeat migration, unknown fields and v6 refusal')


def mobile(browser, devices, url):
    for name in ("Pixel 7", "iPhone 13", "iPad Mini"):
        options = devices[name]
        context = browser.new_context(**options)
        context.add_init_script("""Object.defineProperty(navigator, 'standalone', { value: true });
          let heightReduction = 0;
          const viewport = visualViewport;
          const readHeight = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height').get;
          Object.defineProperty(viewport, 'height', { get: () => readHeight.call(viewport) - heightReduction });
          window.mockKeyboard = size => { heightReduction = size; viewport.dispatchEvent(new Event('resize')); };
        """)
        page = context.new_page()
        width, height = options["viewport"].values()
        open_app(page, url)
        assert page.locator("html[data-standalone]").count() == 1
        page.evaluate("""() => {
          const root = document.documentElement;
          for (const [edge, size] of Object.entries({ top: 12, left: 20, right: 20, bottom: 16 })) {
            root.style.setProperty('--safe-' + edge, size + 'px');
          }
        }""")
        for viewport in ((width, height), (height, width)):
            page.set_viewport_size(dict(zip(("width", "height"), viewport)))
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.evaluate("document.getElementById('wordEditorDialog').showModal()")
            page.locator("#wordName").focus()
            page.evaluate("mockKeyboard(150)")
            assert page.locator("html[data-keyboard-open=true]").count() == 1
            editor = page.locator("#wordEditorDialog").bounding_box()
            assert editor["x"] >= 19 and editor["y"] >= 11, editor
            assert editor["height"] <= viewport[1] - 150 - 27, editor
            assert editor["x"] + editor["width"] <= viewport[0] - 19, editor
            page.evaluate("mockKeyboard(0)")
            assert page.locator("html[data-keyboard-open=false]").count() == 1
            page.evaluate("document.getElementById('wordEditorDialog').close()")
        context.close()
    context = browser.new_context(has_touch=True, is_mobile=True)
    page = context.new_page()
    open_app(page, url)
    for w,h in [(320,568),(360,740),(390,844),(768,1024),(1280,800),(844,390),(568,320)]:
        page.set_viewport_size({'width': w, 'height': h})
        for zoom in [1,2]:
            page.evaluate("zoom => document.documentElement.style.fontSize = 100*zoom+'%'", zoom)
            for view in ['create','gallery','library','words']:
                page.evaluate('view => switchView(view)', view)
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (w,h,view,zoom)
            assert page.evaluate("""() => {
                const buttons = document.querySelectorAll('#openTrash');
                const button = buttons[0], next = button.nextElementSibling;
                const a = button.getBoundingClientRect(), b = next.getBoundingClientRect();
                return buttons.length === 1 && next.matches('[data-theme-toggle]') &&
                  button.querySelector('use').getAttribute('href') === '#i-recycle-bin' &&
                  a.width >= 34 && a.left >= 0 && a.right <= b.left && a.top === b.top &&
                  document.elementFromPoint(a.x+a.width/2,a.y+a.height/2)?.closest('button') === button;
            }"""), (w,h,zoom)
            page.locator('#openTrash').tap()
            page.wait_for_selector('#trashPurge')
            assert page.evaluate('''() => {
                const panel=document.getElementById('trashDialog');
                const button=document.getElementById('trashPurge');
                button.scrollIntoView({block:'nearest'});
                const rect=button.getBoundingClientRect();
                return rect.left >= 0 && rect.right <= innerWidth+1 && rect.bottom <= innerHeight+1;
            }'''), (w,h,zoom)
            page.evaluate("document.getElementById('trashDialog').close()")
    context.close()
    print("PASS  7 synthetic viewports, 4 views, normal and doubled root font, trash controls")
    print("PASS  mobile portrait/landscape layouts, synthetic safe areas and keyboard in standalone mode")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", default="chromium", choices=("chromium", "webkit"))
    parser.add_argument("--smoke-only", action="store_true", help="Check startup, offline, and layouts without migrating data")
    args = parser.parse_args()
    with TemporaryDirectory() as temporary, sync_playwright() as playwright:
        fixture = Path(temporary) / "nai-lens-studio"
        shutil.copytree(ROOT, fixture, ignore=shutil.ignore_patterns(".git", "screenshots"))
        if not args.smoke_only:
            # Serve the complete pre-PWA build at this origin before upgrading.
            shutil.copyfile(ROOT / "download/nai-lens-studio-v2.32.2-standalone.html", fixture / "index.html")
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticServer, directory=temporary))
        Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}/nai-lens-studio/"
        options = {}
        if args.engine == "chromium":
            options["executable_path"] = os.environ.get("CHROMIUM_PATH")
        browser = getattr(playwright, args.engine).launch(**options)
        try:
            if args.smoke_only:
                context = browser.new_context()
                page = context.new_page()
                open_app(page, url)
                install_worker(page)
                print("PASS  application and service worker start under Pages subpath")
                server.drop_requests = True
                open_app(page, url)
                assert not page.evaluate("fetch('./api/unreachable').then(() => true, () => false)")
                server.drop_requests = False
                context.close()
                print("PASS  shell starts when the HTTP server cannot respond")
            else:
                # Chrome disables installation in private contexts. Isolate a normal profile instead.
                profile = Path(temporary) / "browser-profile"
                context = getattr(playwright, args.engine).launch_persistent_context(
                    profile, accept_downloads=True, **options
                )
                try:
                    exercise(browser, context, args.engine, url, fixture)
                finally:
                    context.close()
            if not args.smoke_only:
                migration(browser, url)
            mobile(browser, playwright.devices, url)
            context = browser.new_context()
            page = context.new_page()
            open_app(page, (ROOT / "download/nai-lens-studio-v2.32.15-standalone.html").as_uri())
            assert page.locator("link[rel=manifest]").count() == 0
            print("PASS  downloadable HTML opens via file://")
            context.close()
        finally:
            browser.close()
            server.shutdown()


if __name__ == "__main__":
    main()
