"""Local, synthetic studio regression. No external requests."""
import json
import os
import runpy
from pathlib import Path
from playwright.sync_api import sync_playwright

pwa = runpy.run_path(str(Path(__file__).with_name('test-pwa.py')))
fixture = pwa['SYNTHETIC']
url = (pwa['ROOT'] / 'index.html').as_uri()


def start(browser):
    page = browser.new_page(accept_downloads=True)
    page.set_default_timeout(8000)
    page.route('https://**/*', lambda route: route.abort())
    page.route('http://**/*', lambda route: route.abort())
    pwa['open_app'](page, url)
    return page


def faults(browser):
    page = start(browser)
    assert page.evaluate('''async data => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === WORDS_KEY) throw new DOMException('full','QuotaExceededError');
        return set.call(this, key, value);
      };
      let failed = false;
      data.rolePlaceholders = [{text:'[example]', name:'主角', sex:''}];
      try {await BackupRestore.restoreBackupData(data);} catch {failed=true;}
      Storage.prototype.setItem = set;
      return failed && !SceneRoles.readAliases().length && !Characters.characters().length && !Words.words().length &&
        !(await StudioStorage.journal()) && !(await StudioStorage.dbAll('artworks')).length;
    }''', fixture)
    print('PASS quota fault compensation')
    assert page.evaluate("""async () => {
      const words = [{id:'one',kind:'scene',content:'a_b'}, {id:'two',kind:'scene',content:'a_b'}];
      const plans=await BackupRestore.analyzeBackupImport(words);
      if (plans.wordPlan.additions.length!==2) return false;
      const file=new Blob([JSON.stringify({words})]);
      try {await Backup.readVolume(file, () => { throw new DOMException('cancel','AbortError'); });}
      catch (error) {if(error.name!=='AbortError') return false;}
      try {await BackupRestore.analyzeBackupImport({version:9, backupSet:{id:'x',index:1,total:2,counts:{words:2}}});}
      catch(error) {return error.message.includes('不完整') && !Words.words().length;}
    }""")
    print('PASS legacy word identities, import cancellation and missing records')
    assert page.evaluate('''async data => {
      const recipes = ['a','b'].map(id=>({...data.recipes[0],id,transferId:'recipe'+id}));
      const artworks = ['a','b'].map(id=>({...data.artworks[0],id,recipeId:'a',transferId:'art'+id}));
      const payload = {...data,recipes,artworks};
      await BackupRestore.restoreBackupData(payload);
      await BackupRestore.restoreBackupData(payload);
      const count = [Library.recipes.length,Library.artworks.length];
      await StudioStorage.changeTrash('artworks', [Library.artworks[0].id], 'move');
      const row = (await StudioStorage.dbAll('artworks')).find(r => r.deletedAt);
      await StudioStorage.changeTrash('artworks', [row.id], 'restore');
      try {
        await StudioStorage.changeTrash('artworks', [row.id], 'purge', new Map([[row.id,row.deletedAt]]));
      } catch {
        return [...count,(await StudioStorage.dbGet('artworks',row.id)).blob.size > 0];
      }
    }''', fixture) == [2,2,True]
    print('PASS distinct transfer IDs, shared bytes, stale purge rejected')
    page.context.close()


def mock_generation(page):
    adapter = json.loads((pwa['ROOT'] / 'adapters/yesnai-adapter-v1.json').read_text(encoding='utf-8'))
    result = page.evaluate('''async config => {
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=8;
      const pixel=canvas.toDataURL().split(',')[1];
      let requests=0, valid=false;
      const steps=document.getElementById('steps');
      steps.value=31;
      steps.dispatchEvent(new Event('input'));
      document.getElementById('positivePrompt').value='1.3::blue_hair::';
      document.getElementById('token').value='synthetic';
      document.getElementById('apiMode').value='official';
      document.getElementById('endpoint').value='https://example.invalid/ai/generate-image';
      const meta=Generation.collectMeta();
      meta.seed='23';
      const body=NaiAdapters.build(config,meta);
      const adapted=body.nai.steps===31 && body.model===meta.model && body.prompt.includes('1.3::blue_hair::');
      const mismatch=ImageDialog.stepDifference(meta,{steps:28}).includes('31');
      const error=Generation.explainHttpError(429).includes('429');
      const original=window.fetch;
      window.fetch=async (url,opts) => {
        requests++;
        const request=JSON.parse(opts.body);
        valid=request.parameters.steps===31 && request.model===meta.model && request.input===meta.fullPrompt;
        return new Response(Uint8Array.from(atob(pixel), c=>c.charCodeAt(0)),{headers:{'Content-Type':'image/png'}});
      };
      try {await document.getElementById('generateBtn').onclick();}
      finally {window.fetch=original;}
      const saved=(await StudioStorage.dbAll('artworks')).find(row=>row.generationNumber);
      return [requests,valid,adapted,mismatch,error,saved?.characterRows[0].outfitId,saved?.fullPrompt===meta.fullPrompt];
    }''', adapter)
    assert result == [1,True,True,True,True,'d',True], result
    print('PASS mock generation, adapter steps/model/weights, errors and snapshot archive')


