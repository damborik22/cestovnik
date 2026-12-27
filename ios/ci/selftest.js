// Runs inside the app in the iOS Simulator (debug builds only): CI passes this
// file through CESTOVNIK_SELFTEST, see CapacitorView.swift and ios.yml. It
// drives the app's real modules against the real native plugin and writes
// Documents/selftest.txt, whose last line is PASS or FAIL.
// CI puts TEST_JPEG and TEST_HEIC (base64) in front of this script.
(async () => {
  const native = window.Capacitor.Plugins.DiaryFiles;
  const lines = [];
  const say = (text) => { lines.push(text); return native.testReport({ text: lines.join('\n') }); };
  const check = (ok, what) => { if (!ok) throw new Error(`failed: ${what}`); return say(`ok   ${what}`); };
  const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const same = (a, b) => { const x = new Uint8Array(a); const y = new Uint8Array(b); return x.length === y.length && x.every((v, i) => v === y[i]); };
  const refused = (p) => p.then(() => false, () => true);
  const idb = (name) => new Promise((resolve, reject) => {
    const r = indexedDB.open(name);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const request = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

  try {
    await say('start');
    const at = (path) => new URL(path, document.baseURI).href;
    const store = await import(at('js/store.js'));
    const files = await import(at('js/files.js'));
    const photos = await import(at('js/photos.js'));
    const backup = await import(at('js/backup.js'));
    const offline = await import(at('js/offline.js'));
    await new Promise((r) => setTimeout(r, 3000)); // let the app start
    await check(files.hasFiles, 'plugin is there');

    // names with paths never reach the disk
    for (const photo of ['../diary.json', 'a/b.jpg', '/etc/hosts', '.jpg', 'a.jpg\n']) {
      await check(await refused(native.stat({ photo })), `refuses ${JSON.stringify(photo)}`);
    }
    await check(await refused(native.mapFetch({ url: 'https://example.com/x', offset: 0, size: 1 })), 'refuses another map site');

    // a photo of several pieces, written and read back
    const place = await store.savePlace({ name: 'Test', lat: 50, lon: 14, status: 'visited' });
    const big = new Uint8Array(4e6).map((_, i) => (i * 31) & 255);
    const a = await store.addPhoto({ placeId: place.id, name: 'a.jpg', type: 'image/jpeg', size: big.length, thumb: null }, big.buffer);
    await check(same(await (await store.getOriginal(a.id)).arrayBuffer(), big), 'original written and read back');
    await check('file' in (await store.getPhotoData(a.id)), 'record points to a file');

    // import: untouched original, date, position, preview
    const pick = async (b64, ext) => {
      const file = `test-${ext}.${ext}`;
      await native.append({ file, data: b64, offset: 0 });
      return new files.PickedPhoto(await native.testImport({ file }));
    };
    const samples = [[window.TEST_JPEG, 'jpg'], [window.TEST_HEIC, 'heic']].filter(([b64]) => b64);
    for (const [b64, ext] of samples) {
      const { file, meta } = await photos.importPhoto(await pick(b64, ext));
      await check(meta.takenAt === '2024-07-14T15:32:10', `${ext}: date`);
      await check(Math.abs(meta.lat - 50.0875) < 1e-4 && Math.abs(meta.lon - 14.4214) < 1e-4, `${ext}: position`);
      await check(meta.width === 48 && meta.height === 64, `${ext}: size ${meta.width}x${meta.height}`);
      await check(meta.thumb?.size > 0, `${ext}: preview`);
      const saved = await store.addPhoto({ ...meta, placeId: place.id }, await photos.originalSource(file));
      await store.addPhoto({ ...meta, placeId: place.id }, file); // a retried save is harmless
      const blob = await store.getOriginal(saved.id);
      await check(same(await blob.arrayBuffer(), bytes(b64)), `${ext}: original untouched`);
      await check(await createImageBitmap(blob).then(() => true, () => false)
        || await photos.makeThumb(blob).then((r) => !!r.thumb, () => false), `${ext}: web view shows it`);
    }
    if (samples.length < 2) await say('note HEIC sample missing, skipped');

    // photos from the share menu wait in the inbox until saved or refused
    const sending = [...samples, samples[0]];
    for (const [b64, ext] of sending) {
      await native.append({ file: `shared.${ext}`, data: b64, offset: 0 });
      await native.testShare({ file: `shared.${ext}` });
      await native.discard({ file: `shared.${ext}` });
    }
    await check((await files.sharedIds()).length === sending.length, 'shared photos are waiting');
    const sent = await files.takeShared();
    await check(sent.failed === 0 && sent.photos.length === sending.length, 'shared photos taken over');
    await sent.photos.at(-1).release();
    await check((await files.sharedIds()).length === sending.length, 'an unsaved shared photo keeps waiting');
    const first = await photos.importPhoto(sent.photos[0]);
    await check(first.meta.takenAt === '2024-07-14T15:32:10' && /^IMG_0002\./.test(first.meta.name), 'shared photo has its date and name');
    const kept = await store.addPhoto({ ...first.meta, placeId: place.id }, first.file);
    await new Promise((r) => setTimeout(r, 200));
    await check((await files.sharedIds()).length === sending.length - 1, 'a saved shared photo leaves the inbox');
    await check(same(await (await store.getOriginal(kept.id)).arrayBuffer(), bytes(samples[0][0])), 'shared original untouched');
    for (const p of (await files.takeShared()).photos) p.discard();
    await new Promise((r) => setTimeout(r, 200));
    await check((await files.sharedIds()).length === 0, 'a refused shared photo is gone');

    // a whole album, read from the photo library
    if (window.PHOTO_ACCESS) {
      await native.append({ file: 'album.jpg', data: window.TEST_JPEG, offset: 0 });
      await native.testAlbum({ file: 'album.jpg', title: 'Selftest', copies: 3 });
      await check(await files.hasAlbums(), 'albums are offered');
      const { access, albums } = await files.albums();
      const album = albums.find((x) => x.title === 'Selftest');
      await check(access === 'all' && album?.count === 3, `album listed with its photos ${JSON.stringify({ access, album })}`);
      const whole = await files.importAlbum(album.id);
      await check(whole.failed === 0 && whole.photos.length === 3, `whole album imported ${whole.photos.length}, failed ${whole.failed}`);
      const one = await photos.importPhoto(whole.photos[0]);
      await check(one.meta.takenAt === '2024-07-14T15:32:10' && Math.abs(one.meta.lat - 50.0875) < 1e-4, 'album photo has its date and position');
      const savedOne = await store.addPhoto({ ...one.meta, placeId: place.id }, one.file);
      await check(same(await (await store.getOriginal(savedOne.id)).arrayBuffer(), bytes(window.TEST_JPEG)), 'album original untouched');
      whole.photos.slice(1).forEach((p) => p.discard());
      await native.testAlbum({ file: 'album.jpg', title: 'Selftest long', copies: 60 });
      const long = (await files.albums()).albums.find((x) => x.title === 'Selftest long');
      const stopped = await files.importAlbum(long.id, () => files.cancelAlbum());
      await check(stopped.photos.length < 60, `album import can be cancelled ${stopped.photos.length}`);
      stopped.photos.forEach((p) => p.discard());
      await check(await refused(files.importAlbum('nonsense')), 'refuses an unknown album');
    } else {
      await say('note no access to the photo library, album skipped');
    }

    // an original from an older version moves out of the database
    const old = await store.addPhoto({ placeId: place.id, name: 'old.jpg', type: 'image/jpeg', size: big.length, thumb: null }, big.buffer);
    const oldFile = files.photoFile(old.id, 'image/jpeg');
    await files.removePhotoFile(oldFile);
    let db = await idb('cestovnik');
    await request(db.transaction('photoData', 'readwrite').objectStore('photoData').put({ id: old.id, data: big.buffer, type: 'image/jpeg' }));
    db.close();
    await check(same(await (await store.getOriginal(old.id)).arrayBuffer(), big), 'old photo readable before the move');
    await check(await store.moveOriginalsToFiles() === 1, 'one old photo moved');
    const rec = await store.getPhotoData(old.id);
    await check(rec.file === oldFile && !rec.data, 'old photo is a file now');
    await check(same(await (await store.getOriginal(old.id)).arrayBuffer(), big), 'old photo unchanged by the move');

    // backup to a file, checked by the app's own reader through restore
    const count = (await store.allPhotos()).length;
    const plan = await backup.prepareBackup();
    const part = await plan.build(0);
    await check(plan.parts === 1 && !plan.failed.length && part.staged, 'backup built');
    const lose = async (id) => { // as if the photo had never been on this phone
      await store.deletePhoto(id);
      const d = await idb('cestovnik');
      await request(d.transaction('photos', 'readwrite').objectStore('photos').delete(id));
      d.close();
    };
    // the way the app does it: the file is read in place, photos copied natively
    await lose(a.id);
    const [chosen] = (await native.testBackup({ file: part.name })).files.map((f) => new files.BackupFile(f));
    const direct = await backup.restoreBackup([chosen]);
    await chosen.close();
    await check(!direct.errors.length && direct.photos === 1 && !direct.missingParts.length, `restore in place ${JSON.stringify(direct)}`);
    await check(same(await (await store.getOriginal(a.id)).arrayBuffer(), big), 'photo restored in place is identical');
    await check(await refused(chosen.read(0, 10)), 'a closed backup is not readable');
    // and as a File, from a copy that was put among the photos
    await native.commit({ file: part.name, photo: 'test-backup.zip', size: part.size });
    const zip = new File([await files.readPhotoFile('test-backup.zip')], part.name);
    await files.removePhotoFile('test-backup.zip');
    await store.deletePhoto(a.id);
    await check(await files.photoFileSize(files.photoFile(a.id, 'image/jpeg')) === -1, 'deleting a photo deletes its file');
    db = await idb('cestovnik');
    await request(db.transaction('photos', 'readwrite').objectStore('photos').delete(a.id));
    db.close();
    const back = await backup.restoreBackup([zip]);
    await check(!back.errors.length && back.photos === 1, `restore ${JSON.stringify(back)}`);
    await check((await store.allPhotos()).length === count, 'all photos are back');
    await check(same(await (await store.getOriginal(a.id)).arrayBuffer(), big), 'restored photo is identical');
    await check((await store.photoHealth()).every((h) => h.originalOk), 'photo check is clean');

    // the database is wiped, the diary comes back from its copy
    await store.saveCopy();
    db = await idb('cestovnik');
    const tx = db.transaction(['places', 'photos', 'photoData'], 'readwrite');
    ['places', 'photos', 'photoData'].forEach((s) => tx.objectStore(s).clear());
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    db.close();
    const again = await import(`${at('js/store.js')}?again`); // a fresh start of the module
    await check((await again.allPlaces()).length === 1 && (await again.allPhotos()).length === count, 'diary recovered');
    await check(same(await (await again.getOriginal(a.id)).arrayBuffer(), big), 'recovered photo is identical');

    // offline map: old pieces move to the file, then byte ranges
    const map = new Uint8Array(5e6).map((_, i) => (i * 7) & 255);
    const chunkSize = 2e6;
    localStorage.setItem('offmapMeta', JSON.stringify({ version: 't', size: map.length, chunkSize, chunks: 3, complete: true, file: 'x-{n}' }));
    await offline.status(); // makes sure the database has its store
    db = await idb('cestovnik-map');
    const mtx = db.transaction('chunks', 'readwrite');
    for (let i = 0; i < 3; i++) mtx.objectStore('chunks').put(map.slice(i * chunkSize, (i + 1) * chunkSize).buffer, i);
    await new Promise((resolve, reject) => { mtx.oncomplete = resolve; mtx.onerror = () => reject(mtx.error); });
    db.close();
    await check(await offline.moveMapToFile(), 'offline map moved to a file');
    await check(offline.localMeta().inFile && await files.mapSize() === map.length, 'map file is complete');
    await check(same(await files.mapRead(1999990, 70000), map.slice(1999990, 2069990)), 'map range is right');
    await files.mapTruncate(chunkSize);
    await check(await files.mapSize() === chunkSize, 'cut-off piece dropped');
    await offline.deleteOfflineMap();
    await check(await files.mapSize() === 0, 'map deleted');

    // the first real pieces of the published map
    const remote = await offline.remoteMeta();
    if (remote) {
      const run = offline.download((n) => { if (n === 2) offline.cancelDownload(); });
      await check(await run === 'paused' && await files.mapSize() === 2 * remote.chunkSize, 'map pieces downloaded to the file');
      const head = new TextDecoder().decode((await files.mapRead(0, 7)));
      await check(head === 'PMTiles', 'downloaded map starts like a PMTiles file');
      await offline.deleteOfflineMap();
    } else {
      await say('note map site not reachable, download skipped');
    }

    await again.deletePlace(place.id);
    await check((await files.listPhotoFiles()).length === 0, 'deleting the place deletes its files');
    await say('PASS');
  } catch (e) {
    await say(`${e.message || e}\n${e.stack || ''}\nFAIL`);
  }
})();
