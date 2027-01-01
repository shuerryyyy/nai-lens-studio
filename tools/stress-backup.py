"""Synthetic round-trip, sampled JS heap, no network. Sizes in MiB."""
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

run = '''async size => {
  let peak = 0;
  const sample = () => { peak = Math.max(peak, performance.memory.usedJSHeapSize); };
  const timer = setInterval(sample, 15);
  const expected = [];
  for (let n=0; n<size; n+=2) {
    const bytes = new Uint8Array(1048576 * Math.min(2,size-n));
    new DataView(bytes.buffer).setUint32(0,n+1);
    const blob = new Blob([bytes],{type:'image/png'});
    expected.push(await Backup.blobFingerprint(blob));
    await StudioStorage.dbAdd('artworks',{blob,title:'test',updatedAt:n+1});
  }
  const start=performance.now();
  const types=new Set(Backup.BACKUP_DATA_TYPES);
  const selected=await Backup.backupSelection('all','','',types,true);
  const volumes=BackupExport.planBackupVolumes(selected);
  let total=0, count=0;
  for (const [index,volume] of volumes.entries()) {
    const file=await BackupExport.serializeBackupVolume({volumes,index,id:'scale',types,sourceDeviceId:'test'},volume,()=>{});
    total+=file.size;
    const data=Backup.readVolume ? await Backup.readVolume(file) : JSON.parse(await file.text());
    const plan=await BackupRestore.analyzeBackupImport(data);
    if (plan.artworkPlan.additions.length) throw Error('duplicate');
    for (const row of data.artworks) {
      const image=row.blob instanceof Blob ? row.blob : await Generation.b64Blob(row.blob);
      if (await Backup.blobFingerprint(image)!==expected[count++]) throw Error('hash mismatch');
    }
    sample();
  }
  clearInterval(timer);
  if(count!==expected.length) throw Error('count mismatch');
  return [size, count, volumes.length, total, Math.round(performance.now()-start), Math.round(peak/1048576)];
}'''

if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),
                                     args=['--enable-precise-memory-info'])
        print(browser.version, 'MiB count parts bytes ms sampled_heap_MiB', flush=True)
        for size in map(int, sys.argv[1:] or [10]):
            page = browser.new_page()
            page.route('https://**/*', lambda r: r.abort())
            page.goto((Path(__file__).resolve().parents[1] / 'index.html').as_uri())
            page.wait_for_function("document.documentElement.dataset.stage==='ready'")
            print(*page.evaluate(run, size), flush=True)
            page.context.close()
        browser.close()