def picker_and_sampling(browser):
    page = start(browser)
    page.evaluate("""async () => {
      const bundle = {positivePrompt:'bundle+',negativePrompt:'bundle-'};
      Words.saveWords([{id:'b',kind:'bundle',bundle,name:'bundle',content:JSON.stringify(bundle)},
        {id:'p',kind:'positive',content:'green',name:'p'}, {id:'n',kind:'negative',content:'bad',name:'n'},
        {id:'s',kind:'scene',content:'rain',name:'雨夜'}]);
      await StudioStorage.dbAdd('recipes',{id:'r',name:'recipe',positivePrompt:'recipe+',negativePrompt:'recipe-'});
      await Library.refreshData();
    }""")
    for kind, word, content in [('positive','p','green'), ('negative','n','bad')]:
        page.click(f'[data-pick="{kind}"]')
        assert page.locator('#pickerList .picker-item').count() == 1
        page.click(f'[data-picker-mode="replace"][data-picker-id="{kind}-{word}"]')
        assert page.input_value(f'#{kind}Prompt') == content
    page.click('#newRecipeBtn')
    for kind, word, field in [('positive','p','recipePositive'), ('negative','n','recipeNegative')]:
        page.fill('#' + field, '')
        page.click(f'[data-recipe-pick="{kind}"]')
        assert page.locator('#pickerList .picker-item').count() == 1
        page.click(f'[data-picker-mode="replace"][data-picker-id="{kind}-{word}"]')
        assert page.input_value('#' + field) == page.input_value(f'#{kind}Prompt')
    page.click('[data-close-dialog="recipeDialog"]')
    page.fill('#tags', '旧图, 手动')
    page.click('[data-pick="scene"]')
    page.click('[data-picker-mode="append"][data-picker-id="scene-s"]')
    assert page.input_value('#tags') == '雨夜'
    page.evaluate("$('cfgRescale').closest('details').open=true")
    page.select_option('#model', 'nai-diffusion-3')
    page.fill('#cfgRescale', '0.42')
    page.check('#decrisper')
    assert page.input_value('#rescaleSlider') == '0.42'
    params = 'Generation.naiRequest(Generation.collectMeta()).parameters'
    v3 = page.evaluate(params)
    assert v3['cfg_rescale'] == 0.42 and v3['dynamic_thresholding'] is True
    page.select_option('#model', 'nai-diffusion-5-full-medium')
    medium = page.evaluate(params)
    assert 'cfg_rescale' not in medium and 'dynamic_thresholding' not in medium
    page.context.close()
    print('PASS type-specific pickers, scene tag replacement, V3 and Medium sampling parameters')


def run(browser):
    picker_and_sampling(browser)
    faults(browser)
    page = start(browser)
    pwa['import_backup'](page, fixture)
    pwa['verify_records'](page)
    print('PASS legacy fixture and links')
    calls = page.evaluate('''async () => {
      let cursors = 0;
      const original = IDBObjectStore.prototype.openCursor;
      IDBObjectStore.prototype.openCursor = function(...args) {
        if (this.name === 'artworks') cursors++;
        return original.apply(this, args);
      };
      await Library.refreshData({recipesOnly:true});
      const partial = cursors;
      await Library.refreshData();
      return [partial, cursors];
    }''')
    assert calls == [0, 1], calls
    print('PASS recipe refresh scans 0 artwork cursors vs 1 full')
    assert page.evaluate('StudioStorage.diagnose()') == []
    page.evaluate('''async () => {
      const before = localStorage.getItem(WORDS_KEY);
      await StudioStorage.beginRestore([{key: WORDS_KEY, before, written:'[]'}]);
      localStorage.setItem(WORDS_KEY, '[]');
    }''')
    pwa['open_app'](page, url)
    pwa['verify_records'](page)
    assert page.evaluate('StudioStorage.journal()') is None
    assert page.evaluate('''async () => {
      const raw = localStorage.getItem(WORDS_KEY);
      localStorage.setItem(WORDS_KEY, '{');
      const found = (await StudioStorage.diagnose()).some(s=>s.includes('JSON'));
      const kept = localStorage.getItem(WORDS_KEY)==='{';
      localStorage.setItem(WORDS_KEY,raw);
      try {await BackupRestore.restoreBackupData({version:999});} catch {return kept && found;}
    }''')
    print('PASS interrupted restore, read-only diagnosis, future backup protection')
    assert page.evaluate("""async fixture => {
      const row = fixture.artworks[0];
      row.title = '中文' + 'x'.repeat(524250) + JSON.stringify({blob:'escaped'});
      const file = new Blob([JSON.stringify(fixture)]);
      const data = await Backup.readVolume(file);
      if (data.artworks[0].title !== row.title || !(data.artworks[0].blob instanceof Blob)) return false;
      data.artworks[0].contentHash = '0'.repeat(64);
      try {await BackupRestore.analyzeBackupImport(data);} catch(e) {return e.message.includes('校验');}
    }""", fixture)
    print('PASS chunk boundaries and corrupt image rejection')
    page.evaluate('''async () => {
      for (const store of ['recipes','artworks','vibes','collections','characters','words']) {
        const records = store==='words'?Words.words():store==='characters'?Characters.characters():await StudioStorage.dbAll(store);
        await StudioStorage.changeTrash(store, records.map(row=>row.id), 'move');
      }
    }''')
    pwa['open_app'](page, url)
    assert page.evaluate('[Library.recipes.length,Library.artworks.length,Words.words().length,Characters.characters().length]') == [0]*4
    page.locator('#exportBtn').first.click()
    assert page.locator('#backupDialog #includeTrash').is_checked()
    assert page.locator('#backupDialog #backupTrash,#apiConfig #openTrash').count() == 0
    with page.expect_download() as download:
        page.locator('#backupSubmitBtn').click()
    target = start(browser)
    target.locator('#importFile').set_input_files(download.value.path())
    target.locator('#confirmRestorePreview').click()
    target.wait_for_selector('#restorePreviewDialog', state='hidden')
    assert target.evaluate('Library.artworks.length + Words.words().length') == 0
    assert target.get_by_role('button', name='回收站', exact=True, include_hidden=True).count() == 1
    target.locator('.top-actions #openTrash').click()
    for store in ['collections','recipes','vibes','characters','words','artworks']:
        target.select_option('#trashType', store)
        target.wait_for_selector('#trashList input')
        target.click('#trashSelect')
        target.click('#trashRestore')
        target.wait_for_selector('#trashList input', state='detached')
    pwa['verify_records'](target)
    print('PASS trash across reload, export, isolated import and six restores')
    assert target.evaluate("""() => {
      const [person] = Characters.characters();
      person.roles = ['男生'];
      person.forms = [{name:'A', id:'a', text:'blue_eyes',roles:['女生','主角']}, {name:'B',id:'b',text:'red_eyes'}];
      localStorage.setItem(SceneRoles.aliasKey,JSON.stringify([{text:'[hero]',name:'主角',sex:'女生'}]));
      person.outfits = [{name:'dress',id:'d',text:'white_dress',formId:'a'}];
      Characters.saveCharacters([person]);
      SceneRoles.pick([person,person]);
      document.getElementById('scenePrompt').value = '【人物·人物1】, 【人物·人物2】';
      const pick = (index, label, value) => {
        if (label === '形态') return document.querySelectorAll('.person-row')[index].querySelector('.row-form button[value="'+value+'"]').click();
        const field=document.querySelectorAll('.person-row select[aria-label="'+label+'"]')[index];
        field.value=value;
        field.dispatchEvent(new Event('change'));
      };
      pick(0,'形态','a'); pick(0,'服装','d'); pick(1,'形态','b');
      const data=Generation.collectMeta();
      const saved=SceneRoles.snapshot();
      SceneRoles.restore(saved,[person.id]);
      return [data.sceneExpanded, saved.characterRows[0].outfitId, data.characterRows[1].formId,
        SceneRoles.expand(), Characters.characterPrompt(person)];
    }""") == ['blue_eyes, white_dress, red_eyes','d','b','blue_eyes, white_dress, red_eyes','test character']
    print('PASS two independent looks, bound outfit, placeholders and archived snapshot')
    mock_generation(target)
    assert target.evaluate("""async () => {
      const recipe = {id:'looks',name:'looks',...SceneRoles.snapshot()};
      await StudioStorage.dbAdd('recipes',recipe);
      const saved=Library.artworks.find(row=>row.generationNumber);
      await StudioStorage.changeTrash('artworks',[saved.id],'move');
      await StudioStorage.changeTrash('artworks',[saved.id],'restore');
      return saved.characterRows[0].outfitId==='d';
    }""")
    target.evaluate("document.getElementById('trashDialog').close()")
    target.locator('#exportBtn').click()
    with target.expect_download() as download:
        target.locator('#backupSubmitBtn').click()
    copy = start(browser)
    copy.locator('#importFile').set_input_files(download.value.path())
    copy.locator('#confirmRestorePreview').click()
    copy.wait_for_selector('#restorePreviewDialog', state='hidden')
    assert copy.evaluate("""async () => {
      const saved=Library.artworks.find(row=>row.generationNumber);
      const [person]=Characters.characters();
      const recipe=Library.recipes.find(row=>row.id==='looks');
      return Library.artworks.length===2 && recipe.characterRows[0].id===person.id &&
        recipe.characterRows[1].formId==='b' && saved.characterRows[0].outfitId==='d' &&
        saved.fullPrompt.includes('blue_eyes, white_dress') && person.forms.length===2 &&
        person.roles[0]==='男生' && person.forms[0].roles[1]==='主角' &&
        recipe.characterRows[0].roles[0]==='女生' && saved.characterRows[0].sex==='女生' &&
        SceneRoles.readAliases()[0].text==='[hero]' && person.outfits[0].formId==='a' && !(await StudioStorage.diagnose()).length;
    }""")
    copy.context.close()
    print('PASS mock archive and recipe look round-trip across independent contexts')
    target.evaluate("switchView('words')")
    assert target.locator('#wordAdvanced,#wordPages,#wordDuplicates').count() == 0
    target.evaluate('''() => {
      const words = Array.from({length:165}, (_,i)=>({id:String(i+1),name:'样本'+(i%80),kind:'scene',
        content:'1.2::Blue_Hair::, sky '+i,category:i%2?'日':'夜',tags:['TAG'],note:'词库备注验证'}));
      const previous=Words.words();
      let guarded=false;
      try { Words.saveWords(words); } catch { guarded=true; }
      if (!guarded || Words.words().length!==previous.length) throw Error('stale write accepted');
      Words.saveWords([...previous,...words]);
    }''')
    target.fill('#wordSearch','BLUE_HAIR')
    target.wait_for_function("document.querySelectorAll('#wordList .word-row').length === 165")
    target.fill('#wordSearch','1.2::blue_hair::, sky 35')
    target.wait_for_function("document.querySelectorAll('#wordList .word-row').length === 1")
    target.fill('#wordSearch','词库备注验证')
    target.wait_for_function("document.querySelectorAll('#wordList .word-row').length === 165")
    target.evaluate("var mode=document.getElementById('wordLibraryFormat'); mode.value='gallery'; mode.dispatchEvent(new Event('change'))")
    assert target.locator('#wordList .word-gallery-card').count() == 165
    print('PASS unpaged list and gallery, ordinary weighted and note search, stale-write guard')
    assert target.evaluate("""async () => {
      const ids = new Set(['1','165']);
      const prompt = window.prompt, confirm = window.confirm;
      window.prompt = () => 'batch';
      window.confirm = () => true;
      try {
        Words.batchWords(ids,'category');
        Words.batchWords(ids,'add');
        Words.batchWords(ids,'remove');
      } finally { window.prompt=prompt;window.confirm=confirm; }
      const rows=Words.words().filter(row=>row.category==='batch');
      return rows.length === 2 && rows.every(row=>row.tags.join() === 'TAG' && row.content.startsWith('1.2::Blue_Hair::'));
    }""")
    print('PASS bulk category and tag operations with unchanged text')
    target.context.close()
    page.context.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--enable-precise-memory-info'])
        try:
            run(browser)
        finally:
            browser.close()
